// SPDX-License-Identifier: GPL-3.0-or-later
(function() {
    'use strict';

    // A run of a built-in list (data/presets.json), whoever starts it: the
    // lists drawer's + and ⟳, the AI tab's MAX (src/ai-max.js) and the ⟳
    // auto-update (feedAuto). The job ignores the list's games as this build
    // and the AI tab's boxes have them, and first takes off the games the
    // list once ignored that it no longer has (a later release dropped them,
    // or a box ticked since keeps them). A game comes off only when all hold:
    //  - its newest log entry is this list's ignore, not undone. Any later
    //    entry (a swipe, another list, a job that found the game ignored and
    //    wanted it too) wins, and a game the log no longer has (its 20000 cap)
    //    stays. A wish to ignore beats the list's wish to take off;
    //  - no other list the user ran (a done mark at any rev), queued or set to
    //    ⟳ has it, and it is no AI game the boxes leave in when the list is an
    //    AI one (a game that moved to another year's list) or the AI tab's
    //    level ignores AI games while browsing (HIGH and MAX);
    //  - Steam still has it red, and no job wanted it since the list was
    //    queued. The drainer leaves a game the user moved to Played Elsewhere
    //    (curator/drainer.js PRESET_REMOVAL_POLICY).
    //
    // feedAuto() queues a list whose ⟳ is on (DoneMarks.autoLists) and that is
    // due: never run, or run at another rev than this build's. One list at a
    // time, and only into a queue with nothing in it but running gesture jobs, so a
    // release that changes several lists runs them one after another. It is
    // called where AiMax.feed is (a job run to its end, a host's boot, the
    // popup) and by the service worker on every change of the queue.

    window.ILAP = window.ILAP || {};

    const AI_KEY = window.ILAP.AI_LIST_PREFIX;

    // Storage shim, duplicated per world on purpose (see src/curator/store.js).
    function get(keys) {
        return new Promise(resolve => chrome.storage.local.get(keys, resolve));
    }

    // The games of the log `log` (oldest first) whose newest entry is a live
    // ignore by `curatorId`, as appid strings, less those in `keepIn` (a Set
    // of appid strings). A DLC that followed its game is left to the game
    // (src/dlc.js inline). A skip changed nothing on Steam and is passed by,
    // but two settle the game and win: a removal the drainer left as Played
    // Elsewhere ('blue'), and another job's wish for it ('dedupe', drainer.js
    // claimListGame). Pure, unit-tested.
    const SETTLES = new Set(['blue', 'dedupe']);
    function removalsOf(log, curatorId, keepIn) {
        const newest = new Map();
        for (const e of log || []) {
            if (!e || !e.appid || (e.skipped && !SETTLES.has(e.skipped))) continue;
            const appid = String(e.appid);
            newest.delete(appid);
            newest.set(appid, e);
        }
        const out = [];
        for (const [appid, e] of newest) {
            if (String(e.curatorId || '') !== curatorId || e.undoneAt || e.dlcOf || e.skipped) continue;
            if (!keepIn.has(appid)) out.push(appid);
        }
        return out;
    }

    // The games list `key` must not take off, as appid strings: its own, those
    // of every other list run, queued or set to ⟳ (`done`, a Set of keys), and
    // with `allAi` on (an AI list, or the AI level ignores AI games while
    // browsing) every AI game the boxes leave in. Pure, unit-tested. `listGames` = ILAP.listGames,
    // `aiGames` = ILAP.aiGames.
    function keptBy(data, key, keep, done, allAi, { listGames, aiGames }) {
        const out = new Set(listGames(data, key, keep).map(String));
        for (const k of done) {
            if (k !== key) for (const a of listGames(data, k, keep)) out.add(String(a));
        }
        if (allAi) for (const a of aiGames(data, keep)) out.add(String(a));
        return out;
    }

    // What a run of list `key` queues, as { appids, removals, rev }, or null
    // for a list this build does not ship. An AI list leaves out the games the
    // user un-ignored by hand (I.AI_SPARED_KEY).
    async function plan(key) {
        const I = window.ILAP;
        const S = I.Settings;
        const data = await I.loadPresets();
        if (!data || !data.rev || !Object.prototype.hasOwnProperty.call(data.rev, key)) return null;
        const keys = Object.keys(data.rev);
        const DoneMarks = I.Curator.DoneMarks;
        const d = await get([S.KEYS.AI_LEVEL, I.AI_SPARED_KEY, ...Object.values(S.AI_KEEP_KEYS),
            ...keys.map(k => DoneMarks.PRESET_DONE_PREFIX + k)]);
        const keep = S.aiKeepOf(d);
        // A list queued or set to ⟳ will ignore its games, as a run one has.
        const Store = I.Curator.Store;
        const queued = (await Store.getQueue()).map(j => j.presetKey);
        const auto = await DoneMarks.autoLists(keys);
        const wanted = new Set(keys.filter(k => typeof d[DoneMarks.PRESET_DONE_PREFIX + k] === 'string'
            || auto.has(k) || queued.includes(k)));
        const allAi = key.startsWith(AI_KEY) || S.normalizeAiLevel(d[S.KEYS.AI_LEVEL]) >= S.AI_LEVELS.HIGH;
        const keepIn = keptBy(data, key, keep, wanted, allAi, I);
        const log = await I.IgnoreLog.getLog();
        const spared = new Set(key.startsWith(AI_KEY) && Array.isArray(d[I.AI_SPARED_KEY])
            ? d[I.AI_SPARED_KEY].map(String) : []);
        return {
            appids: I.listGames(data, key, keep).filter(a => !spared.has(String(a))),
            removals: removalsOf(log, Store.PRESET_ID_PREFIX + key, keepIn),
            rev: I.listRev(data, key, keep),
        };
    }

    // Queue a run of list `key`, its games and those to take off each followed
    // by their DLCs. `idle`: only into a queue with no job but gesture ones.
    // `byMax`: queued by the AI tab's MAX (Store.stagePreset).
    // Store.stagePreset's outcome, or null for a list this build does not ship.
    // A list with nothing to queue is marked done at its rev, as a run of it
    // would be, so ⟳ and MAX stop planning it on every call.
    async function stage(key, { idle, byMax } = {}) {
        const p = await plan(key);
        if (!p) return null;
        const I = window.ILAP;
        const out = await I.Curator.Store.stagePreset(key, await I.Dlc.inline(p.appids), p.rev,
            { removals: await I.Dlc.inlineLogged(p.removals), idle, byMax });
        if (out && out.kind === 'empty') await I.Curator.DoneMarks.markPresetDone({ presetKey: key, presetRev: p.rev });
        return out;
    }

    async function feedAutoOnce() {
        const I = window.ILAP;
        const S = I.Settings;
        const Store = I.Curator.Store;
        const DoneMarks = I.Curator.DoneMarks;
        const d = await get([S.KEYS.MASTER, ...Object.values(S.AI_KEEP_KEYS)]);
        if (!S.isOn(d[S.KEYS.MASTER])) return null;
        if (!Store.idleQueue(await Store.getQueue())) return null;
        const data = await I.loadPresets();
        const auto = await DoneMarks.autoLists(Object.keys((data && data.rev) || {}));
        if (!auto.size) return null;
        const { blocked } = await DoneMarks.presetMarks(I.aiDoneRevs(data, S.aiKeepOf(d)));
        // A due list with nothing to queue (the boxes keep all its games)
        // gives way to the next.
        for (const key of [...auto].filter(k => !blocked.has(k))) {
            const out = await stage(key, { idle: true });
            if (out && out.kind !== 'empty') return out;
        }
        return null;
    }

    // One feed at a time in this context. Never rejects: its callers do not
    // wait on it.
    const serial = window.ILAP.serialChain();
    function feedAuto() {
        return serial(feedAutoOnce).catch((e) => {
            console.warn('[ILAP] list auto-update failed:', e);
            return null;
        });
    }

    window.ILAP.PresetRun = Object.freeze({ plan, stage, feedAuto, removalsOf, keptBy });
})();
