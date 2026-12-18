// SPDX-License-Identifier: GPL-3.0-or-later
(function() {
    'use strict';

    function init() {
        const Explore = window.ILAP.Explore;
        const sessionState = new window.ILAP.SessionStateService();
        const navGuard = new Explore.NavigationGuard(sessionState);
        const runs = new Explore.RunLedger();

        // 1. GLOBAL WATCHDOG: off a queue page, no automation intent survives,
        //    and the run it belonged to is closed.
        if (!Explore.Context.isQueuePage()) {
            const run = navGuard.getUserIntent().run;
            navGuard.resetState();
            if (run) runs.close(run).catch((e) => console.warn('[ILAP] EQ run close failed:', e));
            return;
        }

        // 2. Infrastructure Initialization
        const queueSettings = new Explore.QueueSettings(window.ILAP.Settings);
        const resourceService = new window.ILAP.ResourceService();
        
        // 3. Domain Service Initialization: the NavigationGuard, built above for the watchdog.

        // 4. UI Initialization
        const uiService = new Explore.UI(
            resourceService, 
            Explore.COLORS, 
            () => Explore.Context.getIgnoreContainer() 
        );

        // 5. External Adapters Creation
        const apiAdapter = { ignore: (appid, reason) => window.ILAP.apiIgnoreGame(appid, reason) };
        const gateAdapter = {
            // EQ is a visible source: it never yields to the background and marks foreground activity.
            reserve: () => window.ILAP.IgnoreGate.reserve({ foreground: true }),
            reportRateLimited: (ms) => window.ILAP.IgnoreGate.reportRateLimited(ms)
        };
        // Stats and the undo log ride one adapter call. Nothing awaits either:
        // saveStats swallows its own rejection, and the log append needs its own
        // catch for the same reason (serialChain hands the CALLER its rejection).
        // What rejects in practice is an extension update — this page's script
        // keeps running with no storage behind it — and one unhandled rejection
        // per ignore is all it would produce. The game's DLCs follow it
        // once its log entry is in (src/dlc.js).
        const statsAdapter = { save: (name, appid) => {
            window.ILAP.saveStats(name, window.ILAP.StatsLogic.SOURCE.EQ, appid);
            const ts = Date.now();
            window.ILAP.IgnoreLog.append({ appid, name, source: 'eq' })
                .then(() => window.ILAP.Dlc.follow(appid, name, ts))
                .catch((e) => console.warn('[ILAP] ignore-log append failed:', e));
        } };
        const nameExtractorAdapter = { get: (appid, el) => window.ILAP.getGameName(appid, el) };
        // A userdata read outside a drain pass: paced in the ignores' stream
        // (IgnoreGate.paceRead), so a 429 penalty holds it back too.
        const wishlistAdapter = { has: async (appid) => {
            await window.ILAP.IgnoreGate.paceRead();
            return window.ILAP.isWishlisted(appid);
        } };

        // The games the user un-ignored by hand on a badge, which neither
        // switch ignores again (presets.js AI_SPARED_KEY).
        const byHandAdapter = { has: (appid) => new Promise((resolve, reject) => {
            const key = window.ILAP.AI_SPARED_KEY;
            chrome.storage.local.get(key, (d) => {
                if (chrome.runtime.lastError) { reject(new Error(chrome.runtime.lastError.message)); return; }
                resolve(Array.isArray(d[key]) && d[key].map(String).includes(String(appid)));
            });
        }) };

        const Settings = window.ILAP.Settings;
        const aiVerdict = new Explore.AiVerdict({
            readOptions: () => new Promise(resolve => {
                const K = Settings.KEYS;
                chrome.storage.local.get([K.AI_LEVEL, ...Object.values(Settings.AI_KEEP_KEYS)], (d) => resolve({
                    high: Settings.normalizeAiLevel(d[K.AI_LEVEL]) >= Settings.AI_LEVELS.HIGH,
                    keep: Settings.aiKeepOf(d),
                }));
            }),
            aiGames: (keep) => window.ILAP.loadPresets().then(data => window.ILAP.aiGames(data, keep)),
            disclosure: () => Explore.Context.getAiDisclosure(),
            nameOf: (appid) => window.ILAP.getGameName(appid, Explore.Context.getGameContainer()),
            rules: window.ILAP.AiDisclosure,
        });
        const tagVerdict = new Explore.TagVerdict({
            readOptions: () => new Promise(resolve => {
                const K = Settings.KEYS;
                chrome.storage.local.get([K.TAG_LEVEL, K.TAG_IDS, K.TAG_TOP, K.TAG_EXCLUDED], (d) => resolve({
                    high: Settings.normalizeTagLevel(d[K.TAG_LEVEL]) >= Settings.AI_LEVELS.HIGH,
                    ids: Settings.normalizeTagIds(d[K.TAG_IDS])
                        .concat(Array.isArray(d[K.TAG_EXCLUDED]) ? d[K.TAG_EXCLUDED] : []),
                    top: Settings.normalizeTagTop(d[K.TAG_TOP]),
                }));
            }),
            pageTags: () => window.ILAP.PageTags.read(document),
            matched: window.ILAP.PageTags.matched,
        });

        // 6. Automator DI Assembly
        const automator = new Explore.AutomatorClass({
            settings: queueSettings,
            ui: uiService,
            api: apiAdapter,
            gate: gateAdapter,
            stats: statsAdapter,
            navGuard: navGuard,
            nameExtractor: nameExtractorAdapter,
            context: Explore.Context,
            analyzer: { getState: () => Explore.Analyzer.getState(Explore.COLORS) }, 
            decisionEngine: Explore.DecisionEngine,
            reward: window.ILAP.SaleReward,
            notice: window.ILAP.AutomationNotice,
            runs: runs,
            wishlist: wishlistAdapter,
            ai: aiVerdict,
            tags: tagVerdict,
            byHand: byHandAdapter
        });

        // 7. Run
        automator.kick();
        
        // 8. Re-run on a same-document URL change. Next is a full page load
        //    (verified), so this is a cheap guard for a navigation Steam does not
        //    do today. The isolated world cannot see the page's pushState, hence
        //    popstate plus a poll of one string compare.
        let lastUrl = location.href;
        const onUrlMaybeChanged = () => {
            if (location.href === lastUrl) return;
            lastUrl = location.href;
            automator.kick();
        };
        window.addEventListener('popstate', onUrlMaybeChanged);
        setInterval(onUrlMaybeChanged, 500);
    }

    // Explore's modules load before this file in the same content_scripts list,
    // and document_idle injection means the DOM is already parsed.
    init();
})();