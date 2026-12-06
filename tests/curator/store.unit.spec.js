const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { loadEscape } = require('../_escape.js');

// The curator storage model (src/curator/store.js, cache.js) keeps its decision
// logic in pure helpers — evictCache (TTL + LRU), isFresh, and lockFree (lease
// takeability, src/curator/lease.js) — so they unit-test in Node without
// chrome.storage. The queue RMW
// path (mutateQueue serialization, cursor keys) is unit-tested below against an
// async in-memory chrome.storage stub; the rest is exercised via the drainer E2E.
function loadStore() {
    const code = fs.readFileSync(
        path.join(__dirname, '..', '..', 'src', 'curator', 'store.js'),
        'utf8'
    );
    const sandbox = { window: {} };
    vm.createContext(sandbox);
    loadEscape(sandbox);
    vm.runInContext(code, sandbox);
    return sandbox.window.ILAP.Curator.Store;
}

function loadCache() {
    const sandbox = { window: {} };
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(
        path.join(__dirname, '..', '..', 'src', 'curator', 'cache.js'), 'utf8'), sandbox);
    return sandbox.window.ILAP.Curator.Cache;
}

// Load the store against an async chrome.storage.local stub. Every get/set/remove
// completes on a macrotask (setTimeout 0), so an UNserialized read-modify-write
// genuinely interleaves — exactly the lost-update race mutateQueue must close.
function loadStoreWithChrome(initial) {
    const code = fs.readFileSync(
        path.join(__dirname, '..', '..', 'src', 'curator', 'store.js'),
        'utf8'
    );
    const clone = (v) => JSON.parse(JSON.stringify(v));
    const norm = (keys) => (Array.isArray(keys) ? keys : [keys]);
    let data = clone(initial || {});
    const sets = [];    // the keys of each set, in order
    const local = {
        get: (keys, cb) => setTimeout(() => {
            const out = {};
            for (const k of norm(keys)) if (k in data) out[k] = clone(data[k]);
            cb(out);
        }, 0),
        set: (obj, cb) => setTimeout(() => {
            sets.push(Object.keys(obj).sort());
            for (const k of Object.keys(obj)) data[k] = clone(obj[k]);
            if (cb) cb();
        }, 0),
        remove: (keys, cb) => setTimeout(() => {
            for (const k of norm(keys)) delete data[k];
            if (cb) cb();
        }, 0),
    };
    const sandbox = { window: {}, chrome: { storage: { local } }, setTimeout, Date, Math, JSON };
    vm.createContext(sandbox);
    loadEscape(sandbox);
    vm.runInContext(code, sandbox);
    // What a finished job leaves behind (src/curator/done-marks.js), on the same storage.
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'curator', 'done-marks.js'), 'utf8'), sandbox);
    return { Store: sandbox.window.ILAP.Curator.Store, Marks: sandbox.window.ILAP.Curator.DoneMarks, data: () => data, sets };
}

const DAY = 24 * 60 * 60 * 1000;

test.describe('Curator storage — pure helpers (unit)', () => {
    const S = loadStore();
    const C = loadCache();

    test('isFresh respects the TTL window', () => {
        const now = 1_000_000_000_000;
        expect(C.isFresh({ fetchedAt: now - 1 * DAY }, now)).toBe(true);
        expect(C.isFresh({ fetchedAt: now - 8 * DAY }, now)).toBe(false);
        expect(C.isFresh(null, now)).toBe(false);
    });

    test('job types: an untyped job reads as curator, an unknown one has no traits', () => {
        // Curator jobs staged before the field existed have no `type` in storage.
        expect(S.jobType({ id: 'j1', curatorId: '42' })).toBe(S.JOB_TYPE.CURATOR);
        expect(S.jobTraits({ id: 'j1' })).toEqual({ undo: false, gesture: false });
        // A type this build does not know is NOT guessed into curator: it could be a
        // rollback, and draining it as an ignore would ignore what the user wanted back.
        expect(S.jobType({ type: 'from-a-newer-build' })).toBe('from-a-newer-build');
        expect(S.jobTraits({ type: 'from-a-newer-build' })).toBe(null);
        expect(S.jobTraits({ type: S.JOB_TYPE.UNDO })).toEqual({ undo: true, gesture: false });
        expect(S.jobTraits({ type: S.JOB_TYPE.MI })).toEqual({ undo: false, gesture: true });
        expect(S.jobTraits({ type: S.JOB_TYPE.MIUNDO })).toEqual({ undo: true, gesture: true });
    });

    test('cappedCount counts what MAX_JOBS limits: never the gesture jobs, always an unknown type', () => {
        // The staging services used to compare queue.length, so a pending swipe
        // cost a curator slot. The rule lives here now; both services call it.
        const T = S.JOB_TYPE;
        expect(S.cappedCount([])).toBe(0);
        expect(S.cappedCount([
            { id: 'a' },                          // untyped = curator
            { id: 'b', type: T.CURATOR },
            { id: 'u', type: T.UNDO },
            { id: 'm', type: T.MI },
            { id: 'r', type: T.MIUNDO },
        ])).toBe(3);
        // Unknown: it could be either kind, so it takes a place.
        expect(S.cappedCount([{ id: 'x', type: 'from-a-newer-build' }])).toBe(1);
    });

    test('evictCache drops entries older than the 7-day TTL', () => {
        const now = 1_000_000_000_000;
        const cache = {
            fresh: { fetchedAt: now - 1 * DAY, apps: {} },
            stale: { fetchedAt: now - 9 * DAY, apps: {} },
        };
        const out = C.evictCache(cache, now);
        expect(Object.keys(out)).toEqual(['fresh']);
    });

    test('evictCache keeps only the 10 most-recently-fetched curators (LRU cap)', () => {
        const now = 1_000_000_000_000;
        const cache = {};
        // 12 entries, fetchedAt increasing with index → c0 oldest, c11 newest.
        for (let i = 0; i < 12; i++) {
            cache['c' + i] = { fetchedAt: now - (12 - i) * 1000, apps: {} };
        }
        const out = C.evictCache(cache, now);
        const kept = Object.keys(out).sort();
        expect(kept).toHaveLength(10);
        // The two oldest (c0, c1) are evicted; the newest survive.
        expect(out.c0).toBeUndefined();
        expect(out.c1).toBeUndefined();
        expect(out.c11).toBeDefined();
    });

    test('lockFree: a lock is takeable when missing, ours, or expired', () => {
        const sandbox = { window: {} };
        vm.createContext(sandbox);
        loadEscape(sandbox);
        vm.runInContext(fs.readFileSync(
            path.join(__dirname, '..', '..', 'src', 'curator', 'lease.js'), 'utf8'), sandbox);
        const L = sandbox.window.ILAP.Curator.Lease;
        const now = 1_000_000;
        expect(L.lockFree(null, 'me', now)).toBe(true);
        expect(L.lockFree({ owner: 'me', expiresAt: now + 5000 }, 'me', now)).toBe(true);
        expect(L.lockFree({ owner: 'other', expiresAt: now - 1 }, 'me', now)).toBe(true);   // expired
        expect(L.lockFree({ owner: 'other', expiresAt: now + 5000 }, 'me', now)).toBe(false); // held
    });
});

test.describe('Curator storage — what a queue write says (unit)', () => {
    test('undoJobLeft: a rollback job gone from the queue, and nothing else', () => {
        const S = loadStore();
        const mi = { id: 'job_mi', type: 'mi' };
        const undo = { id: 'u1', type: 'undo' };
        const solo = { id: 'job_mi_undo', type: 'miundo' };
        const left = (oldValue, newValue) => S.undoJobLeft({ oldValue, newValue });
        expect(left([undo, mi], [mi])).toBe(true);
        expect(left([solo], undefined)).toBe(true);
        expect(left([undo], [undo, mi])).toBe(false);
        expect(left([mi], [])).toBe(false);
        expect(left(undefined, [undo])).toBe(false);
    });

    test('updateJob: a patch with nothing to change writes nothing, its list included', async () => {
        const { Store, data } = loadStoreWithChrome({ ilap_curator_queue: [{ id: 'x', status: 'enumerating', total: 5 }] });
        const before = JSON.stringify(data());
        await Store.updateJob('x', () => null, ['1']);
        expect(JSON.stringify(data())).toBe(before);
        await Store.updateJob('gone', { total: 1 }, ['1']);
        expect(JSON.stringify(data())).toBe(before);
    });

    test('Lease.freedByOther: a lease another host let go, and nothing else', () => {
        const sandbox = { window: {} };
        vm.createContext(sandbox);
        loadEscape(sandbox);
        vm.runInContext(fs.readFileSync(
            path.join(__dirname, '..', '..', 'src', 'curator', 'lease.js'), 'utf8'), sandbox);
        const L = sandbox.window.ILAP.Curator.Lease;
        const free = (change, key = 'ilap_curator_lock_1') => L.freedByOther({ [key]: change }, 'me');
        expect(free({ oldValue: { owner: 'them' } })).toBe(true);
        expect(free({ oldValue: { owner: 'me' } })).toBe(false);
        expect(free({ oldValue: { owner: 'them' }, newValue: { owner: 'them' } })).toBe(false);
        expect(free({ newValue: { owner: 'them' } })).toBe(false);
        expect(free({ oldValue: { owner: 'them' } }, 'ilap_curator_cursor_1')).toBe(false);
    });
});

