// SPDX-License-Identifier: GPL-3.0-or-later
(function() {
    'use strict';

    // What finished jobs leave behind, apart from the queue (curator/store.js):
    //  - a built-in list run to its end: `ilap_preset_done_<key>` = the list's rev
    //    (data/presets.json), so the lists menu offers it no more. One key per
    //    list, so two drainers finishing two lists at once never write over each
    //    other. A list run at an older rev shows a blue dot in the menu until
    //    it runs again. So do the lists button and the folders it is in, until
    //    the user opens them once (`ilap_lists_seen_<scope>`, the popup writes it).
    //    `ilap_preset_auto_<key>` = true: the list's ⟳ is on, so each release that
    //    changes it queues it again (src/preset-run.js). The popup writes it, and
    //    a rollback of the list takes it with the done mark.
    //    `ilap_ai_max_parked` = [key...]: the lists rolled back since the AI
    //    level was last under MAX, which MAX does not queue (src/ai-max.js);
    //  - a bundle run to its end: its entry in `ilap_ignored_bundles` =
    //    { '<bundle|sub>_<id>': { ts, appids, ignored } }, for the IGNORED badge
    //    on its capsules, and on its games that ended up on Steam's list
    //    (`ignored` = { appid: reason }). The appids let a rollback of any of its
    //    games take the capsules' badge off, and the game leaves `ignored`;
    //  - a game the AI tab's HIGH level queued and Steam refused: its entry in
    //    `ilap_ai_refused` = { <appid>: { ts, why } }, so the switch leaves it
    //    unshot for a while instead of shooting and POSTing it on every page.
    // The drainer writes all three (marks on a finished job or a dropped entry,
    // unmarks on a rollback), the lists menu and the Manual-Ignore tabs read them.

    window.ILAP = window.ILAP || {};
    window.ILAP.Curator = window.ILAP.Curator || {};

    const Store = window.ILAP.Curator.Store;

    const PRESET_DONE_PREFIX = 'ilap_preset_done_';
    const PRESET_AUTO_PREFIX = 'ilap_preset_auto_';
    const MAX_PARKED_KEY = 'ilap_ai_max_parked';
    const LISTS_SEEN_PREFIX = 'ilap_lists_seen_';
    const IGNORED_BUNDLES_KEY = 'ilap_ignored_bundles';
    const IGNORED_BUNDLES_MAX = 300;
    const BUNDLE_KEY_RE = /^(bundle|sub)_\d+$/;

    // Storage shim, duplicated per world on purpose (see src/curator/store.js).
    function get(keys) {
        return new Promise(resolve => chrome.storage.local.get(keys, resolve));
    }
    function set(obj) {
        return new Promise(resolve => chrome.storage.local.set(obj, resolve));
    }
    function remove(keys) {
        return new Promise(resolve => chrome.storage.local.remove(keys, resolve));
    }

    // --- built-in lists ---------------------------------------------------------

    // A built-in list job that ran to its end: its list is marked done with its
    // rev. A list the user removed was not run, so it stays on offer.
    // presetDoneWrite: the keys of that mark, for the drainer to write with the
    // job's removal in one storage write, so no feeder reads the list as
    // neither queued nor done in between (PresetRun.feedAuto, AiMax.feed).
    function presetDoneWrite(job) {
        return job && job.presetKey ? { [PRESET_DONE_PREFIX + job.presetKey]: job.presetRev || '' } : {};
    }
    async function markPresetDone(job) {
        if (!job || !job.presetKey) return;
        await set(presetDoneWrite(job));
    }

    // Games rolled back: a built-in list that ignored any of them is offered
    // again, and its auto-update goes off, so no release puts them back.
    // The AI tab's MAX passes the list over too (parkedLists) until the level
    // is set under MAX and back (clearParked), or it would queue the games
    // again at once. Parked first, so no feed sees the list undone and not
    // parked. `curatorIds` = the rolled-back log entries' ids (IgnoreLog.markUndone).
    async function unmarkPresets(curatorIds) {
        const prefix = Store.PRESET_ID_PREFIX;
        const lists = (curatorIds || []).map(String)
            .filter(id => id.indexOf(prefix) === 0)
            .map(id => id.slice(prefix.length));
        if (!lists.length) return;
        const parked = await parkedLists();
        if (lists.some(k => !parked.has(k))) await set({ [MAX_PARKED_KEY]: [...new Set([...parked, ...lists])] });
        await remove(lists.flatMap(k => [PRESET_DONE_PREFIX + k, PRESET_AUTO_PREFIX + k]));
    }

    // The lists rolled back since the AI level was last under MAX, as a Set of keys.
    async function parkedLists() {
        const res = await get([MAX_PARKED_KEY]);
        return new Set(Array.isArray(res[MAX_PARKED_KEY]) ? res[MAX_PARKED_KEY].map(String) : []);
    }

    async function clearParked() {
        await remove(MAX_PARKED_KEY);
    }

    // The lists of `keys` whose ⟳ is on, as a Set.
    async function autoLists(keys) {
        const res = await get((keys || []).map(k => PRESET_AUTO_PREFIX + k));
        return new Set((keys || []).filter(k => res[PRESET_AUTO_PREFIX + k] === true));
    }

    // The ⟳ of list `key` turned on or off.
    async function setAuto(key, on) {
        if (on) await set({ [PRESET_AUTO_PREFIX + key]: true });
        else await remove(PRESET_AUTO_PREFIX + key);
    }

    // A rev without the keep tags an AI list's done mark ends in ('+t', '+l').
    const baseRev = (rev) => String(rev).split('+')[0];

    // What the lists menu shows of each built-in list, from one storage read
    // `res` (pure, unit-tested). `revs` = { <key>: rev or [rev...] }, the revs
    // a list counts as done at, all of them on the shipped rev
    // (data/presets.json → rev). Two Sets of keys:
    //  - blocked: queued, or done at a rev of its array. The menu cannot offer it;
    //  - updated: run to its end at an older version of the list, so a run
    //    would ignore the new games, and not queued. A keep box ticked or
    //    cleared since leaves the base rev as it is: no dot.
    // And `seen` = { <scope>: Set of seenMark }, for each of `scopes`: the
    // updated lists the user has seen with that scope open (markListsSeen).
    function presetMarksOf(res, revs, scopes) {
        const queue = Array.isArray(res[Store.QUEUE_KEY]) ? res[Store.QUEUE_KEY] : [];
        const queued = new Set(queue.map(j => j.curatorId));
        const blocked = new Set(), updated = new Set();
        for (const k of Object.keys(revs || {})) {
            const done = res[PRESET_DONE_PREFIX + k];
            const at = [].concat(revs[k]);
            if (queued.has(Store.PRESET_ID_PREFIX + k) || at.includes(done)) blocked.add(k);
            else if (typeof done === 'string' && baseRev(done) !== baseRev(at[0])) updated.add(k);
        }
        const seen = {};
        for (const s of scopes || []) {
            const marks = res[LISTS_SEEN_PREFIX + s];
            seen[s] = new Set(Array.isArray(marks) ? marks.map(String) : []);
        }
        return { blocked, updated, seen };
    }

    async function presetMarks(revs, scopes) {
        const keys = Object.keys(revs || {});
        const res = await get([Store.QUEUE_KEY]
            .concat(keys.map(k => PRESET_DONE_PREFIX + k), (scopes || []).map(s => LISTS_SEEN_PREFIX + s)));
        return presetMarksOf(res, revs, scopes);
    }

    // An updated list as a seen set has it: its key and the shipped rev
    // without keep tags, so a newer version of it is news again.
    const seenMark = (key, rev) => key + '@' + baseRev(rev);

    // The user opened the lists menu (scope 'tab') or one of its folders
    // while `marks` (seenMark) were its updated lists: their dot there stays
    // away until another list, or a newer version of one, is updated.
    async function markListsSeen(scope, marks) {
        await set({ [LISTS_SEEN_PREFIX + scope]: marks });
    }

    // --- bundles ------------------------------------------------------------------

    // The marks map, serialized within this context like the queue. Two contexts
    // finishing two bundles in the same instant can lose one mark (no CAS): the
    // bundle then shows no badge, and a swipe on it re-runs a job of dedupe skips.
    const bundleSerial = window.ILAP.serialChain();
    async function getBundleMarks() {
        const marks = (await get(IGNORED_BUNDLES_KEY))[IGNORED_BUNDLES_KEY];
        return marks && typeof marks === 'object' ? marks : {};
    }

    // A bundle job that ran to its end: its capsules get the IGNORED badge, and
    // so do `ignored` ({ appid: reason }, the drainer's word for which of its
    // games are on Steam's list). The oldest marks go past IGNORED_BUNDLES_MAX.
    function markBundleDone(job, ignored) {
        if (!job || !BUNDLE_KEY_RE.test(String(job.curatorId))) return Promise.resolve();
        return bundleSerial(async () => {
            const marks = await getBundleMarks();
            marks[job.curatorId] = { ts: Date.now(), appids: (job.appids || []).map(String), ignored: ignored || {} };
            const keep = Object.keys(marks).sort((a, b) => (marks[b].ts || 0) - (marks[a].ts || 0))
                .slice(0, IGNORED_BUNDLES_MAX);
            const next = {};
            for (const k of keep) next[k] = marks[k];
            await set({ [IGNORED_BUNDLES_KEY]: next });
        });
    }

    // Games rolled back: a bundle with any of them in it is no longer all
    // ignored. Its other games stay badged: the mark stays, with the games
    // rolled back out of it and `partial` set, which badges no capsule.
    function unmarkBundlesWith(appids) {
        const gone = new Set((appids || []).map(String));
        return bundleSerial(async () => {
            const marks = await getBundleMarks();
            const hit = Object.keys(marks).filter(k => (marks[k].appids || []).some(a => gone.has(String(a))));
            if (!hit.length) return;
            for (const k of hit) {
                const left = Object.keys(marks[k].ignored || {}).filter(a => !gone.has(a));
                if (!left.length) { delete marks[k]; continue; }
                const ignored = {};
                for (const a of left) ignored[a] = marks[k].ignored[a];
                marks[k] = Object.assign({}, marks[k], {
                    appids: (marks[k].appids || []).map(String).filter(a => !gone.has(a)), ignored, partial: true,
                });
            }
            await set({ [IGNORED_BUNDLES_KEY]: marks });
        });
    }

    // --- list names -----------------------------------------------------------------

    // The names of the curators and bundles the user queued: `ilap_list_names` =
    // { <curatorId>: { name, ts } }, for the frame on an ignored game's page
    // (manual-ignore/list-frame.js). Written as a list is queued, or by a game
    // page that read a missing name from Steam. The oldest go past LIST_NAMES_MAX.
    const LIST_NAMES_KEY = 'ilap_list_names';
    const LIST_NAMES_MAX = 500;
    const namesSerial = window.ILAP.serialChain();

    async function listNames() {
        const names = (await get(LIST_NAMES_KEY))[LIST_NAMES_KEY];
        return names && typeof names === 'object' ? names : {};
    }

    function noteListName(id, name) {
        const clean = window.ILAP.Sanitizer.sanitizeName(name);
        if (!id || !clean) return Promise.resolve();
        return namesSerial(async () => {
            const names = await listNames();
            if (names[id] && names[id].name === clean) return;
            names[id] = { name: clean, ts: Date.now() };
            const keep = Object.keys(names).sort((a, b) => (names[b].ts || 0) - (names[a].ts || 0))
                .slice(0, LIST_NAMES_MAX);
            const next = {};
            for (const k of keep) next[k] = names[k];
            await set({ [LIST_NAMES_KEY]: next });
        });
    }

    // --- AI games Steam refused ---------------------------------------------------

    // How long a refused game stays unshot, by the refusal. 'unavailable' is
    // a game not sold in the user's region, which a month rarely changes. Any
    // other refusal may be passing, so it is tried again the next day.
    const DAY_MS = 24 * 60 * 60 * 1000;
    const AI_REFUSED_KEY = 'ilap_ai_refused';
    const AI_REFUSED_MS = Object.freeze({ unavailable: 30 * DAY_MS, failed: DAY_MS });
    const AI_REFUSED_MAX = 500;

    const refusalHeld = (r, now) => !!r && Number.isFinite(r.ts) && r.ts <= now
        && now - r.ts < (AI_REFUSED_MS[r.why] || AI_REFUSED_MS.failed);

    // The appids whose refusal still holds at `now`, from a stored map
    // (pure, unit-tested).
    function aiHeld(map, now) {
        const out = new Set();
        if (!map || typeof map !== 'object') return out;
        for (const id of Object.keys(map)) {
            if (/^\d+$/.test(id) && refusalHeld(map[id], now)) out.add(id);
        }
        return out;
    }

    // The map after one refusal: entries that no longer hold are dropped, and
    // past AI_REFUSED_MAX the oldest go (pure, unit-tested).
    function withRefusal(map, appid, why, now) {
        const next = {};
        for (const id of aiHeld(map, now)) next[id] = map[id];
        next[String(appid)] = { ts: now, why: why === 'unavailable' ? 'unavailable' : 'failed' };
        const keep = Object.keys(next).sort((a, b) => next[b].ts - next[a].ts).slice(0, AI_REFUSED_MAX);
        const out = {};
        for (const id of keep) out[id] = next[id];
        return out;
    }

    const refusedSerial = window.ILAP.serialChain();

    // A browsing entry the drainer dropped (`why` as _dropEntry gives it).
    function markAiRefused(appid, why) {
        if (!/^\d+$/.test(String(appid))) return Promise.resolve();
        return refusedSerial(async () => {
            const cur = (await get(AI_REFUSED_KEY))[AI_REFUSED_KEY];
            await set({ [AI_REFUSED_KEY]: withRefusal(cur, appid, why, Date.now()) });
        });
    }

    // The games the browsing switch leaves unshot for now, a Set of appid strings.
    async function aiRefusedNow() {
        return aiHeld((await get(AI_REFUSED_KEY))[AI_REFUSED_KEY], Date.now());
    }

    window.ILAP.Curator.DoneMarks = Object.freeze({
        markPresetDone, presetDoneWrite, unmarkPresets, parkedLists, clearParked, autoLists, setAuto, presetMarks, presetMarksOf, seenMark, markListsSeen,
        getBundleMarks, markBundleDone, unmarkBundlesWith,
        listNames, noteListName,
        markAiRefused, aiRefusedNow, aiHeld, withRefusal,
        PRESET_DONE_PREFIX, PRESET_AUTO_PREFIX, MAX_PARKED_KEY, LISTS_SEEN_PREFIX, IGNORED_BUNDLES_KEY, IGNORED_BUNDLES_MAX, BUNDLE_KEY_RE,
        LIST_NAMES_KEY, LIST_NAMES_MAX,
        AI_REFUSED_KEY, AI_REFUSED_MS, AI_REFUSED_MAX,
    });
})();
