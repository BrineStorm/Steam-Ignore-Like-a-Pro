const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { loadEscape } = require('../_escape.js');
const { withVocab } = require('./_store-vocab.js');

// UndoService staging as Node units — no browser. The snapshot semantics (a
// static appid list frozen at staging time) and the outcome branching
// (added / empty / exists / full) are the contract the popup droplist and the
// drainer both rely on. Store + log are stubs; the log's pure selectors are
// the REAL ones from src/ignore-log.js so the two modules can't drift.

function loadModules() {
    const sandbox = {
        window: {},
        Math, Date, Promise, Object, Array, String, Set, JSON,
        setTimeout, clearTimeout,
    };
    vm.createContext(sandbox);
    loadEscape(sandbox);
    for (const rel of [['src', 'ignore-log.js'], ['src', 'undo-service.js']]) {
        const code = fs.readFileSync(path.join(__dirname, '..', '..', ...rel), 'utf8');
        vm.runInContext(code, sandbox);
    }
    return sandbox.window.ILAP;
}

// In-memory Store stub with the real mutateQueue contract: the mutator gets a
// copy and returns the next array (or a non-array to skip the write), and a
// job's list is stored with it only while the job is in the queue.
function makeStore(queue) {
    return withVocab({
        queue,
        lists: {},
        mutateQueue(mutator, lists) {
            const next = mutator(this.queue.slice());
            if (Array.isArray(next)) {
                this.queue = next;
                for (const id of Object.keys(lists || {})) {
                    if (next.some(j => j.id === id)) this.lists[id] = lists[id];
                }
            }
            return Promise.resolve(this.queue);
        },
    });
}

function makeLog(ILAP, entries) {
    return {
        getLog: async () => entries,
        snapshotLastN: ILAP.IgnoreLog.snapshotLastN,
        snapshotSince: ILAP.IgnoreLog.snapshotSince,
        followersOf: ILAP.IgnoreLog.followersOf,
    };
}

const e = (appid, ts, over = {}) => Object.assign({ appid: String(appid), ts, source: 'mi' }, over);