test.describe('Curator storage — serialized queue writes (unit)', () => {

    test('20 concurrent updateJob patches all land (no lost update)', async () => {
        const { Store, data } = loadStoreWithChrome({
            ilap_curator_queue: [{ id: 'a', status: 'pending' }],
        });
        // Without the mutateQueue chain these overlapping get→set pairs would
        // read the same base record and clobber each other's fields.
        await Promise.all(Array.from({ length: 20 }, (_, i) =>
            Store.updateJob('a', { ['f' + i]: true })
        ));
        const job = data().ilap_curator_queue[0];
        for (let i = 0; i < 20; i++) expect(job['f' + i]).toBe(true);
    });

    test('concurrent updateJob + removeJob lose neither effect', async () => {
        const { Store, data } = loadStoreWithChrome({
            ilap_curator_queue: [
                { id: 'a', status: 'pending' },
                { id: 'b', status: 'pending' },
            ],
            ilap_curator_cursor_b: 5,
        });
        await Promise.all([
            Store.updateJob('a', { status: 'paused' }),
            Store.removeJob('b'),
        ]);
        const q = data().ilap_curator_queue;
        expect(q.map(j => j.id)).toEqual(['a']);
        expect(q[0].status).toBe('paused');
        // The removed job's progress cursor is cleaned up with it.
        expect(data().ilap_curator_cursor_b).toBeUndefined();
    });

    test('updateJob accepts a function patch and no-ops on a missing job', async () => {
        const { Store, data } = loadStoreWithChrome({
            ilap_curator_queue: [{ id: 'a', status: 'paused' }],
        });
        const updated = await Store.updateJob('a', (j) => ({
            status: j.status === 'paused' ? 'pending' : 'paused',
        }));
        expect(updated.status).toBe('pending');
        expect(data().ilap_curator_queue[0].status).toBe('pending');

        const missing = await Store.updateJob('nope', { status: 'paused' });
        expect(missing).toBeNull();
        expect(data().ilap_curator_queue).toHaveLength(1);
    });

    test('pause-button spam: 11 concurrent toggles land as exact click parity', async () => {
        const { Store, data } = loadStoreWithChrome({
            ilap_curator_queue: [{ id: 'a', status: 'pending' }],
        });
        // Models a user hammering Pause/Resume: every toggle is a function patch
        // evaluated inside the serialized RMW, so each click sees the state left
        // by the previous one. 11 toggles from 'pending' → odd parity → 'paused'.
        // (Unserialized, overlapping toggles read the same base status and
        // collapse — e.g. two clicks become one toggle.)
        await Promise.all(Array.from({ length: 11 }, () =>
            Store.updateJob('a', (j) => ({ status: j.status === 'paused' ? 'pending' : 'paused' }))
        ));
        expect(data().ilap_curator_queue[0].status).toBe('paused');
    });

    test('cursor keys: setCursor/getCursor roundtrip, null when unset', async () => {
        const { Store } = loadStoreWithChrome({ ilap_curator_queue: [{ id: 'j1' }] });
        expect(await Store.getCursor('j1')).toBeNull();
        expect(await Store.setCursor('j1', 7)).toBe(true);
        expect(await Store.getCursor('j1')).toBe(7);
    });

    test('setCursor refuses for a job not in the queue — a removed job cannot leak its key', async () => {
        const { Store, data } = loadStoreWithChrome({ ilap_curator_queue: [{ id: 'j1' }] });
        await Store.setCursor('j1', 3);
        // removeJob is the cursor key's ONLY cleanup path; a cursor write
        // landing after it (remove/resolve or remove/drain race) must not
        // recreate the key.
        await Store.removeJob('j1');
        expect(await Store.setCursor('j1', 4)).toBe(false);
        expect(data()['ilap_curator_cursor_j1']).toBeUndefined();
        expect(await Store.getCursor('j1')).toBeNull();
    });

    test('setCursor checks a passed queue snapshot instead of reading the queue again', async () => {
        const { Store, data } = loadStoreWithChrome({ ilap_curator_queue: [{ id: 'j1' }] });
        // Stored queue holds j1, the snapshot does not: the snapshot decides.
        expect(await Store.setCursor('j1', 5, [{ id: 'other' }])).toBe(false);
        expect(data()['ilap_curator_cursor_j1']).toBeUndefined();
        expect(await Store.setCursor('j1', 5, [{ id: 'j1' }])).toBe(true);
        expect(await Store.getCursor('j1')).toBe(5);
    });

    test('removeIfDrained drops a fully-drained job and cleans its progress keys', async () => {
        const { Store, data } = loadStoreWithChrome({
            ilap_curator_queue: [{ id: 'j1', appids: ['10', '11'], status: 'pending' }],
            ilap_curator_cursor_j1: 2,
            ilap_curator_skipped_j1: 1,
        });
        expect(await Store.removeIfDrained('j1', 2)).toBe(true);
        expect(data().ilap_curator_queue).toEqual([]);
        expect(data().ilap_curator_cursor_j1).toBeUndefined();
        expect(data().ilap_curator_skipped_j1).toBeUndefined();
    });

    test('setOwned writes the count only when it changed, never for a job no longer queued', async () => {
        const { Store, data } = loadStoreWithChrome({
            ilap_curator_queue: [{ id: 'j1', appids: ['10', '11'], status: 'pending' }],
        });
        // 0 on a job with no key stays without one: nothing to show, no write.
        expect(await Store.setOwned('j1', 0)).toBe(true);
        expect('ilap_curator_owned_j1' in data()).toBe(false);
        expect(await Store.setOwned('j1', 2)).toBe(true);
        expect(data().ilap_curator_owned_j1).toBe(2);
        expect(await Store.setOwned('j1', 1)).toBe(true);
        expect(data().ilap_curator_owned_j1).toBe(1);
        expect(await Store.setOwned('gone', 3)).toBe(false);
        expect('ilap_curator_owned_gone' in data()).toBe(false);
    });

    test('the owned count goes with its job, removed or drained', async () => {
        const { Store, data } = loadStoreWithChrome({
            ilap_curator_queue: [{ id: 'j1', appids: ['10'], status: 'pending' },
                { id: 'j2', appids: ['10'], status: 'pending' }],
            ilap_curator_owned_j1: 1,
            ilap_curator_owned_j2: 1,
        });
        await Store.removeJob('j1');
        expect(data().ilap_curator_owned_j1).toBeUndefined();
        expect(await Store.removeIfDrained('j2', 1)).toBe(true);
        expect(data().ilap_curator_owned_j2).toBeUndefined();
    });

    test('removeIfDrained writes `also` in the same set as the removal, and only when the job goes', async () => {
        // A list's done mark: a feeder reading between two writes would see the
        // list neither queued nor done and stage it again.
        const job = { id: 'jp', type: 'preset', presetKey: 'vr', presetRev: 'r2', appids: ['10'], status: 'pending' };
        const { Store, Marks, data, sets } = loadStoreWithChrome({ ilap_curator_queue: [job] });
        const also = () => Marks.presetDoneWrite(job);
        expect(await Store.removeIfDrained('jp', 0, job, also)).toBe(false);
        expect('ilap_preset_done_vr' in data()).toBe(false);
        expect(await Store.removeIfDrained('jp', 1, job, also)).toBe(true);
        expect(sets).toEqual([['ilap_curator_queue', 'ilap_preset_done_vr']]);
        expect(data().ilap_preset_done_vr).toBe('r2');
        expect(data().ilap_curator_queue).toEqual([]);
    });

    test('removeIfDrained keeps a job that grew past the drainer snapshot (MI append race)', async () => {
        const { Store, data } = loadStoreWithChrome({
            ilap_curator_queue: [{ id: 'job_mi', type: 'mi', appids: ['10', '11'], status: 'pending' }],
            ilap_curator_cursor_job_mi: 1,
        });
        // The drainer would complete on a snapshot where cursor(1) reached the end,
        // but the fresh queue already has an appended '11' → NOT drained: kept.
        expect(await Store.removeIfDrained('job_mi', 1)).toBe(false);
        expect(data().ilap_curator_queue).toHaveLength(1);
        expect(data().ilap_curator_queue[0].appids).toEqual(['10', '11']);
    });
});

