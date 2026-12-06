// SPDX-License-Identifier: GPL-3.0-or-later
(function() {
    'use strict';

    // The built-in lists (data/presets.json, built by scripts/build-presets.js)
    // and the rules read from them, for the content script and the popup.
    //  - loadPresets: the file, read once per context.
    //  - aiGames: what the AI tab counts as AI games, less the kept ones.
    //  - aiKinds: what kind of AI a kept-able game uses, for its flag, or
    //    that it lost its disclosure, for its page's flag.
    //  - aiDemos: the game each listed demo belongs to.
    //  - aiRev, aiDoneRevs, keepOfRev: an AI list's rev tagged with the ticked
    //    boxes, the revs each list counts as done at, and the boxes a rev names.
    //  - AI_LIST_PREFIX, AI_KEEP_TAG, AI_SPARED_KEY: what starts an AI list's
    //    key, the tag of each box, and the games un-ignored by hand.
    //  - listGames, listRev: a list's games and rev as a run queues them.

    // The file ships with the build and never changes under it. A failed read
    // is tried again on the next call.
    let presets = null;
    function loadPresets() {
        if (!presets) {
            presets = fetch(chrome.runtime.getURL('data/presets.json'))
                .then(r => r.json())
                .catch((e) => { presets = null; throw e; });
        }
        return presets;
    }

    // The AI games of the built-in lists (data.ai, every year) less the games
    // the AI tab's ticked boxes keep (data.aikeep by kind, data.airemoved for
    // 'removed'), as a Set of numbers. keep = { translation, ingame, removed };
    // no keep gives every listed AI game. The
    // one rule of what the AI tab ignores: the lists' + (popup), the browsing
    // level (manual-ignore/ai-browse.js) and the Classic DQ's HIGH level
    // (explore-queue/utils.js AiVerdict). Built once per data object and boxes.
    const aiMemo = new WeakMap();
    function aiGames(data, keep) {
        const k = keep || {};
        const key = (k.translation === true ? 't' : '') + (k.ingame === true ? 'l' : '') + (k.removed === true ? 'r' : '');
        let byKey = aiMemo.get(data);
        if (!byKey) aiMemo.set(data, byKey = new Map());
        if (byKey.has(key)) return byKey.get(key);
        const kept = new Set();
        for (const kind of ['translation', 'ingame']) {
            if (k[kind] !== true) continue;
            for (const a of ((data.aikeep || {})[kind] || [])) kept.add(Number(a));
        }
        if (k.removed === true) for (const a of data.airemoved || []) kept.add(Number(a));
        const set = new Set();
        for (const list of Object.values(data.ai || {})) {
            for (const a of list) if (!kept.has(Number(a))) set.add(Number(a));
        }
        byKey.set(key, set);
        return set;
    }

    // The kind of AI use the lists know a game for, by appid number:
    // 'ingame' (AI runs while the game is played) or 'translation' (AI only
    // translates it). A game in both is 'ingame', the use a player meets. A game
    // in neither has no entry: its AI made something else. A game whose developer removed the disclosure
    // (data.airemoved) is 'removed' whatever the removed text said, the boxes
    // still go by data.aikeep. Built once per data.
    const kindMemo = new WeakMap();
    function aiKinds(data) {
        if (!data || typeof data !== 'object') return new Map();
        let kinds = kindMemo.get(data);
        if (kinds) return kinds;
        kinds = new Map();
        const keep = data.aikeep || {};
        for (const a of keep.translation || []) kinds.set(Number(a), 'translation');
        for (const a of keep.ingame || []) kinds.set(Number(a), 'ingame');
        for (const a of data.airemoved || []) kinds.set(Number(a), 'removed');
        kindMemo.set(data, kinds);
        return kinds;
    }

    // The demos in the AI lists (data.aidemos), as a Map demo appid number →
    // its game's appid number. Built once per data.
    const demoMemo = new WeakMap();
    function aiDemos(data) {
        if (!data || typeof data !== 'object') return new Map();
        let demos = demoMemo.get(data);
        if (demos) return demos;
        demos = new Map();
        for (const [demo, game] of Object.entries(data.aidemos || {})) demos.set(Number(demo), Number(game));
        demoMemo.set(data, demos);
        return demos;
    }

    // An AI list's rev gets a tag per ticked box, in this order, so its done
    // mark says which games it left out (keepOfRev reads the tags back).
    const KEEP_TAG = Object.freeze({ translation: '+t', ingame: '+l', removed: '+r' });
    // What starts the key of every AI list ('ai_2026').
    const AI_KEY = 'ai_';
    // The games the user un-ignored by hand, as appid strings
    // (manual-ignore/ai-browse.js AiSpared): no AI list or level shoots them again.
    const AI_SPARED_KEY = 'ilap_ai_spared';
    const tickedOf = (keep) => Object.keys(KEEP_TAG).filter(kind => (keep || {})[kind] === true);
    function aiRev(rev, keep) {
        return rev + tickedOf(keep).map(kind => KEEP_TAG[kind]).join('');
    }

    // The boxes an AI list's rev or done mark was tagged with (aiRev), as the
    // keep aiGames takes.
    function keepOfRev(rev) {
        const tags = String(rev).split('+').slice(1).map(t => '+' + t);
        const keep = {};
        for (const kind of Object.keys(KEEP_TAG)) keep[kind] = tags.includes(KEEP_TAG[kind]);
        return keep;
    }

    // The revs each list in data.rev counts as done at, by its key. An AI list
    // counts only at the boxes ticked now: one run with a box clear that is
    // now ticked ignored games the box keeps, and its next run takes them off
    // (src/preset-run.js). One run with a box ticked that is now clear left
    // games out. Either way the list is due again.
    function aiDoneRevs(data, keep) {
        const rev = (data && data.rev) || {};
        const revs = {};
        for (const key of Object.keys(rev)) revs[key] = key.startsWith(AI_KEY) ? aiRev(rev[key], keep) : rev[key];
        return revs;
    }

    // A list's games as a run queues them: an AI list's less the games the
    // ticked boxes keep (aiGames).
    function listGames(data, key, keep) {
        if (!key.startsWith(AI_KEY)) return (data && data[key]) || [];
        const games = aiGames(data, keep);
        return ((data.ai || {})[key.slice(AI_KEY.length)] || []).filter(a => games.has(Number(a)));
    }

    // A list's rev as a run queues it: an AI list's tagged with the ticked boxes.
    function listRev(data, key, keep) {
        const rev = ((data && data.rev) || {})[key];
        return key.startsWith(AI_KEY) ? aiRev(rev, keep) : rev;
    }

    window.ILAP = window.ILAP || {};
    window.ILAP.loadPresets = loadPresets;
    window.ILAP.aiGames = aiGames;
    window.ILAP.aiKinds = aiKinds;
    window.ILAP.aiDemos = aiDemos;
    window.ILAP.aiRev = aiRev;
    window.ILAP.aiDoneRevs = aiDoneRevs;
    window.ILAP.listGames = listGames;
    window.ILAP.listRev = listRev;
    window.ILAP.keepOfRev = keepOfRev;
    window.ILAP.AI_LIST_PREFIX = AI_KEY;
    window.ILAP.AI_KEEP_TAG = KEEP_TAG;
    window.ILAP.AI_SPARED_KEY = AI_SPARED_KEY;
})();
