// SPDX-License-Identifier: GPL-3.0-or-later
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { storeVocab } = require('../curator/_store-vocab.js');

// A run of a built-in list (src/preset-run.js): which games it takes off,
// what it queues, and when the ⟳ auto-update queues a list by itself. The
// real presets.js and settings-schema.js, the queue and the marks faked.
// Node unit.

const ROOT = path.join(__dirname, '..', '..');

const DATA = {
    ai: { 2026: [1, 2, 3], 2025: [4] },
    aikeep: { translation: [2], ingame: [] },
    vr: [10, 20],
    iap: [30],
    rev: { ai_2026: 'b', ai_2025: 'c', vr: 'v2', iap: 'i1' },
};

function load({ storage = {}, queue = [], log = [], blocked = [] } = {}) {
    const staged = [];
    const marked = [];
    const sandbox = {
        console,
        chrome: { storage: { local: { get: (keys, cb) => {
            const out = {};
            for (const k of [].concat(keys)) if (k in storage) out[k] = storage[k];
            cb(out);
        } } } },
        window: { ILAP: {} },
    };
    vm.createContext(sandbox);
    for (const f of ['src/escape.js', 'src/settings-schema.js', 'src/presets.js', 'src/preset-run.js']) {
        vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), sandbox);
    }
    const I = sandbox.window.ILAP;
    I.loadPresets = async () => DATA;
    I.Dlc = { inline: async (appids) => appids.map(String), inlineLogged: async (appids) => appids.map(String) };
    I.IgnoreLog = { getLog: async () => log };
    I.Curator = {
        Store: Object.assign(storeVocab(), {
            getQueue: async () => queue,
            stagePreset: async (key, appids, rev, opts) => {
                staged.push(JSON.parse(JSON.stringify({ key, appids, rev, opts })));
                return { kind: 'added' };
            },
        }),
        DoneMarks: {
            PRESET_DONE_PREFIX: 'ilap_preset_done_',
            autoLists: async (keys) => new Set(keys.filter(k => storage['ilap_preset_auto_' + k] === true)),
            presetMarks: async () => ({ blocked: new Set(blocked), updated: new Set() }),
            markPresetDone: async (job) => { marked.push(Object.assign({}, job)); },
        },
    };
    return { I, staged, marked };
}

const entry = (appid, curatorId, extra) => Object.assign({ appid, ts: 1, source: 'preset', curatorId }, extra);

test.describe('Built-in list runs — what a run takes off (unit)', () => {
    const { I } = load();
    const removals = (log, keep = []) => [...I.PresetRun.removalsOf(log, 'preset_vr', new Set(keep))];

    test('a game this list ignored that the list no longer has comes off', () => {
        expect(removals([entry(10, 'preset_vr'), entry(99, 'preset_vr')], ['10', '20'])).toEqual(['99']);
    });

    test('a later entry for the game wins: a swipe, another list or an undo', () => {
        expect(removals([entry(99, 'preset_vr'), entry(99, '')])).toEqual([]);
        expect(removals([entry(99, 'preset_vr'), entry(99, 'preset_iap')])).toEqual([]);
        expect(removals([entry(99, 'preset_vr', { undoneAt: 5 })])).toEqual([]);
        // A skipped entry changed nothing on Steam.
        expect(removals([entry(99, 'preset_vr'), entry(99, '', { skipped: 'owned' })])).toEqual(['99']);
        // A removal the drainer left as Played Elsewhere is settled, and so is
        // a game another job found ignored and wanted too.
        expect(removals([entry(99, 'preset_vr'), entry(99, 'preset_vr', { skipped: 'blue' })])).toEqual([]);
        expect(removals([entry(99, 'preset_vr'), entry(99, '42', { skipped: 'dedupe' })])).toEqual([]);
    });

    test('a DLC that followed its game is left to the game', () => {
        expect(removals([entry(99, 'preset_vr'), entry(98, 'preset_vr', { dlcOf: 99 })])).toEqual(['99']);
    });

    test('kept games: its own, every other list run, and AI games while the level browses', () => {
        const done = new Set(['iap', 'ai_2025']);
        const keep = { translation: true };
        expect([...I.PresetRun.keptBy(DATA, 'vr', keep, done, false, I)].sort()).toEqual(['10', '20', '30', '4']);
        // HIGH and MAX ignore AI games while browsing: the kept 2 stays out.
        expect([...I.PresetRun.keptBy(DATA, 'vr', keep, new Set(), true, I)].sort()).toEqual(['1', '10', '20', '3', '4']);
    });

    test('plan: games, removals and rev as the boxes have them', async () => {
        const log = [entry(2, 'preset_ai_2026'), entry(4, 'preset_ai_2026'), entry(7, 'preset_ai_2026')];
        const { I: J } = load({ storage: { ilap_ai_keep_translation: true, ilap_preset_done_ai_2025: 'c' }, log });
        const plan = JSON.parse(JSON.stringify(await J.PresetRun.plan('ai_2026')));
        // 2 is kept by the box, 4 is in the 2025 list the user ran, 7 left the list.
        expect(plan).toEqual({ appids: [1, 3], removals: ['2', '7'], rev: 'b+t' });
        expect(await J.PresetRun.plan('gone')).toBeNull();
    });

    test('a list queued or set to ⟳ keeps its games, as a run one does', async () => {
        const log = [entry(30, 'preset_vr')];
        expect((await load({ log }).I.PresetRun.plan('vr')).removals).toEqual(['30']);
        expect((await load({ log, storage: { ilap_preset_auto_iap: true } }).I.PresetRun.plan('vr')).removals).toEqual([]);
        expect((await load({ log, queue: [{ type: 'preset', presetKey: 'iap' }] }).I.PresetRun.plan('vr')).removals).toEqual([]);
    });

    test('an AI list leaves out the games un-ignored by hand, another list does not', async () => {
        const { I: J } = load({ storage: { ilap_ai_spared: ['3', '10'] } });
        expect((await J.PresetRun.plan('ai_2026')).appids).toEqual([1, 2]);
        expect((await J.PresetRun.plan('vr')).appids).toEqual([10, 20]);
    });

    test('an AI list leaves an AI game that moved to another year, on any level', async () => {
        const log = [entry(4, 'preset_ai_2026'), entry(1, 'preset_vr')];
        const { I: J } = load({ storage: { ilap_ai_level: 2 }, log });
        expect((await J.PresetRun.plan('ai_2026')).removals).toEqual([]);
        // Below HIGH a list that is not an AI one takes its AI games off.
        expect((await J.PresetRun.plan('vr')).removals).toEqual(['1']);
    });
});