test.describe('Curator storage — Manual-Ignore deferral job (unit)', () => {

    test('first swipe creates the MI job; later swipes append (append-or-create)', async () => {
        const { Store, data } = loadStoreWithChrome({});
        expect(await Store.enqueueMi({ appid: 10, name: 'A', reason: 0 })).toEqual({ kind: 'added', total: 1 });
        expect(await Store.enqueueMi({ appid: 11, name: 'B', reason: 2 })).toEqual({ kind: 'added', total: 2 });
        const q = data().ilap_curator_queue;
        expect(q).toHaveLength(1);
        const job = q[0];
        expect(job.type).toBe('mi');
        expect(job.curatorId).toBe(Store.MI_ID);
        expect(job.id).toBe(Store.MI_JOB_ID);
        expect(job.appids).toEqual(['10', '11']);         // string appids for the generic paths
        expect(job.total).toBe(2);
        expect(job.meta['10']).toEqual({ name: 'A', reason: 0 });
        expect(job.meta['11']).toEqual({ name: 'B', reason: 2 });   // per-appid name + reason
    });

    test('a re-swiped appid does not enqueue twice (no double-POST)', async () => {
        const { Store, data } = loadStoreWithChrome({});
        await Store.enqueueMi({ appid: 10, name: 'A', reason: 0 });
        expect(await Store.enqueueMi({ appid: 10, name: 'A', reason: 0 })).toEqual({ kind: 'added', total: 1 });
        expect(data().ilap_curator_queue[0].appids).toEqual(['10']);
    });

    test('a de-duped re-swipe still refreshes the meta (last gesture wins)', async () => {
        const { Store, data } = loadStoreWithChrome({});
        await Store.enqueueMi({ appid: 10, name: 'A', reason: 0 });
        // The per-tab session map blocks a re-swipe inside ONE tab; from a
        // second tab the same game can be swiped with the OTHER reason, and
        // that tab paints the badge its gesture chose. The queued entry must
        // follow, or the POST contradicts the badge the user is looking at.
        expect(await Store.enqueueMi({ appid: 10, name: 'A', reason: 2 }))
            .toEqual({ kind: 'added', total: 1 });
        const job = data().ilap_curator_queue[0];
        expect(job.appids).toEqual(['10']);                          // still one POST
        expect(job.meta['10']).toEqual({ name: 'A', reason: 2 });    // …with the newer reason
    });

    test('a re-swipe of an already-DRAINED appid enqueues again (undo → re-ignore)', async () => {
        const { Store, data } = loadStoreWithChrome({
            ilap_curator_queue: [{
                id: 'job_mi', type: 'mi', curatorId: 'mi', appids: ['10', '11'],
                meta: { 10: { name: 'A', reason: 0 }, 11: { name: 'B', reason: 0 } },
                total: 2, status: 'pending',
            }],
            ilap_curator_cursor_job_mi: 1,   // '10' drained, '11' still pending
        });
        // '10' was ignored, then rolled back by an undo job — which clears its
        // badge and its session-map entry, so the tab lets the user swipe it
        // again. Drained entries stay in `appids` until the job completes, so
        // matching the whole array would drop that swipe while still answering
        // 'added': a badge for an ignore that never fires.
        expect(await Store.enqueueMi({ appid: 10, name: 'A', reason: 0 }))
            .toEqual({ kind: 'added', total: 3 });
        expect(data().ilap_curator_queue[0].appids).toEqual(['10', '11', '10']);

        // …while a still-PENDING appid is deduped as before — appending there
        // would genuinely double-POST the same game.
        expect(await Store.enqueueMi({ appid: 11, name: 'B', reason: 0 }))
            .toEqual({ kind: 'added', total: 3 });
        expect(data().ilap_curator_queue[0].appids).toEqual(['10', '11', '10']);
    });

    test('MI_MAX is a hard cap: a swipe past it is a silent no-op (kind:full)', async () => {
        const MI_MAX = loadStore().MI_MAX;   // pure load for the constant
        const appids = Array.from({ length: MI_MAX }, (_, i) => String(i));
        const { Store, data } = loadStoreWithChrome({
            ilap_curator_queue: [{
                id: 'job_mi', type: 'mi', curatorId: 'mi',
                appids, meta: {}, total: appids.length, status: 'pending',
            }],
        });
        expect(await Store.enqueueMi({ appid: 99999, name: 'Z', reason: 0 })).toEqual({ kind: 'full' });
        expect(data().ilap_curator_queue[0].appids).toHaveLength(MI_MAX); // unchanged
    });

    test('MI_MAX counts the PENDING tail: drained entries do not fill the job', async () => {
        // Drained entries stay in `appids` until the job empties. A job that
        // never empties (its drain yielding to a foreground queue run, say)
        // must not read as full while most of it has already landed.
        const MI_MAX = loadStore().MI_MAX;
        const appids = Array.from({ length: MI_MAX }, (_, i) => String(i));
        const { Store, data } = loadStoreWithChrome({
            ilap_curator_queue: [{
                id: 'job_mi', type: 'mi', curatorId: 'mi',
                appids, meta: {}, total: appids.length, status: 'pending',
            }],
            ilap_curator_cursor_job_mi: 150,   // 50 still wait
        });
        expect(await Store.enqueueMi({ appid: 99999, name: 'Z', reason: 0 }))
            .toEqual({ kind: 'added', total: MI_MAX + 1 });
        expect(data().ilap_curator_queue[0].appids).toHaveLength(MI_MAX + 1);
    });

    test('a job that never empties stops growing at GESTURE_JOB_CEILING', async () => {
        const S = loadStore();
        const appids = Array.from({ length: S.GESTURE_JOB_CEILING }, (_, i) => String(i));
        const { Store, data } = loadStoreWithChrome({
            ilap_curator_queue: [{
                id: 'job_mi', type: 'mi', curatorId: 'mi',
                appids, meta: {}, total: appids.length, status: 'pending',
            }],
            ilap_curator_cursor_job_mi: S.GESTURE_JOB_CEILING - 1,   // one waits
        });
        expect(await Store.enqueueMi({ appid: 99999, name: 'Z', reason: 0 })).toEqual({ kind: 'full' });
        expect(data().ilap_curator_queue[0].appids).toHaveLength(S.GESTURE_JOB_CEILING);
    });

    test('at MI_MAX, a game ALREADY queued still dedupes instead of reading as full', async () => {
        // The cap may only refuse a gesture that would GROW the job. A swipe on a
        // game already in the undrained tail changes nothing, so answering it
        // with 'full' would raise the stuck-queue card over a no-op — reachable
        // from a second tab, which has no badge of its own to stop the gesture
        // earlier.
        const MI_MAX = loadStore().MI_MAX;
        const appids = Array.from({ length: MI_MAX }, (_, i) => String(i));
        const { Store, data } = loadStoreWithChrome({
            ilap_curator_queue: [{
                id: 'job_mi', type: 'mi', curatorId: 'mi',
                appids, meta: { '7': { name: 'A', reason: 0 } },
                total: appids.length, status: 'pending',
            }],
        });

        expect(await Store.enqueueMi({ appid: 7, name: 'A', reason: 2 }))
            .toEqual({ kind: 'added', total: MI_MAX });
        const job = data().ilap_curator_queue[0];
        expect(job.appids).toHaveLength(MI_MAX);          // not grown
        expect(job.meta['7']).toEqual({ name: 'A', reason: 2 });  // but re-aimed
    });

    test('MI is the one type allowed to exceed MAX_JOBS (exclusive 4th slot)', async () => {
        const { Store, data } = loadStoreWithChrome({
            ilap_curator_queue: [
                { id: 'a', curatorId: '1', appids: ['1'], status: 'pending' },
                { id: 'b', curatorId: '2', appids: ['2'], status: 'pending' },
                { id: 'c', curatorId: '3', appids: ['3'], status: 'pending' },
            ],
        });
        expect(await Store.enqueueMi({ appid: 10, name: 'A', reason: 0 })).toEqual({ kind: 'added', total: 1 });
        const q = data().ilap_curator_queue;
        expect(q).toHaveLength(4);                         // over the cap, deliberately
        expect(q.filter(j => j.type === 'mi')).toHaveLength(1);
    });

    test('signalUnignored writes the un-ignore pulse (one appid or a whole list)', async () => {
        const { Store, data } = loadStoreWithChrome({});
        await Store.signalUnignored(292030);
        const pulse = data()[Store.UNIGNORE_PULSE_KEY];
        expect(pulse.appids).toEqual(['292030']);
        expect(typeof pulse.ts).toBe('number');
        // Default reason: the undo drain rolled it back on purpose. The MI
        // listener stays silent for this one — the user asked for it.
        expect(pulse.reason).toBe('undo');

        // A dropped MI ignore keeps the reason that makes the tab explain
        // itself instead of silently un-badging the game.
        await Store.signalUnignored(480, 'failed');
        expect(data()[Store.UNIGNORE_PULSE_KEY]).toMatchObject({ appids: ['480'], reason: 'failed' });

        // A removed MI job drops its whole undrained tail — one write rather
        // than N onChanged fan-outs across every open tab.
        await Store.signalUnignored([10, '11'], 'failed');
        expect(data()[Store.UNIGNORE_PULSE_KEY])
            .toMatchObject({ appids: ['10', '11'], reason: 'failed' });
    });

    test('signalUndoFailed reports a rollback that will never land', async () => {
        const { Store, data } = loadStoreWithChrome({});
        await Store.signalUndoFailed();
        // No appid: nothing on the page is wrong (the game IS still ignored),
        // so there is nothing to correct — just something to say. The default
        // reason is the one that says it.
        expect(data()[Store.UNDO_FAILED_KEY]).toMatchObject({ reason: 'failed' });
        expect(typeof data()[Store.UNDO_FAILED_KEY].ts).toBe('number');
    });

    test('removing an MI job un-badges its UNDRAINED tail only', async () => {
        const { Store, data } = loadStoreWithChrome({
            ilap_curator_queue: [{
                id: 'job_mi', type: 'mi', curatorId: 'mi', appids: ['10', '11', '12'],
                meta: {}, total: 3, status: 'pending',
            }],
            ilap_curator_cursor_job_mi: 1,      // '10' was really ignored
            ilap_curator_skipped_job_mi: 1,
        });
        await Store.removeJob('job_mi');
        expect(data().ilap_curator_queue).toEqual([]);
        expect(data().ilap_curator_cursor_job_mi).toBeUndefined();
        expect(data().ilap_curator_skipped_job_mi).toBeUndefined();
        // '10' landed, so its badge is honest and stays. '11'/'12' were badged
        // optimistically for POSTs that will now never fire — the queue-stuck
        // card tells the user to remove the job, so this is the routine path.
        // Reason 'removed', not 'failed': the user did this, so the tab drops
        // the badges silently instead of blaming Steam for refusing an ignore
        // it was never asked to perform.
        expect(data()[Store.UNIGNORE_PULSE_KEY])
            .toMatchObject({ appids: ['11', '12'], reason: 'removed' });
    });

    test('removing an un-ignore job with rollbacks left reports them; a drained one reports nothing', async () => {
        const job = {
            id: 'job_mi_undo', type: 'miundo', curatorId: 'miundo', appids: ['10', '11'],
            meta: {}, total: 2, status: 'pending',
        };
        const left = loadStoreWithChrome({ ilap_curator_queue: [job], ilap_curator_cursor_job_mi_undo: 1 });
        await left.Store.removeJob('job_mi_undo');
        // '11' will never be rolled back: its pending mark has to come off, silently.
        expect(left.data()[left.Store.UNDO_FAILED_KEY]).toMatchObject({ reason: 'removed' });
        expect(left.data()[left.Store.UNIGNORE_PULSE_KEY]).toBeUndefined();   // nothing to un-badge

        const drained = loadStoreWithChrome({ ilap_curator_queue: [job], ilap_curator_cursor_job_mi_undo: 2 });
        await drained.Store.removeJob('job_mi_undo');
        expect(drained.data()[drained.Store.UNDO_FAILED_KEY]).toBeUndefined();
        expect(drained.data().ilap_curator_cursor_job_mi_undo).toBeUndefined();
    });

    test('removing a curator job pulses nothing (no optimistic badges to correct)', async () => {
        const { Store, data } = loadStoreWithChrome({
            ilap_curator_queue: [
                { id: 'j1', curatorId: 'c1', appids: ['10', '11'], status: 'pending' }],
        });
        await Store.removeJob('j1');
        expect(data().ilap_curator_queue).toEqual([]);
        expect(data()[Store.UNIGNORE_PULSE_KEY]).toBeUndefined();
    });

    test('a swipe appended concurrently with completion is never lost (enqueueMi vs removeIfDrained)', async () => {
        const { Store, data } = loadStoreWithChrome({
            ilap_curator_queue: [{
                id: 'job_mi', type: 'mi', curatorId: 'mi', appids: ['10'],
                meta: { 10: { name: 'A', reason: 0 } }, total: 1, status: 'pending',
            }],
            ilap_curator_cursor_job_mi: 1,   // '10' drained → the drainer would complete
        });
        // Both funnel through the same serialized queueChain, so whichever wins the
        // swipe survives: enqueueMi-first → removeIfDrained sees the grown job and
        // keeps it; removeIfDrained-first → the job is dropped and enqueueMi recreates it.
        await Promise.all([
            Store.removeIfDrained('job_mi', 1),
            Store.enqueueMi({ appid: 11, name: 'B', reason: 0 }),
        ]);
        const mi = (data().ilap_curator_queue || []).find(j => j.type === 'mi');
        expect(mi).toBeTruthy();            // an MI job still exists
        expect(mi.appids).toContain('11');  // the swipe was never wiped
    });

    test('enqueueMiUndo creates its OWN job — direction is a property of the job', () => {
        // Not a flag on an MI entry: the drainer reads isUndo from job.type and it
        // governs the whole pass (strict userdata, inverse dedupe, probeLogin on an
        // empty set). A mixed job would force MI onto the strict path permanently.
        return (async () => {
            const { Store, data } = loadStoreWithChrome({});
            const out = await Store.enqueueMiUndo({ appid: 480 });
            expect(out).toMatchObject({ kind: 'added', total: 1 });
            const q = data().ilap_curator_queue;
            expect(q).toHaveLength(1);
            expect(q[0]).toMatchObject({
                id: Store.MIUNDO_JOB_ID, type: 'miundo',
                curatorId: Store.MIUNDO_ID, appids: ['480'], status: 'pending',
            });
            // Its own lease id, so it hands off independently of the MI job.
            expect(q[0].curatorId).not.toBe(Store.MI_ID);
        })();
    });

    test('MIUNDO_MAX caps the un-ignore job on its OWN budget', async () => {
        // Its own cap, counted over its own job: a full ignore queue must not
        // refuse the rollbacks that are the way OUT of one, and vice versa.
        const S = loadStore();
        const appids = Array.from({ length: S.MIUNDO_MAX }, (_, i) => String(i));
        const { Store, data } = loadStoreWithChrome({
            ilap_curator_queue: [{
                id: S.MIUNDO_JOB_ID, type: 'miundo', curatorId: S.MIUNDO_ID,
                appids, meta: {}, total: appids.length, status: 'pending',
            }],
        });
        expect(await Store.enqueueMiUndo({ appid: 99999 })).toEqual({ kind: 'full' });
        expect(data().ilap_curator_queue[0].appids).toHaveLength(S.MIUNDO_MAX);

        // …and a swipe still goes through: the ignore job is empty, and the two
        // caps are independent (this is what makes the two "queue is stuck"
        // cards different cards — each names its own job).
        expect(await Store.enqueueMi({ appid: 12345, name: 'A', reason: 0 }))
            .toEqual({ kind: 'added', total: 1 });
    });

    test('a full IGNORE job does not block the rollbacks that empty it', async () => {
        const S = loadStore();
        const appids = Array.from({ length: S.MI_MAX }, (_, i) => String(i));
        const { Store } = loadStoreWithChrome({
            ilap_curator_queue: [{
                id: S.MI_JOB_ID, type: 'mi', curatorId: S.MI_ID,
                appids, meta: {}, total: appids.length, status: 'pending',
            }],
        });
        expect(await Store.enqueueMi({ appid: 99999, name: 'Z', reason: 0 })).toEqual({ kind: 'full' });
        expect(await Store.enqueueMiUndo({ appid: '0' })).toMatchObject({ kind: 'added' });
    });

    test('an ignore job and an un-ignore job coexist without touching each other', async () => {
        const { Store, data } = loadStoreWithChrome({});
        await Store.enqueueMi({ appid: 10, name: 'A', reason: 2 });
        await Store.enqueueMiUndo({ appid: 20 });
        const q = data().ilap_curator_queue;
        expect(q.map(j => j.type).sort()).toEqual(['mi', 'miundo']);
        expect(q.find(j => j.type === 'mi').appids).toEqual(['10']);
        expect(q.find(j => j.type === 'miundo').appids).toEqual(['20']);
    });

    test('each un-ignore entry keeps its OWN gesture time, not one job-level snapshot', async () => {
        // The job auto-fills for as long as it lives, so a single job-level
        // snapshotTs would be the moment the FIRST gesture created it — a game
        // ignored after that and un-ignored by a later gesture would read as
        // "re-ignored after the snapshot" and be skipped by the drainer.
        const { Store, data } = loadStoreWithChrome({});
        await Store.enqueueMiUndo({ appid: 10 });
        const first = data().ilap_curator_queue[0].meta['10'].ts;
        await new Promise(r => setTimeout(r, 5));
        await Store.enqueueMiUndo({ appid: 11 });
        const second = data().ilap_curator_queue[0].meta['11'].ts;
        expect(typeof first).toBe('number');
        expect(second).toBeGreaterThanOrEqual(first);
    });

    test('a re-gesture on a still-pending appid does not double-queue it', async () => {
        const { Store, data } = loadStoreWithChrome({});
        await Store.enqueueMiUndo({ appid: 10 });
        const out = await Store.enqueueMiUndo({ appid: 10 });
        expect(out.kind).toBe('added');   // accepted, but…
        expect(data().ilap_curator_queue[0].appids).toEqual(['10']);  // …not appended twice
    });

    test('waitingSwipes: the gestures still waiting in the MI job, not those drained, taken back or shot', async () => {
        const { Store } = loadStoreWithChrome({
            ilap_curator_queue: [{
                id: 'job_mi', type: 'mi', curatorId: 'mi',
                appids: ['10', '11', '12', '13', '14'],
                meta: {
                    10: { reason: 2 }, 11: { reason: 2 }, 12: { reason: 0, cancelled: true },
                    13: { reason: 0, auto: true }, 14: { reason: 0, bundle: 'bundle_1' },
                },
                total: 5, status: 'pending',
            }],
            ilap_curator_cursor_job_mi: 1,
        });
        expect(await Store.waitingSwipes()).toEqual(['11', '14']);
        expect(await loadStoreWithChrome({}).Store.waitingSwipes()).toEqual([]);
    });

    test('cancelMiEntry marks a still-pending swipe instead of splicing it out', async () => {
        // Splicing would slide entry '12' into index 1, which the cursor has
        // already passed — the drainer would skip a game it never sent.
        const { Store, data } = loadStoreWithChrome({
            ilap_curator_queue: [{
                id: 'job_mi', type: 'mi', curatorId: 'mi',
                appids: ['10', '11', '12'], meta: { 11: { name: 'B', reason: 2 } },
                total: 3, status: 'pending',
            }],
            ilap_curator_cursor_job_mi: 1,
        });
        expect(await Store.cancelMiEntry(11)).toBe(true);
        const mi = data().ilap_curator_queue[0];
        expect(mi.appids).toEqual(['10', '11', '12']);   // indices untouched
        expect(mi.meta['11']).toMatchObject({ name: 'B', reason: 2, cancelled: true });
    });

    test('cancelMiEntry refuses an entry the drain has already passed', async () => {
        // The ignore was sent — there is nothing to cancel, and reporting true
        // would un-badge a game that IS ignored. The caller must fall back to a
        // real rollback instead.
        const { Store } = loadStoreWithChrome({
            ilap_curator_queue: [{
                id: 'job_mi', type: 'mi', curatorId: 'mi',
                appids: ['10', '11'], meta: {}, total: 2, status: 'pending',
            }],
            ilap_curator_cursor_job_mi: 2,
        });
        expect(await Store.cancelMiEntry(10)).toBe(false);
        expect(await Store.cancelMiEntry(11)).toBe(false);
    });

    test('cancelMiEntry on an appid that was never swiped (or no MI job) is false', async () => {
        const { Store } = loadStoreWithChrome({});
        expect(await Store.cancelMiEntry(10)).toBe(false);
        await Store.enqueueMi({ appid: 10, name: 'A', reason: 0 });
        expect(await Store.cancelMiEntry(99)).toBe(false);
    });

    test('re-swiping a cancelled game revives the entry (meta is rewritten whole)', async () => {
        // The de-dup keeps the appid where it is, so the revival has to come from
        // the meta rewrite — otherwise the swipe would be silently cancelled.
        const { Store, data } = loadStoreWithChrome({});
        await Store.enqueueMi({ appid: 10, name: 'A', reason: 0 });
        expect(await Store.cancelMiEntry(10)).toBe(true);
        const out = await Store.enqueueMi({ appid: 10, name: 'A', reason: 2 });
        expect(out.kind).toBe('added');
        const mi = data().ilap_curator_queue[0];
        expect(mi.appids).toEqual(['10']);
        expect(mi.meta['10'].cancelled).toBeUndefined();
        expect(mi.meta['10'].reason).toBe(2);
    });

    test('cancelMiEntry reports true only for a swipe the entry holds', async () => {
        // A pending entry another tab queued AFTER this tab's swipe (here at
        // 222, this tab's swipe at 111, long drained) does not hold that swipe:
        // false, so the caller queues a real rollback.
        const { Store, data } = loadStoreWithChrome({});
        await Store.enqueueMi({ appid: 10, name: 'A', reason: 2, ts: 222 });
        expect(data().ilap_curator_queue[0].meta['10'].ts).toBe(222);
        expect(await Store.cancelMiEntry(10, 111)).toBe(false);
        expect(await Store.cancelMiEntry(10, undefined)).toBe(false);
        expect(await Store.cancelMiEntry(10, 222)).toBe(true);
    });

    test('a foreign entry is still marked: it predates the rollback that refused it', async () => {
        // Left pending, the other tab's older swipe would land after this tab's
        // rollback and re-ignore the game.
        const { Store, data } = loadStoreWithChrome({});
        await Store.enqueueMi({ appid: 10, name: 'A', reason: 2, ts: 222 });
        expect(await Store.cancelMiEntry(10, 111)).toBe(false);
        expect(data().ilap_curator_queue[0].meta['10']).toMatchObject({ ts: 222, cancelled: true });
    });

    test('a swipe deduped into a pending entry keeps its first ts: either tab may cancel', async () => {
        const { Store, data } = loadStoreWithChrome({});
        await Store.enqueueMi({ appid: 10, name: 'A', reason: 0, ts: 100 });
        await Store.enqueueMi({ appid: 10, name: 'A', reason: 2, ts: 300 });   // the other tab
        const meta = data().ilap_curator_queue[0].meta['10'];
        expect(meta).toMatchObject({ reason: 2, ts: 100 });
        expect(await Store.cancelMiEntry(10, 300)).toBe(true);
        // Revived after the cancel: the swipes it held were taken back, so it
        // is the reviving swipe's entry now.
        await Store.enqueueMi({ appid: 10, name: 'A', reason: 2, ts: 400 });
        expect(data().ilap_curator_queue[0].meta['10'].ts).toBe(400);
        expect(await Store.cancelMiEntry(10, 300)).toBe(false);
        expect(await Store.cancelMiEntry(10, 400)).toBe(true);
    });

    test('cancelMiEntry never touches the un-ignore job', async () => {
        const { Store, data } = loadStoreWithChrome({});
        await Store.enqueueMiUndo({ appid: 10 });
        expect(await Store.cancelMiEntry(10)).toBe(false);
        expect(data().ilap_curator_queue[0].meta['10'].cancelled).toBeUndefined();
    });

    test('removing an un-ignore job with work left reports the stranded rollbacks', async () => {
        const { Store, data } = loadStoreWithChrome({
            ilap_curator_queue: [{
                id: 'job_mi_undo', type: 'miundo', curatorId: 'miundo',
                appids: ['10', '11'], meta: {}, total: 2, status: 'pending',
            }],
            ilap_curator_cursor_job_mi_undo: 1,
        });
        await Store.removeJob('job_mi_undo');
        // Nothing is un-badged — the games stay ignored, which is what their
        // badges say — but the rollback the user gestured for is gone, and this
        // pulse is what drops the pending mark from those badges.
        expect(data()[Store.UNIGNORE_PULSE_KEY]).toBeUndefined();
        // Reason 'removed', so the marks come off SILENTLY: the user dropped the
        // job themselves, and "Steam refused some rollbacks" would blame Steam
        // for what they just did. Same distinction the MI tail's pulse makes.
        expect(data()[Store.UNDO_FAILED_KEY]).toMatchObject({ reason: 'removed' });
    });

    test('removing a FULLY DRAINED un-ignore job reports nothing', async () => {
        const { Store, data } = loadStoreWithChrome({
            ilap_curator_queue: [{
                id: 'job_mi_undo', type: 'miundo', curatorId: 'miundo',
                appids: ['10'], meta: {}, total: 1, status: 'pending',
            }],
            ilap_curator_cursor_job_mi_undo: 1,   // every rollback landed
        });
        await Store.removeJob('job_mi_undo');
        expect(data()[Store.UNDO_FAILED_KEY]).toBeUndefined();
    });
});

