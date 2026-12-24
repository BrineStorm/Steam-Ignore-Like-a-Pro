// SPDX-License-Identifier: GPL-3.0-or-later
(function() {
    'use strict';

    window.ILAP = window.ILAP || {};
    window.ILAP.Explore = window.ILAP.Explore || {};

    // Steam's own review-summary shades come from the shared table
    // (src/queue-common/steam-palette.js), which the Discovery Queue reads too — the two used
    // to keep private copies and the copies drifted. Each band is a SET: the
    // current shade first, older ones behind it. Classification fails SAFE: a
    // game is only IGNORE-worthy when a row colour matches one of the bad sets;
    // any unrecognised colour is treated as SPARE. Required: with no bad bands,
    // "Bad Reviews" mode would spare every game and say nothing.
    const PALETTE = window.ILAP.SteamPalette;
    const COLORS = {
        BLUE: PALETTE.BLUE,
        MIXED: PALETTE.MIXED,
        NEGATIVE: PALETTE.NEGATIVE,
        // Ours, not Steam's: the badge the Explore Queue paints on the page.
        RED_BG: '#d32f2f',
        BLUE_BG: '#45A1FA',
        BADGE_BLUE_BG: '#2a6cc6'
    };

    const KEYS = {
        ACTIVE: 'ilap_queue_active',
        NAV_TOKEN: 'ilap_queue_nav_token',
        ACTIVE_APPID: 'ilap_queue_active_appid',
        RUN: 'ilap_queue_run'
    };

    // --- Domain Entities ---

    class QueueContext {
        static isQueuePage() {
            const params = new URLSearchParams(window.location.search);
            return params.has('queue') && window.location.pathname.includes('/app/');
        }

        static getAppID() {
            const match = window.location.pathname.match(/\/app\/(\d+)/);
            return match ? match[1] : null;
        }

        static getNextButton() {
            return document.querySelector('#nextInDiscoveryQueue .btn_next_in_queue_trigger');
        }
        
        static getIgnoreContainer() {
            return document.getElementById('ignoreBtn') || 
                   document.querySelector('.expand_to_fill')?.previousElementSibling || null;
        }

        // The primary game container on the Explore page, isolating name extraction
        // from any "Recommended" / "Similar" blocks elsewhere on the page.
        static getGameContainer() {
            return document.querySelector('.page_content_ctn') || document.body;
        }

        // The text of the game's AI Generated Content Disclosure, '' when the
        // page shows none (src/ai-disclosure.js fromPage).
        static getAiDisclosure() {
            const found = window.ILAP.AiDisclosure.fromPage(document);
            return found ? found.text : '';
        }
    }

    // Whether the Queue Helper ignores the game for its AI, whatever its
    // reviews: only on the AI tab's HIGH level, for a game whose page shows a
    // non-empty AI disclosure or that a built-in AI list names, less the games
    // the AI tab's boxes keep. A listed game is kept by the lists' own verdicts
    // (presets.json aikeep), one newer than the lists by the same word rules
    // over its page's text (src/ai-disclosure.js).
    //   readOptions() → Promise<{ high, keep: { translation, ingame } }>
    //   aiGames(keep) → Promise<Set of appid numbers>: the lists' AI games
    //                   less the kept ones (ILAP.aiGames), every one for no keep
    //   disclosure()  → the page's disclosure text, '' for none
    //   nameOf(appid) → the game's name, which its disclosure may mention
    //   rules         → { pageVerdict(page, keep) } (src/ai-disclosure.js)
    class AiVerdict {
        constructor(deps) {
            for (const fn of ['readOptions', 'aiGames', 'disclosure', 'nameOf']) {
                if (typeof deps[fn] !== 'function') throw new TypeError('[ILAP] AiVerdict needs deps.' + fn);
            }
            if (!deps.rules || typeof deps.rules.pageVerdict !== 'function') {
                throw new TypeError('[ILAP] AiVerdict needs deps.rules');
            }
            this.d = deps;
        }

        async isAi(appid) {
            const { high, keep } = await this.d.readOptions();
            if (!high) return false;
            const [all, left] = await Promise.all([this.d.aiGames({}), this.d.aiGames(keep)]);
            const page = { id: Number(appid), all, left, text: this.d.disclosure(), nameOf: () => this.d.nameOf(appid) };
            return this.d.rules.pageVerdict(page, keep).ai;
        }
    }

    // The Tags tab's verdict on the queue's game, which overrides its reviews
    // only on the tab's HIGH level: the tags of the picked ones, and of the
    // tags Steam's store preferences exclude, among its first `top` tags.
    //   readOptions() → Promise<{ high, ids, top }>
    //   pageTags()    → the page's tags, [{ id, name }] in vote order
    //   matched(tags, ids, top) → the wanted ones among the first `top` (src/page-tags.js)
    class TagVerdict {
        constructor(deps) {
            for (const fn of ['readOptions', 'pageTags', 'matched']) {
                if (typeof deps[fn] !== 'function') throw new TypeError('[ILAP] TagVerdict needs deps.' + fn);
            }
            this.d = deps;
        }

        // The matched tags, [] for none or below HIGH.
        async tagsOf() {
            const { high, ids, top } = await this.d.readOptions();
            if (!high || !ids.length) return [];
            return this.d.matched(this.d.pageTags(), ids, top);
        }
    }

    class ReviewAnalyzer {
        // DOM read: returns one entry per review row that has both a status span and a bracketed count.
        static getRowSummaries() {
            const container = document.getElementById('userReviews');
            if (!container) return null;

            const rows = container.querySelectorAll('.user_reviews_summary_row');
            const summaries = [];

            rows.forEach(row => {
                const summaryCol = row.querySelector('.summary.column');
                if (!summaryCol) return;

                const statusSpan = summaryCol.querySelector('.game_review_summary');
                const countSpan = summaryCol.querySelector('.responsive_hidden');

                const countText = countSpan ? countSpan.textContent.trim() : '';
                const hasBrackets = countText.startsWith('(') && countText.endsWith(')');

                if (statusSpan && hasBrackets) {
                    summaries.push({ statusSpan });
                }
            });

            return summaries;
        }

        // Pure classification: resolved row colour strings + colour config → state.
        // FAIL-SAFE: IGNORE only when a row colour POSITIVELY matches a known bad
        // (Mixed/Negative) colour. Any unrecognised colour — e.g. a Steam theme
        // change that shifts the blue shade — is treated as SPARE, so a redesign
        // can never silently turn the queue into a mass-ignore. Mirrors the DQ
        // fail-safe (SlideScanner.getGameInfo defaults isPositive=true).
        static classify(colors, colorsConfig) {
            if (!colors || colors.length === 0) return 'NO_REVIEWS';
            // concat, not a two-element array: a band is a set of shades now
            // (current + the ones Steam painted before it), and this still
            // accepts a config that spells a band as a single string.
            const badColors = [].concat(colorsConfig.MIXED, colorsConfig.NEGATIVE);
            const hasBad = colors.some(c => badColors.includes(c));
            return hasBad ? 'IGNORE' : 'SPARE';
        }

        static getState(colorsConfig) {
            const summaries = ReviewAnalyzer.getRowSummaries() || [];
            const colors = summaries.map(s => window.getComputedStyle(s.statusSpan).color);
            return ReviewAnalyzer.classify(colors, colorsConfig);
        }
    }

    class DecisionEngine {
        static strategies = {
            'all': () => 'SHOULD_IGNORE',
            'bad': (reviewState) => reviewState === 'IGNORE' ? 'SHOULD_IGNORE' : 'SHOULD_SPARE'
        };

        static decide(reviewState, mode) {
            const strategy = Object.prototype.hasOwnProperty.call(this.strategies, mode)
                ? this.strategies[mode] : this.strategies['bad'];
            return strategy(reviewState);
        }
    }

    class NavigationGuard {
        constructor(sessionService) {
            this.session = sessionService;
            this.TTL = 15000;
        }

        consumeAuthorization() {
            const tokenJson = this.session.get(KEYS.NAV_TOKEN);
            this.session.remove(KEYS.NAV_TOKEN);

            if (!tokenJson) return false;
            try {
                const token = JSON.parse(tokenJson);
                const age = Date.now() - token.timestamp;
                return age < this.TTL;
            } catch (e) { return false; }
        }

        authorizeNextStep() {
            const token = { timestamp: Date.now() };
            this.session.set(KEYS.NAV_TOKEN, JSON.stringify(token));
        }

        resetState() {
            this.session.remove(KEYS.ACTIVE);
            this.session.remove(KEYS.NAV_TOKEN);
            this.session.remove(KEYS.ACTIVE_APPID);
            this.session.remove(KEYS.RUN);
        }

        // `run`: the id RunLedger gave the run this intent belongs to.
        getUserIntent() {
            return {
                wantsActive: this.session.get(KEYS.ACTIVE) === 'true',
                run: this.session.get(KEYS.RUN)
            };
        }

        setIntent(type, appid, run) {
            if (type === 'ACTIVE') this.session.set(KEYS.ACTIVE, 'true');
            if (appid) this.session.set(KEYS.ACTIVE_APPID, String(appid));
            if (run) this.session.set(KEYS.RUN, run);
        }

        // Tracks the appid that the current ACTIVE intent belongs to.
        // Used to distinguish a same-page reload (legitimate) from a
        // sideways navigation to a different queue page (must re-prompt).
        setActiveAppid(appid) {
            if (appid) this.session.set(KEYS.ACTIVE_APPID, String(appid));
        }

        getActiveAppid() {
            return this.session.get(KEYS.ACTIVE_APPID);
        }
    }

    // --- Infrastructure Services ---

    // The Queue Helper's settings in the automator's own terms, so the automator
    // never sees a storage key (`settings` is src/settings-schema.js):
    //   read()        → { globalOn, queueOn, autoNext, mode }
    //   subscribe(cb) → cb(change) with only what changed; the two switches as
    //                   { was, now }, so a caller can tell a transition from a
    //                   same-value write
    //   disableQueue()
    class QueueSettings {
        constructor(settings) {
            this.S = settings;
        }

        _values(get) {
            const { KEYS, DEFAULTS, isOn } = this.S;
            return {
                globalOn: isOn(get(KEYS.MASTER)),
                queueOn: isOn(get(KEYS.Q_MASTER)),
                autoNext: !!get(KEYS.Q_NEXT),
                mode: get(KEYS.Q_MODE) || DEFAULTS.Q_MODE,
            };
        }

        async read() {
            const K = this.S.KEYS;
            const res = await new Promise(resolve => chrome.storage.local.get(
                [K.MASTER, K.Q_MASTER, K.Q_NEXT, K.Q_MODE], resolve));
            return this._values((k) => res[k]);
        }

        // Local only: that is where these settings live, and the automator acts
        // on whatever arrives.
        subscribe(callback) {
            chrome.storage.onChanged.addListener((changes, area) => {
                if (area !== 'local') return;
                const change = this.toChange(changes);
                if (change) callback(change);
            });
        }

        toChange(changes) {
            const { KEYS } = this.S;
            const was = this._values((k) => (changes[k] ? changes[k].oldValue : undefined));
            const now = this._values((k) => (changes[k] ? changes[k].newValue : undefined));
            const change = {};
            if (changes[KEYS.MASTER]) change.globalOn = { was: was.globalOn, now: now.globalOn };
            if (changes[KEYS.Q_MASTER]) change.queueOn = { was: was.queueOn, now: now.queueOn };
            if (changes[KEYS.Q_NEXT]) change.autoNext = now.autoNext;
            if (changes[KEYS.Q_MODE]) change.mode = now.mode;
            return Object.keys(change).length ? change : null;
        }

        disableQueue() {
            return new Promise(resolve =>
                chrome.storage.local.set({ [this.S.KEYS.Q_MASTER]: false }, resolve));
        }
    }

    // The Queue Helper runs the user started with a real click on Run. A run's id
    // rides from one queue page to the next in the tab's sessionStorage, which the
    // Steam page can write too, so the id counts only while it is listed here, in
    // extension storage. Every stop closes it; an id left by a closed tab is
    // dropped after RUN_TTL_MS.
    const RUNS_KEY = 'ilap_queue_runs';   // { [runId]: openedAt }
    const RUN_TTL_MS = 24 * 60 * 60 * 1000;
    const readRuns = () => new Promise(resolve => chrome.storage.local.get({ [RUNS_KEY]: {} }, (d) => {
        const runs = d && d[RUNS_KEY];
        resolve(runs && typeof runs === 'object' ? runs : {});
    }));
    const isOpen = (at, now) => Number.isFinite(at) && at <= now && now - at < RUN_TTL_MS;

    class RunLedger {
        constructor() {
            this._serial = window.ILAP.serialChain();
        }

        // Read, keep the open entries, apply `fn`, write back. Serialized per
        // context; across tabs a lost update closes a run early, which only
        // brings its Run prompt back.
        _mutate(fn) {
            return this._serial(async () => {
                const now = Date.now();
                const runs = {};
                for (const [id, at] of Object.entries(await readRuns())) {
                    if (isOpen(at, now)) runs[id] = at;
                }
                fn(runs, now);
                await new Promise(resolve => chrome.storage.local.set({ [RUNS_KEY]: runs }, resolve));
            });
        }

        async open() {
            const id = window.ILAP.newOwnerId('eq_');
            await this._mutate((runs, now) => { runs[id] = now; });
            return id;
        }

        async isLive(id) {
            if (!id) return false;
            const runs = await readRuns();
            return Object.prototype.hasOwnProperty.call(runs, id) && isOpen(runs[id], Date.now());
        }

        close(id) {
            if (!id) return Promise.resolve();
            return this._mutate((runs) => { delete runs[id]; });
        }
    }

    // Export
    window.ILAP.Explore.COLORS = COLORS;
    window.ILAP.Explore.KEYS = KEYS;
    window.ILAP.Explore.Context = QueueContext;
    window.ILAP.Explore.Analyzer = ReviewAnalyzer;
    window.ILAP.Explore.DecisionEngine = DecisionEngine;
    window.ILAP.Explore.AiVerdict = AiVerdict;
    window.ILAP.Explore.TagVerdict = TagVerdict;
    window.ILAP.Explore.NavigationGuard = NavigationGuard;
    window.ILAP.Explore.QueueSettings = QueueSettings;
    window.ILAP.Explore.RunLedger = RunLedger;
})();