test.describe('Built-in list runs — the ⟳ auto-update (unit)', () => {
    const on = { ilap_preset_auto_vr: true, ilap_preset_auto_iap: true };

    test('queues the first due list with its ⟳ on, into an idle queue', async () => {
        const { I, staged } = load({ storage: on, blocked: ['vr'] });
        expect(JSON.parse(JSON.stringify(await I.PresetRun.feedAuto()))).toEqual({ kind: 'added' });
        expect(staged).toEqual([{ key: 'iap', appids: ['30'], rev: 'i1', opts: { removals: [], idle: true } }]);
    });

    test('a due list with nothing to queue is marked done and gives way to the next', async () => {
        const { I, staged, marked } = load({ storage: on });
        const stagePreset = I.Curator.Store.stagePreset;
        I.Curator.Store.stagePreset = async (key, ...rest) => (key === 'vr' ? { kind: 'empty' } : stagePreset(key, ...rest));
        expect(JSON.parse(JSON.stringify(await I.PresetRun.feedAuto()))).toEqual({ kind: 'added' });
        expect(staged.map(s => s.key)).toEqual(['iap']);
        expect(marked).toEqual([{ presetKey: 'vr', presetRev: 'v2' }]);
    });

    test('running gesture jobs do not count, a paused one or any other job makes it wait', async () => {
        const mi = load({ storage: on, queue: [{ type: 'mi' }] });
        await mi.I.PresetRun.feedAuto();
        expect(mi.staged.length).toBe(1);
        for (const queue of [[{ type: 'mi' }, { type: 'curator' }], [{ type: 'mi', status: 'paused' }]]) {
            const busy = load({ storage: on, queue });
            expect(await busy.I.PresetRun.feedAuto()).toBeNull();
            expect(busy.staged).toEqual([]);
        }
    });

    test('nothing with the extension off, no ⟳ on, or every ⟳ list done', async () => {
        for (const opts of [
            { storage: Object.assign({ ilap_master_enabled: false }, on) },
            { storage: {} },
            { storage: on, blocked: ['vr', 'iap'] },
        ]) {
            const { I, staged } = load(opts);
            expect(await I.PresetRun.feedAuto()).toBeNull();
            expect(staged).toEqual([]);
        }
    });

    test('a failed feed resolves to null', async () => {
        const { I } = load({ storage: on });
        I.Curator.Store.getQueue = async () => { throw new Error('boom'); };
        const warn = console.warn;
        console.warn = () => {};
        try { expect(await I.PresetRun.feedAuto()).toBeNull(); } finally { console.warn = warn; }
    });
});