test.describe('Built-in list jobs (unit)', () => {
    test('a list is staged drainable at once, as strings, counted against MAX_JOBS', async () => {
        const { Store, data } = loadStoreWithChrome({});
        const out = await Store.stagePreset('ai_2025', [10, 11], 'abcd1234');
        expect(out.kind).toBe('added');
        const [job] = data().ilap_curator_queue;
        expect(job).toMatchObject({
            id: out.jobId, type: 'preset', curatorId: 'preset_ai_2025', presetKey: 'ai_2025',
            presetRev: 'abcd1234', total: 2, status: 'pending',
        });
        // The list is under its own key, out of the queue the drainer reads on every step.
        expect(job.appids).toBeUndefined();
        expect(data()[Store.LIST_PREFIX + out.jobId]).toEqual(['10', '11']);
        expect(await Store.getList(job)).toEqual(['10', '11']);
        expect(Store.jobTraits(job)).toEqual({ undo: false, gesture: false });
        expect(Store.cappedCount(data().ilap_curator_queue)).toBe(1);
        expect(job.byMax).toBeUndefined();
    });

    test('a list the Max AI level queued is marked so', async () => {
        const { Store, data } = loadStoreWithChrome({});
        await Store.stagePreset('ai_2025', [10], 'r1', { byMax: true });
        expect(data().ilap_curator_queue[0].byMax).toBe(true);
    });

    test('the same list twice is refused while it is queued', async () => {
        const { Store, data } = loadStoreWithChrome({});
        await Store.stagePreset('denuvo', [10], 'r1');
        expect(await Store.stagePreset('denuvo', [10], 'r1')).toEqual({ kind: 'queued' });
        expect(data().ilap_curator_queue).toHaveLength(1);
        expect(Object.keys(data()).filter(k => k.startsWith(Store.LIST_PREFIX))).toHaveLength(1);
    });

    test('a list waits for a free slot like a curator', async () => {
        const { Store, data } = loadStoreWithChrome({
            ilap_curator_queue: [
                { id: 'a', type: 'curator', curatorId: '1', appids: ['1'] },
                { id: 'b', type: 'curator', curatorId: '2', appids: ['2'] },
                { id: 'c', type: 'preset', curatorId: 'preset_ai_2026', appids: ['3'] },
            ],
        });
        expect(await Store.stagePreset('ai_2025', [10], 'r1')).toEqual({ kind: 'full' });
        expect(data().ilap_curator_queue).toHaveLength(3);
        // A refused list leaves nothing behind.
        expect(Object.keys(data()).filter(k => k.startsWith(Store.LIST_PREFIX))).toEqual([]);
    });

    test('a stored list goes with its job, removed or drained', async () => {
        const { Store, data } = loadStoreWithChrome({});
        const a = await Store.stagePreset('denuvo', [10, 11], 'r1');
        const b = await Store.stagePreset('vr', [20], 'r1');
        await Store.removeJob(a.jobId);
        expect(data()[Store.LIST_PREFIX + a.jobId]).toBeUndefined();
        // Drained only once the cursor reaches `total`, the stored list's length.
        expect(await Store.removeIfDrained(b.jobId, 0)).toBe(false);
        expect(data()[Store.LIST_PREFIX + b.jobId]).toEqual(['20']);
        expect(await Store.removeIfDrained(b.jobId, 1)).toBe(true);
        expect(data()[Store.LIST_PREFIX + b.jobId]).toBeUndefined();
        expect(data().ilap_curator_queue).toEqual([]);
    });

    test('a list for a job gone from the queue is not written', async () => {
        const { Store, data } = loadStoreWithChrome({ ilap_curator_queue: [{ id: 'x', status: 'enumerating', total: 0 }] });
        await Store.updateJob('gone', { total: 1, status: 'pending' }, ['10']);
        expect(data()[Store.LIST_PREFIX + 'gone']).toBeUndefined();
        await Store.updateJob('x', { total: 1, status: 'pending' }, ['10']);
        expect(data()[Store.LIST_PREFIX + 'x']).toEqual(['10']);
    });

    test('games to take off go first, marked, and the job counts them', async () => {
        const { Store, data } = loadStoreWithChrome({});
        const out = await Store.stagePreset('vr', [10], 'r2', { removals: ['7', Store.followerItem(8, 7)] });
        const [job] = data().ilap_curator_queue;
        expect(job).toMatchObject({ total: 3, removals: 2 });
        expect(typeof job.snapshotTs).toBe('number');
        const list = data()[Store.LIST_PREFIX + out.jobId];
        expect(list).toEqual(['-7', '-8>7', '10']);
        expect(list.map(Store.itemOf)).toEqual([
            { appid: '7', dlcOf: null, removal: true },
            { appid: '8', dlcOf: '7', removal: true },
            { appid: '10', dlcOf: null, removal: false },
        ]);
        // Removals alone are a job of their own.
        expect((await Store.stagePreset('iap', [], 'r1', { removals: ['5'] })).kind).toBe('added');
    });

    test('idle: refused while any job but a running gesture one waits', async () => {
        const { Store, data } = loadStoreWithChrome({ ilap_curator_queue: [{ id: 'job_mi', type: 'mi', curatorId: 'mi', appids: ['1'] }] });
        expect((await Store.stagePreset('vr', [10], 'r1', { idle: true })).kind).toBe('added');
        expect(await Store.stagePreset('iap', [20], 'r1', { idle: true })).toEqual({ kind: 'busy' });
        expect(data().ilap_curator_queue).toHaveLength(2);
        // A run without idle waits its turn.
        expect((await Store.stagePreset('iap', [20], 'r1')).kind).toBe('added');
        // A paused gesture job is the user saying wait.
        const paused = loadStoreWithChrome({ ilap_curator_queue: [{ id: 'job_mi', type: 'mi', curatorId: 'mi', appids: ['1'], status: 'paused' }] });
        expect(await paused.Store.stagePreset('vr', [10], 'r1', { idle: true })).toEqual({ kind: 'busy' });
    });

    test('an empty list stages nothing', async () => {
        const { Store, data } = loadStoreWithChrome({});
        expect(await Store.stagePreset('ai_2019', [], 'r1')).toEqual({ kind: 'empty' });
        expect(data().ilap_curator_queue).toBeUndefined();
    });

    test('markPresetDone writes the list\'s rev under its key', async () => {
        const { Marks, data } = loadStoreWithChrome({});
        await Marks.markPresetDone({ presetKey: 'ai_2025', presetRev: 'abcd1234' });
        expect(data()[Marks.PRESET_DONE_PREFIX + 'ai_2025']).toBe('abcd1234');
    });

    test('unmarkPresets clears the done mark of each built-in list named, nothing else', async () => {
        const { Marks, data } = loadStoreWithChrome({
            ilap_preset_done_ai_2023: 'r1',
            ilap_preset_done_denuvo: 'd1',
        });
        await Marks.unmarkPresets(['preset_ai_2023', '1234', 'bundle_7']);
        expect(data().ilap_preset_done_ai_2023).toBeUndefined();
        expect(data().ilap_preset_done_denuvo).toBe('d1');
        expect([...(await Marks.presetMarks({ ai_2023: 'r1', denuvo: 'd1' })).blocked]).toEqual(['denuvo']);
    });

    test('a list rolled back is parked for MAX until the level goes under it', async () => {
        const { Marks, data } = loadStoreWithChrome({ ilap_preset_done_ai_2023: 'r1' });
        await Marks.unmarkPresets(['preset_ai_2023', '1234']);
        await Marks.unmarkPresets(['preset_ai_2023', 'preset_ai_2024']);
        expect([...(await Marks.parkedLists())]).toEqual(['ai_2023', 'ai_2024']);
        expect(data().ilap_preset_done_ai_2023).toBeUndefined();
        await Marks.unmarkPresets(['1234']);
        await Marks.clearParked();
        expect('ilap_ai_max_parked' in data()).toBe(false);
    });

    test('auto-update: setAuto stores only an on, and an undo of the list turns it off', async () => {
        const { Marks, data } = loadStoreWithChrome({});
        await Marks.setAuto('vr', true);
        await Marks.setAuto('iap', true);
        expect(data().ilap_preset_auto_vr).toBe(true);
        expect([...(await Marks.autoLists(['vr', 'iap', 'denuvo']))]).toEqual(['vr', 'iap']);
        await Marks.setAuto('iap', false);
        expect('ilap_preset_auto_iap' in data()).toBe(false);
        await Marks.unmarkPresets(['preset_vr']);
        expect((await Marks.autoLists(['vr'])).size).toBe(0);
    });

    test('presetMarks: a queued list and one done at the shipped rev are blocked, not one done at an older rev', async () => {
        const { Marks } = loadStoreWithChrome({
            ilap_curator_queue: [{ id: 'a', type: 'preset', curatorId: 'preset_denuvo', appids: ['1'] }],
            ilap_preset_done_ai_2025: 'r1',
            ilap_preset_done_ai_2024: 'old',
        });
        const { blocked } = await Marks.presetMarks({ denuvo: 'd1', ai_2025: 'r1', ai_2024: 'r2', ai_2023: 'r3' });
        expect([...blocked].sort()).toEqual(['ai_2025', 'denuvo']);
    });

    test('presetMarks: a list is done at any rev of its array', async () => {
        const { Marks } = loadStoreWithChrome({
            ilap_preset_done_ai_2025: 'r1',
            ilap_preset_done_ai_2024: 'r2+t',
            ilap_preset_done_ai_2023: 'r3+t',
        });
        const { blocked } = await Marks.presetMarks({ ai_2025: ['r1', 'r1+t'], ai_2024: ['r2', 'r2+t'], ai_2023: ['r3'] });
        expect([...blocked].sort()).toEqual(['ai_2024', 'ai_2025']);
    });

    // The blue dot: run to its end at an older version of the list than the shipped one.
    test('presetMarks: updated = done at an older base rev, keep tags cut off, not queued', async () => {
        const { Marks } = loadStoreWithChrome({
            ilap_curator_queue: [{ id: 'a', type: 'preset', curatorId: 'preset_vr', appids: ['1'] }],
            ilap_preset_done_denuvo: 'old1',            // older: updated
            ilap_preset_done_ai_2025: 'old2+t+l',       // older with tags: updated
            ilap_preset_done_ai_2024: 'r2+t',           // a box cleared since: offered, no dot
            ilap_preset_done_vr: 'old3',                // older, but queued again
            ilap_preset_done_bad: 'old5',               // older: updated
            ilap_preset_done_ai_1999: 'old6',           // a list this build no longer ships
        });
        const { blocked, updated } = await Marks.presetMarks({
            denuvo: 'd1', ai_2025: ['r1'], ai_2024: ['r2'], ai_2023: ['r3'], vr: 'v1', bad: 'b1',
        });
        expect([...updated].sort()).toEqual(['ai_2025', 'bad', 'denuvo']);
        expect([...blocked]).toEqual(['vr']);
    });

    test('presetMarks: the seen sets of the scopes asked for, empty when unset or malformed', async () => {
        const { Marks } = loadStoreWithChrome({
            ilap_lists_seen_tab: ['denuvo@d1', 'ai_2025@r1'],
            ilap_lists_seen_drm: 'denuvo@d1',
            ilap_lists_seen_bad: ['bad@b1'],
        });
        const { seen } = await Marks.presetMarks({ denuvo: 'd1' }, ['tab', 'drm', 'ai']);
        expect(Object.keys(seen).sort()).toEqual(['ai', 'drm', 'tab']);
        expect([...seen.tab]).toEqual(['denuvo@d1', 'ai_2025@r1']);
        expect(seen.drm.size).toBe(0);
        expect(seen.ai.size).toBe(0);
    });

    test('presetMarksOf: no done mark, or one that is no string, brings no dot', () => {
        const { Marks } = loadStoreWithChrome({});
        const res = { ilap_preset_done_iap: 5, ilap_preset_done_denuvo: '' };
        // An empty rev from an old build is an older version too.
        expect([...Marks.presetMarksOf(res, { denuvo: 'd1', vr: 'v1', iap: 'i1' }).updated]).toEqual(['denuvo']);
    });

    test('seenMark cuts the keep tags off, markListsSeen stores a scope\'s marks in place of its old ones', async () => {
        const { Marks, data } = loadStoreWithChrome({ ilap_lists_seen_ai: ['ai_2024@r0'] });
        expect(Marks.seenMark('ai_2025', 'r1+t')).toBe('ai_2025@r1');
        await Marks.markListsSeen('ai', [Marks.seenMark('ai_2025', 'r1+t')]);
        await Marks.markListsSeen('tab', ['denuvo@d1']);
        expect(data()).toEqual({ ilap_lists_seen_ai: ['ai_2025@r1'], ilap_lists_seen_tab: ['denuvo@d1'] });
    });

    test('removing a list job, drained or by the user, marks nothing by itself', async () => {
        const { Store, Marks, data } = loadStoreWithChrome({});
        const first = await Store.stagePreset('ai_2025', [10, 11], 'abcd1234');
        expect(await Store.removeIfDrained(first.jobId, 2)).toBe(true);
        const second = await Store.stagePreset('denuvo', [10], 'r1');
        await Store.removeJob(second.jobId);
        expect(Object.keys(data()).filter(k => k.startsWith(Marks.PRESET_DONE_PREFIX))).toEqual([]);
    });
});