test.describe('UndoService (unit)', () => {

    test('stageLastN stages a pending undo job with a unique newest-first snapshot', async () => {
        const ILAP = loadModules();
        const store = makeStore([]);
        const log = makeLog(ILAP, [e('1', 10), e('2', 20), e('1', 30), e('3', 40, { undoneAt: 45 })]);
        const svc = new ILAP.UndoService({ store, log, maxJobs: 3 });

        const before = Date.now();
        const outcome = await svc.stageLastN(10);
        expect(outcome).toEqual({ kind: 'added', total: 2 });

        const job = store.queue[0];
        expect(job.type).toBe('undo');
        expect(job.curatorId).toBe('undo');           // lease key: ilap_curator_lock_undo
        expect(job.status).toBe('pending');
        expect(store.lists[job.id]).toEqual(['1', '2']); // newest first, '1' deduped, undone '3' skipped
        expect(job.appids).toBeUndefined();              // under its own key, out of the queue
        expect(job.total).toBe(2);
        expect(job.snapshotTs).toBeGreaterThanOrEqual(before);
        expect(job.scope).toEqual({ n: 10 });         // what was asked, for the job's name
    });

    test('each game of the snapshot takes off the DLCs the log has following it', async () => {
        const ILAP = loadModules();
        const store = makeStore([]);
        const log = makeLog(ILAP, [
            e('1', 10), e('20', 11, { dlcOf: '1' }), e('21', 11, { dlcOf: '1' }), e('22', 11, { dlcOf: '1' }),
            e('2', 20), e('30', 21, { dlcOf: '2', undoneAt: 25 }),
            // 21 swiped on its own since: it is the user's now.
            e('21', 30),
            // 22 refused later: a skip changes nothing on Steam.
            e('22', 31, { skipped: 'failed' }),
        ]);
        const svc = new ILAP.UndoService({ store, log, maxJobs: 3 });
        expect(await svc.stageLastN(10)).toEqual({ kind: 'added', total: 5 });
        const job = store.queue[0];
        expect(store.lists[job.id]).toEqual(['21', '2', '1', store.followerItem('20', '1'), store.followerItem('22', '1')]);
        expect(job.total).toBe(5);
    });

    test('stageLastN clamps to what the log holds', async () => {
        const ILAP = loadModules();
        const store = makeStore([]);
        const svc = new ILAP.UndoService({ store, log: makeLog(ILAP, [e('1', 10)]), maxJobs: 3 });
        const outcome = await svc.stageLastN(1000);
        expect(outcome).toEqual({ kind: 'added', total: 1 });
    });

    test('empty scope → empty outcome, queue untouched', async () => {
        const ILAP = loadModules();
        const store = makeStore([]);
        const svc = new ILAP.UndoService({ store, log: makeLog(ILAP, []), maxJobs: 3 });
        expect(await svc.stageLastN(10)).toEqual({ kind: 'empty' });
        expect(store.queue).toEqual([]);
    });

    test('one undo job at a time → exists', async () => {
        const ILAP = loadModules();
        const store = makeStore([{ id: 'job_undo_1', type: 'undo', curatorId: 'undo', appids: ['9'], status: 'pending' }]);
        const svc = new ILAP.UndoService({ store, log: makeLog(ILAP, [e('1', 10)]), maxJobs: 3 });
        expect(await svc.stageLastN(1)).toEqual({ kind: 'exists' });
        expect(store.queue.length).toBe(1);
    });

    test('queue at the job cap → full', async () => {
        const ILAP = loadModules();
        const store = makeStore([
            { id: 'a', curatorId: '1', status: 'pending' },
            { id: 'b', curatorId: '2', status: 'pending' },
            { id: 'c', curatorId: '3', status: 'pending' },
        ]);
        const svc = new ILAP.UndoService({ store, log: makeLog(ILAP, [e('1', 10)]), maxJobs: 3 });
        expect(await svc.stageLastN(1)).toEqual({ kind: 'full' });
        expect(store.queue.length).toBe(3);
    });

    test('the gesture jobs take no place under the cap', async () => {
        const ILAP = loadModules();
        const store = makeStore([
            { id: 'job_mi', type: 'mi', curatorId: 'mi', status: 'pending' },
            { id: 'job_mi_undo', type: 'miundo', curatorId: 'miundo', status: 'pending' },
            { id: 'a', curatorId: '1', status: 'pending' },
            { id: 'b', curatorId: '2', status: 'pending' },
        ]);
        const svc = new ILAP.UndoService({ store, log: makeLog(ILAP, [e('1', 10)]), maxJobs: 3 });
        expect(await svc.stageLastN(1)).toMatchObject({ kind: 'added' });
        expect(store.queue.length).toBe(5);
    });

    test('stageSince snapshots only the requested window', async () => {
        const ILAP = loadModules();
        const store = makeStore([]);
        const now = Date.now();
        const log = makeLog(ILAP, [
            e('1', now - 10 * 3600000),   // 10 h ago — outside a 6 h window
            e('2', now - 3600000),        // 1 h ago
            e('3', now - 60000),          // 1 min ago
        ]);
        const svc = new ILAP.UndoService({ store, log, maxJobs: 3 });
        const outcome = await svc.stageSince(6, 'h');
        expect(outcome).toEqual({ kind: 'added', total: 2 });
        expect(store.lists[store.queue[0].id]).toEqual(['3', '2']);
        expect(store.queue[0].scope).toEqual({ n: 6, unit: 'h' });
    });

    test('stageSince with an unknown unit or no window stages nothing', async () => {
        const ILAP = loadModules();
        const store = makeStore([]);
        const svc = new ILAP.UndoService({ store, log: makeLog(ILAP, [e('1', Date.now() - 60000)]), maxJobs: 3 });
        for (const [n, unit] of [[6, 'w'], [6, 'constructor'], [0, 'h'], [-1, 'd']]) {
            expect(await svc.stageSince(n, unit)).toEqual({ kind: 'empty' });
        }
        expect(store.queue).toEqual([]);
    });
});
