// SPDX-License-Identifier: GPL-3.0-or-later
(function() {
    'use strict';

    // A game the extension ignores takes its DLCs along, and un-ignored, takes
    // them off again (ilap_dlc_follow, on unless set to false). data/dlc.json
    // (scripts/build-presets.js) lists each game's DLCs: { <game>: [dlc, ...] }.
    //  - inline: a list job's games, each followed by its DLCs, staged with it;
    //  - follow, unfollow: one game's ignore or rollback landed (a swipe, a shot,
    //    a bundle's game, the Queue Helpers): its DLCs go into the gesture job
    //    of that direction, or past FOLLOW_MAX into a job of their own
    //    (Store.DLC_JOBS_MAX of them per direction, past it they stay as they are).
    // The drainer sends a DLC only where its game went (drainer.js `orphan`):
    // a game skipped or rolled back leaves its DLCs as they are.

    window.ILAP = window.ILAP || {};

    // The most DLCs that go into a gesture job, which a swipe shares.
    const FOLLOW_MAX = 50;

    // The file ships with the build and never changes under it. A failed read
    // is tried again on the next call.
    let table = null;
    function load() {
        if (!table) {
            table = fetch(chrome.runtime.getURL('data/dlc.json'))
                .then(r => r.json())
                .catch((e) => { table = null; throw e; });
        }
        return table;
    }

    const dlcsOf = (data, game) => (Object.prototype.hasOwnProperty.call(data, game)
        ? data[game].map(String) : []);

    function enabled() {
        const Settings = window.ILAP.Settings;
        const key = Settings.KEYS.DLC_FOLLOW;
        return new Promise(resolve => chrome.storage.local.get({ [key]: true }, r => resolve(Settings.isOn(r[key]))));
    }

    // A list's games, each followed by its DLCs (Store.followerItem), or the
    // list as it is with the switch off. A DLC the list names on its own, or
    // that an earlier game of it already took, stays where it is.
    async function inline(appids) {
        const list = (appids || []).map(String);
        if (!(await enabled())) return list;
        const data = await load();
        return spread(list, game => dlcsOf(data, game));
    }

    // The DLCs the log has following each game (IgnoreLog.followersOf),
    // whatever the switch says now: a rollback takes off only those. A DLC
    // ignored on its own stays ignored.
    const loggedFollowers = async (games) => {
        const Log = window.ILAP.IgnoreLog;
        const followers = Log.followersOf(await Log.getLog(), games);
        return game => followers.get(game) || [];
    };

    // A rollback's list, each game followed by its logged DLCs.
    async function inlineLogged(appids) {
        const list = (appids || []).map(String);
        return spread(list, await loggedFollowers(list));
    }

    function spread(list, dlcsOfGame) {
        const Store = window.ILAP.Curator.Store;
        const listed = new Set(list);
        const out = [];
        for (const game of list) {
            out.push(game);
            for (const dlc of dlcsOfGame(game)) {
                if (listed.has(dlc)) continue;
                listed.add(dlc);
                out.push(Store.followerItem(dlc, game));
            }
        }
        return out;
    }

    async function queue(undo, game, name, since) {
        if (!undo && !(await enabled())) return;
        const dlcs = undo ? (await loggedFollowers([String(game)]))(String(game))
            : dlcsOf(await load(), String(game));
        if (!dlcs.length) return;
        const Store = window.ILAP.Curator.Store;
        if (dlcs.length <= FOLLOW_MAX
            && (await Store.enqueueFollowers({ undo, game, dlcs, since })).kind === 'added') return;
        await Store.stageDlc({ undo, game, name, dlcs, since });
    }

    // Never rejects: the game's own ignore or rollback is done either way.
    const settle = (p) => p.catch((e) => console.warn('[ILAP] DLC follow failed:', e));

    // The game's red ignore landed at `since`, taken before its log entry,
    // whose time is no earlier.
    const follow = (game, name, since) => settle(queue(false, game, name, since));
    // The game's rollback landed.
    const unfollow = (game, name) => settle(queue(true, game, name, Date.now()));

    window.ILAP.Dlc = Object.freeze({ load, enabled, inline, inlineLogged, follow, unfollow, FOLLOW_MAX });
})();