// A bundle staged by a gesture (Store.stageBundle): its own job while a job slot
// is free, the MI job as the overflow, all of it or none.
test.describe('Curator storage — bundles (unit)', () => {
    const apps = (...ids) => ids.map(id => ({ appid: id, name: 'G' + id }));

    test('a bundle becomes its own job with the gesture reason per app; the same bundle twice is queued', async () => {
        const { Store, data } = loadStoreWithChrome({});
        const out = await Store.stageBundle({ kind: 'bundle', id: '232', name: 'Valve Pack', apps: apps('10', '20', '10'), reason: 2 });
        expect(out.kind).toBe('added');
        const [job] = data()[Store.QUEUE_KEY];
        expect(job).toMatchObject({ type: 'bundle', curatorId: 'bundle_232', curatorName: 'Valve Pack',
            appids: ['10', '20'], total: 2, status: 'pending' });
        expect(job.meta).toEqual({ 10: { reason: 2, name: 'G10' }, 20: { reason: 2, name: 'G20' } });
        expect((await Store.stageBundle({ kind: 'bundle', id: '232', name: 'Valve Pack', apps: apps('10') })).kind).toBe('queued');
        expect((await Store.stageBundle({ kind: 'sub', id: '1', name: '', apps: [] })).kind).toBe('empty');
    });

    test('with every job slot taken the apps go into the MI job, marked as a bundle\'s', async () => {
        const full = [1, 2, 3].map(i => ({ id: 'j' + i, curatorId: 'c' + i, status: 'pending', appids: ['1'] }));
        const { Store, data } = loadStoreWithChrome({ ilap_curator_queue: full });
        const out = await Store.stageBundle({ kind: 'sub', id: '5', name: 'S', apps: apps('30', '40'), reason: 0 });
        expect(out.kind).toBe('merged');
        const mi = data()[Store.QUEUE_KEY].find(j => j.type === 'mi');
        expect(mi.appids).toEqual(['30', '40']);
        expect(mi.meta['30']).toMatchObject({ name: 'G30', reason: 0, bundle: 'sub_5' });
    });

    test('a bundle merged into the MI job leaves a swipe already waiting there as it was', async () => {
        const full = [1, 2, 3].map(i => ({ id: 'j' + i, curatorId: 'c' + i, status: 'pending', appids: ['1'] }));
        const { Store, data } = loadStoreWithChrome({ ilap_curator_queue: full });
        await Store.enqueueMi({ appid: '30', name: 'Swiped', reason: 2, ts: 111 });
        const out = await Store.stageBundle({ kind: 'sub', id: '5', name: 'S', apps: apps('30', '40'), reason: 0 });
        expect(out.kind).toBe('merged');
        const mi = data()[Store.QUEUE_KEY].find(j => j.type === 'mi');
        expect(mi.appids).toEqual(['30', '40']);
        expect(mi.meta['30']).toEqual({ name: 'Swiped', reason: 2, ts: 111 });
        expect(mi.meta['40']).toMatchObject({ reason: 0, bundle: 'sub_5' });
    });

    test('games shot while browsing join the MI job marked auto, and a swipe waiting there keeps its entry', async () => {
        const { Store, data } = loadStoreWithChrome({});
        await Store.enqueueMi({ appid: '30', name: 'Swiped', reason: 2, ts: 111 });
        const out = await Store.enqueueMiMany([
            { appid: '30', name: 'A', reason: 0, ts: 222, auto: true },
            { appid: '40', name: 'B', reason: 0, ts: 222, auto: true },
        ]);
        expect(out.kind).toBe('added');
        const mi = data()[Store.QUEUE_KEY].find(j => j.type === 'mi');
        expect(mi.appids).toEqual(['30', '40']);
        expect(mi.meta['30']).toEqual({ name: 'Swiped', reason: 2, ts: 111 });
        expect(mi.meta['40']).toEqual({ name: 'B', reason: 0, ts: 222, auto: true });
        // A swipe on a game shot before it takes the entry over: the user's own gesture.
        await Store.enqueueMi({ appid: '40', name: 'B', reason: 2, ts: 333 });
        expect(data()[Store.QUEUE_KEY].find(j => j.type === 'mi').meta['40']).toEqual({ name: 'B', reason: 2, ts: 222 });
    });

    test('games shot while browsing fit only into their share of the MI job, and a swipe still fits', async () => {
        const S = loadStore();
        const half = S.MI_MAX / S.AUTO_SHARE;
        const waiting = Array.from({ length: half - 1 }, (_, i) => String(1000 + i));
        const mi = { id: 'job_mi', type: 'mi', curatorId: 'mi', status: 'pending', appids: waiting, meta: {}, total: waiting.length };
        const { Store, data } = loadStoreWithChrome({ ilap_curator_queue: [mi] });
        const auto = (...ids) => ids.map(a => ({ appid: a, name: 'G', reason: 0, ts: 1, auto: true }));
        expect((await Store.enqueueMiMany(auto('30', '40'))).kind).toBe('full');
        expect((await Store.enqueueMiMany(auto('30'))).kind).toBe('added');
        expect((await Store.enqueueMiMany(auto('40'))).kind).toBe('full');
        // The user's own swipes have the rest of the room.
        expect((await Store.enqueueMi({ appid: '50', name: 'S', reason: 0 })).kind).toBe('added');
        expect(data()[Store.QUEUE_KEY].find(j => j.type === 'mi').appids).toHaveLength(half + 1);
    });

    test('a bundle bigger than the MI job has room for is refused as a whole', async () => {
        const full = [1, 2, 3].map(i => ({ id: 'j' + i, curatorId: 'c' + i, status: 'pending', appids: ['1'] }));
        const waiting = Array.from({ length: 199 }, (_, i) => String(1000 + i));
        const mi = { id: 'job_mi', type: 'mi', curatorId: 'mi', status: 'pending', appids: waiting, meta: {}, total: 199 };
        const { Store, data } = loadStoreWithChrome({ ilap_curator_queue: full.concat([mi]) });
        const out = await Store.stageBundle({ kind: 'sub', id: '5', name: 'S', apps: apps('30', '40'), reason: 0 });
        expect(out.kind).toBe('full');
        expect(data()[Store.QUEUE_KEY].find(j => j.type === 'mi').appids).toHaveLength(199);
        // One more single swipe still fits: the cap is unchanged for a swipe.
        expect((await Store.enqueueMi({ appid: '30', name: 'G', reason: 0 })).kind).toBe('added');
    });

    test('a page button\'s pick names its job, marks recolors and stops the DLC follow', async () => {
        const { Store, data } = loadStoreWithChrome({});
        const out = await Store.stageBundle({ kind: 'dlcs', id: '10', name: 'Base', apps: apps('20', '21'),
            reason: 0, pick: 'dlc', recolor: true, follow: false });
        expect(out.kind).toBe('added');
        const [job] = data()[Store.QUEUE_KEY];
        expect(job).toMatchObject({ curatorId: 'dlcs_10', curatorName: 'Base', pick: 'dlc', noFollow: true });
        expect(job.meta['20']).toEqual({ reason: 0, name: 'G20', recolor: true });
        // A bundle's pick that keeps Played Elsewhere has neither mark.
        await Store.stageBundle({ kind: 'bundle', id: '7', name: 'B', apps: apps('30'), reason: 0, pick: 'bundle_keep_played' });
        const b = data()[Store.QUEUE_KEY].find(j => j.curatorId === 'bundle_7');
        expect(b.noFollow).toBeUndefined();
        expect(b.meta['30'].recolor).toBeUndefined();
    });

    test('a picked job never goes into the MI job: with every slot taken it is refused', async () => {
        const full = [1, 2, 3].map(i => ({ id: 'j' + i, curatorId: 'c' + i, status: 'pending', appids: ['1'] }));
        const { Store, data } = loadStoreWithChrome({ ilap_curator_queue: full });
        const out = await Store.stageBundle({ kind: 'bundle', id: '7', name: 'B', apps: apps('30'), reason: 0, pick: 'bundle' });
        expect(out.kind).toBe('full');
        expect(data()[Store.QUEUE_KEY].some(j => j.type === 'mi')).toBe(false);
    });
});

