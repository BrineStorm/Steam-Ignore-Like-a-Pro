// SPDX-License-Identifier: GPL-3.0-or-later
(function() {
    'use strict';

    // The AI tab's MAX level: on top of HIGH it queues the built-in AI lists
    // (data/presets.json → ai) one at a time, less the games the ticked boxes
    // keep, as a + in the lists drawer would. A list run to its end at this
    // build's rev is done, and one an update changed is due again.
    //
    // feed() is called where the next list can become due: a job run to its
    // end (the drainer's afterFinished, in the tab and in the service worker),
    // a host's boot, the popup, the extension switched on, and the AI tab's
    // tick on MAX. It does nothing with the extension off, while an AI list
    // is queued, or with the queue full. Under MAX, or on MAX with its lists
    // switched off (Settings.KEYS.AI_MAX_DRAIN), it only drops what MAX left
    // (a level lowered where the popup's own drop did not run to its end). A
    // list rolled back is passed over until the level goes under MAX and back
    // (DoneMarks.parkedLists). Two contexts feeding at the
    // same instant can each write the queue (mutateQueue is serialized per
    // context only), as two + in two tabs can.

    window.ILAP = window.ILAP || {};

    const AI_KEY = window.ILAP.AI_LIST_PREFIX;
    const UPCOMING_RE = /^upcoming_/;
    const YEAR_RE = /^\d{4}$/;

    // Storage shim, duplicated per world on purpose (see src/curator/store.js).
    function get(keys) {
        return new Promise(resolve => chrome.storage.local.get(keys, resolve));
    }

    // The released years newest first, then the upcoming ones soonest first,
    // then 'tba', then the older ones together (scripts/build-presets.js bucketOf).
    function rank(b) {
        if (YEAR_RE.test(b)) return [0, -b];
        if (UPCOMING_RE.test(b)) return [1, parseInt(b.slice('upcoming_'.length), 10)];
        if (b === 'tba') return [2, 0];
        return [3, 0];
    }

    // The AI lists MAX may queue, in the order it queues them: those this build
    // ships less the done ones (`blocked`, DoneMarks.presetMarks). Pure, unit-tested.
    function dueLists(data, blocked) {
        const rev = (data && data.rev) || {};
        return Object.keys((data && data.ai) || {})
            .sort((a, b) => {
                const ra = rank(a), rb = rank(b);
                return ra[0] - rb[0] || ra[1] - rb[1];
            })
            .map(bucket => AI_KEY + bucket)
            .filter(key => rev[key] && !blocked.has(key));
    }

    // MAX stored, with its lists switched on (off only when false).
    const draining = (d, S) => S.normalizeAiLevel(d[S.KEYS.AI_LEVEL]) === S.AI_LEVELS.MAX && S.isOn(d[S.KEYS.AI_MAX_DRAIN]);

    async function feedOnce() {
        const I = window.ILAP;
        const S = I.Settings;
        const K = S.KEYS;
        const Marks = I.Curator.DoneMarks;
        const d = await get([K.MASTER, K.AI_LEVEL, K.AI_MAX_DRAIN, ...Object.values(S.AI_KEEP_KEYS)]);
        if (!S.isOn(d[K.MASTER])) return null;
        const Store = I.Curator.Store;
        if (!draining(d, S)) {
            if ((await Marks.parkedLists()).size || (await Store.getQueue()).some(j => j.byMax)) await drop();
            return null;
        }
        const queue = await Store.getQueue();
        const prefix = Store.PRESET_ID_PREFIX + AI_KEY;
        if (queue.some(j => String(j.curatorId || '').startsWith(prefix))) return null;
        // A full queue takes the list on a later call. Its plan would read the
        // whole ignore log on every page load for nothing.
        if (Store.cappedCount(queue) >= Store.MAX_JOBS) return null;
        const keep = S.aiKeepOf(d);
        const data = await I.loadPresets();
        const { blocked } = await Marks.presetMarks(I.aiDoneRevs(data, keep));
        for (const key of await Marks.parkedLists()) blocked.add(key);
        // A list with nothing to queue (the boxes keep all its games, and none
        // to take off) is marked done and gives way to the next. The run also
        // takes off what the list once ignored and no longer has
        // (src/preset-run.js).
        let out = null;
        for (const key of dueLists(data, blocked)) {
            out = await I.PresetRun.stage(key, { byMax: true });
            if (out && out.kind !== 'empty') break;
        }
        if (!out || out.kind === 'empty') return null;
        // A level lowered, or the lists switched off, while the list was
        // staged found no job to drop.
        if (!draining(await get([K.AI_LEVEL, K.AI_MAX_DRAIN]), S)) await drop();
        return out;
    }

    // A level under MAX, or MAX's lists switched off, takes them off the
    // queue (the AI tab, on save).
    // What they already ignored stays ignored. A job MAX queued is the only
    // kind the queue panel will not remove (its Remove is locked), since MAX
    // would queue it again. The lists rolled back are MAX's again from here.
    async function drop() {
        const Curator = window.ILAP.Curator;
        await Curator.DoneMarks.clearParked();
        for (const job of await Curator.Store.getQueue()) {
            if (job.byMax) await Curator.Store.removeJob(job.id);
        }
    }

    // One feed at a time in this context, so two calls in a row stage one list.
    // Never rejects: its callers do not wait on it.
    const serial = window.ILAP.serialChain();
    function feed() {
        return serial(feedOnce).catch((e) => {
            console.warn('[ILAP] AI MAX feed failed:', e);
            return null;
        });
    }

    window.ILAP.AiMax = Object.freeze({ feed, drop, dueLists });
})();