// A game's DLCs that follow its ignore or rollback (src/dlc.js): in the gesture
// job of that direction, or in a job of their own named after the game.
test.describe('Curator storage — DLCs that follow their game (unit)', () => {

    test('a DLC in a list names its game, and a plain game names none', async () => {
        const Store = loadStore();
        const item = Store.followerItem(20, 10);
        expect(Store.itemOf(item)).toEqual({ appid: '20', dlcOf: '10', removal: false });
        expect(Store.itemOf(20)).toEqual({ appid: '20', dlcOf: null, removal: false });
    });

    test('DLCs go into the swipe job as automatic entries, and a swipe of one waiting stays', async () => {
        const { Store, data } = loadStoreWithChrome({});
        await Store.enqueueMi({ appid: 21, name: 'D', reason: 2 });
        const out = await Store.enqueueFollowers({ undo: false, game: '10', dlcs: ['20', '21'], since: 5 });
        expect(out.kind).toBe('added');
        const job = data()[Store.QUEUE_KEY][0];
        expect(job.appids).toEqual(['21', '20']);
        expect(job.meta['20']).toMatchObject({ name: '', reason: 0, since: 5, dlcOf: '10' });
        expect(job.meta['21']).toEqual({ name: 'D', reason: 2 });
        // The swipe badge waits for the user's own swipe alone.
        expect(await Store.waitingSwipes()).toEqual(['21']);
    });

    test('DLCs of a rollback go into the solo un-ignore job with their game', async () => {
        const { Store, data } = loadStoreWithChrome({});
        await Store.enqueueFollowers({ undo: true, game: '10', dlcs: ['20'], since: 5 });
        const job = data()[Store.QUEUE_KEY][0];
        expect(job.type).toBe('miundo');
        expect(job.appids).toEqual(['20']);
        expect(job.meta['20']).toMatchObject({ dlcOf: '10' });
    });

    test('many DLCs get a job of their own, once per game, outside the job cap', async () => {
        const { Store, data } = loadStoreWithChrome({});
        const out = await Store.stageDlc({ undo: false, game: '10', name: 'Big Game', dlcs: [20, 21], since: 5 });
        expect(out.kind).toBe('added');
        const queue = data()[Store.QUEUE_KEY];
        expect(queue[0]).toMatchObject({ type: 'dlc', curatorId: 'dlc_10', curatorName: 'Big Game',
            dlcOf: '10', since: 5, total: 2, status: 'pending' });
        expect(await Store.getList(queue[0])).toEqual(['20', '21']);
        expect(Store.cappedCount(queue)).toBe(0);
        expect((await Store.stageDlc({ undo: false, game: '10', name: 'Big Game', dlcs: [22], since: 6 })).kind)
            .toBe('queued');
        const undo = await Store.stageDlc({ undo: true, game: '10', name: 'Big Game', dlcs: [20], since: 7 });
        expect(undo.kind).toBe('added');
        expect(data()[Store.QUEUE_KEY][1]).toMatchObject({ type: 'dlcundo', curatorId: 'dlcundo_10' });
        expect(data()[Store.QUEUE_KEY][1].snapshotTs).toBeGreaterThan(0);
    });

    test('past DLC_JOBS_MAX of a direction, the DLCs are left as they are', async () => {
        const { Store, data } = loadStoreWithChrome({});
        for (let g = 0; g < Store.DLC_JOBS_MAX; g++) {
            expect((await Store.stageDlc({ undo: false, game: String(100 + g), name: '', dlcs: [1], since: 1 })).kind).toBe('added');
        }
        expect(await Store.stageDlc({ undo: false, game: '999', name: '', dlcs: [1], since: 1 })).toEqual({ kind: 'full' });
        expect(data()[Store.QUEUE_KEY]).toHaveLength(Store.DLC_JOBS_MAX);
        // The other direction has its own.
        expect((await Store.stageDlc({ undo: true, game: '999', name: '', dlcs: [1], since: 1 })).kind).toBe('added');
    });
});

// The IGNORED badge on a finished bundle's capsules (DoneMarks.markBundleDone) and
// the rollback that takes it off (unmarkBundlesWith).
test.describe('Done marks — bundles (unit)', () => {

    test('a finished bundle is marked with its apps and its ignored games; a rollback turns it partial, the last one takes it off', async () => {
        const { Marks, data } = loadStoreWithChrome({});
        await Marks.markBundleDone({ curatorId: 'bundle_232', appids: ['10', '20', '40'] }, { 10: 0, 20: 2 });
        await Marks.markBundleDone({ curatorId: 'sub_7', appids: [30] });
        // Only a bundle's key is a mark: a curator or a list job writes nothing.
        await Marks.markBundleDone({ curatorId: '1234', appids: ['1'] }, { 1: 0 });
        expect(Object.keys(data()[Marks.IGNORED_BUNDLES_KEY]).sort()).toEqual(['bundle_232', 'sub_7']);
        expect(data()[Marks.IGNORED_BUNDLES_KEY].sub_7).toMatchObject({ appids: ['30'], ignored: {} });

        // Game 10 rolled back: the other stays ignored, the capsule badge goes.
        await Marks.unmarkBundlesWith(['10']);
        expect((await Marks.getBundleMarks()).bundle_232)
            .toMatchObject({ appids: ['20', '40'], ignored: { 20: 2 }, partial: true });
        // The last ignored game rolled back, and a mark with none: both go.
        await Marks.unmarkBundlesWith(['20', '30']);
        expect(await Marks.getBundleMarks()).toEqual({});
        await Marks.unmarkBundlesWith(['999']);
        expect(await Marks.getBundleMarks()).toEqual({});
    });

    test('past IGNORED_BUNDLES_MAX the oldest marks go, the newest stays', async () => {
        const { Marks: M } = loadStoreWithChrome({});
        const max = M.IGNORED_BUNDLES_MAX;
        const old = {};
        for (let i = 0; i < max; i++) old['bundle_' + i] = { ts: 1000 + i, appids: [String(i)] };
        const { Marks, data } = loadStoreWithChrome({ [M.IGNORED_BUNDLES_KEY]: old });
        await Marks.markBundleDone({ curatorId: 'bundle_9999', appids: ['1'] });
        const keys = Object.keys(data()[Marks.IGNORED_BUNDLES_KEY]);
        expect(keys).toHaveLength(max);
        expect(keys).toContain('bundle_9999');
        expect(keys).not.toContain('bundle_0');      // the oldest went
        expect(keys).toContain('bundle_1');
    });
});

// A game the AI tab's HIGH level queued and Steam refused (DoneMarks.markAiRefused):
// the browsing switch leaves it unshot while the refusal holds.
test.describe('Done marks — AI games Steam refused (unit)', () => {
    const DAY_MS = 24 * 60 * 60 * 1000;

    test('a refusal holds by its kind: a region lock for a month, any other for a day', () => {
        const { Marks } = loadStoreWithChrome({});
        const now = 100 * DAY_MS;
        const map = {
            10: { ts: now - 29 * DAY_MS, why: 'unavailable' },
            11: { ts: now - 31 * DAY_MS, why: 'unavailable' },
            12: { ts: now - DAY_MS / 2, why: 'failed' },
            13: { ts: now - 2 * DAY_MS, why: 'failed' },
            14: { ts: now + 5000, why: 'failed' },          // a time from the future holds nothing
            15: { ts: now - 1000, why: 'something else' },  // an unknown kind holds like a failure
            abc: { ts: now, why: 'failed' },                // not an appid
        };
        expect([...Marks.aiHeld(map, now)].sort()).toEqual(['10', '12', '15']);
        expect([...Marks.aiHeld(null, now)]).toEqual([]);
    });

    test('a refusal is written with its kind; the ones that no longer hold are dropped on the way', async () => {
        const now = Date.now();
        const { Marks, data } = loadStoreWithChrome({
            ilap_ai_refused: { 20: { ts: now - 3 * DAY_MS, why: 'failed' }, 21: { ts: now - DAY_MS / 4, why: 'failed' } },
        });
        await Marks.markAiRefused('480', 'unavailable');
        await Marks.markAiRefused(481, 'failed');
        await Marks.markAiRefused('not-an-appid', 'failed');
        const stored = data()[Marks.AI_REFUSED_KEY];
        expect(Object.keys(stored).sort()).toEqual(['21', '480', '481']);
        expect(stored['480'].why).toBe('unavailable');
        expect(stored['481'].why).toBe('failed');
        expect([...await Marks.aiRefusedNow()].sort()).toEqual(['21', '480', '481']);
    });

    test('past AI_REFUSED_MAX the oldest refusals go', () => {
        const { Marks } = loadStoreWithChrome({});
        const now = 50 * DAY_MS;
        const map = {};
        for (let i = 0; i < Marks.AI_REFUSED_MAX; i++) map[String(1000 + i)] = { ts: now - 1000 - i, why: 'unavailable' };
        const next = Marks.withRefusal(map, '7', 'failed', now);
        expect(Object.keys(next)).toHaveLength(Marks.AI_REFUSED_MAX);
        expect(next['7']).toEqual({ ts: now, why: 'failed' });
        expect(next[String(1000 + Marks.AI_REFUSED_MAX - 1)]).toBeUndefined();   // the oldest
    });
});

test.describe('Curator storage — creators (unit)', () => {
    test('a creator gesture gets its own gesture job; a second one for the same creator takes the new direction', async () => {
        const { Store, data } = loadStoreWithChrome({});
        expect(await Store.enqueueCreator({ clanid: 33019580, name: '8floor ltd', ignore: true }))
            .toMatchObject({ kind: 'added', total: 1 });
        expect(await Store.enqueueCreator({ clanid: '33019580', name: '8floor ltd', ignore: false }))
            .toMatchObject({ kind: 'added', total: 1 });
        const q = data().ilap_curator_queue;
        expect(q).toHaveLength(1);
        expect(q[0]).toMatchObject({ id: Store.CREATOR_JOB_ID, type: 'creator', curatorId: Store.CREATOR_ID,
            appids: ['33019580'] });
        expect(q[0].meta['33019580']).toMatchObject({ name: '8floor ltd', ignore: false });
        // A gesture job: outside the three-job cap.
        expect(Store.cappedCount(q)).toBe(0);
    });

    test('CREATOR_MAX caps what waits, on its own budget', async () => {
        const S = loadStore();
        const appids = Array.from({ length: S.CREATOR_MAX }, (_, i) => String(i + 1));
        const { Store } = loadStoreWithChrome({
            ilap_curator_queue: [{ id: S.CREATOR_JOB_ID, type: 'creator', curatorId: S.CREATOR_ID,
                appids, meta: {}, total: appids.length, status: 'pending' }],
        });
        expect(await Store.enqueueCreator({ clanid: 99999, ignore: true })).toEqual({ kind: 'full' });
        expect(await Store.enqueueMi({ appid: 10, reason: 0 })).toMatchObject({ kind: 'added' });
    });
});
