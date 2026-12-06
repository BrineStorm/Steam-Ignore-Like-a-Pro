// SPDX-License-Identifier: GPL-3.0-or-later
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// Which built-in AI lists the AI tab's MAX level queues, in which order
// (src/ai-max.js dueLists), and the feed that stages the first one with
// something to queue. The real settings-schema.js, the queue faked. Node unit.

const ROOT = path.join(__dirname, '..', '..');

function load(storage = {}) {
    const sandbox = {
        window: { ILAP: {} },
        console,
        chrome: { storage: { local: { get: (keys, cb) => {
            const out = {};
            for (const k of [].concat(keys)) if (k in storage) out[k] = storage[k];
            cb(out);
        } } } },
    };
    vm.createContext(sandbox);
    for (const f of ['src/escape.js', 'src/settings-schema.js', 'src/presets.js', 'src/ai-max.js']) {
        vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), sandbox);
    }
    return sandbox.window.ILAP;
}

const I = load();
const due = (data, blocked = []) => [...I.AiMax.dueLists(data, new Set(blocked))];

const DATA = {
    ai: { 2024: [1], 2026: [2, 3], 2025: [4], upcoming_2028: [5], upcoming_2027: [6], tba: [7], earlier: [8] },
    aikeep: { translation: [2], ingame: [] },
    airemoved: [3],
    rev: {
        ai_2024: 'a', ai_2026: 'b', ai_2025: 'c', ai_upcoming_2028: 'd',
        ai_upcoming_2027: 'e', ai_tba: 'f', ai_earlier: 'g',
    },
};

test.describe('AI MAX — the AI lists due (unit)', () => {
    test('released years newest first, then upcoming soonest first, then tba, then the rest', () => {
        expect(due(DATA)).toEqual(['ai_2026', 'ai_2025', 'ai_2024', 'ai_upcoming_2027', 'ai_upcoming_2028', 'ai_tba', 'ai_earlier']);
    });

    test('a done list and a list with no rev are passed over', () => {
        expect(due(DATA, ['ai_2026', 'ai_2024'])).toEqual(['ai_2025', 'ai_upcoming_2027', 'ai_upcoming_2028', 'ai_tba', 'ai_earlier']);
        expect(due({ ...DATA, rev: { ai_2024: 'a' } })).toEqual(['ai_2024']);
        expect(due({ ai: {}, rev: {} })).toEqual([]);
        expect(due(null)).toEqual([]);
    });
});

test.describe('AI MAX — the feed (unit)', () => {
    // `storage`: more keys for the stubbed chrome.storage, read live, so a test
    // can change them while a list is staged.
    function feeder(outcomes, { level = 4, drain, queue = [], parked = [], storage = {} } = {}) {
        const kv = Object.assign(drain === undefined ? { ilap_ai_level: level } : { ilap_ai_level: level, ilap_ai_max_drain: drain }, storage);
        const J = load(kv);
        const staged = [];
        const removed = [];
        let cleared = 0;
        J.loadPresets = async () => DATA;
        J.Curator = {
            Store: { PRESET_ID_PREFIX: 'preset_', MAX_JOBS: 3, cappedCount: q => q.length, getQueue: async () => queue,
                removeJob: async (id) => { removed.push(id); } },
            DoneMarks: {
                presetMarks: async () => ({ blocked: new Set(['ai_2026']) }),
                parkedLists: async () => new Set(cleared ? [] : parked),
                clearParked: async () => { cleared++; },
            },
        };
        J.PresetRun = { stage: async (key) => { staged.push(key); return outcomes[key] || { kind: 'added' }; } };
        return { J, staged, removed, cleared: () => cleared, kv, queue };
    }

    test('a list with nothing to queue gives way to the next', async () => {
        const { J, staged } = feeder({ ai_2025: { kind: 'empty' } });
        expect(JSON.parse(JSON.stringify(await J.AiMax.feed()))).toEqual({ kind: 'added' });
        expect(staged).toEqual(['ai_2025', 'ai_2024']);
    });

    test('nothing below MAX, with its lists switched off, or while an AI list is queued', async () => {
        for (const opts of [{ level: 3 }, { drain: false }, { queue: [{ curatorId: 'preset_ai_2025' }] }]) {
            const { J, staged } = feeder({}, opts);
            expect(await J.AiMax.feed()).toBeNull();
            expect(staged).toEqual([]);
        }
    });

    test("MAX's lists switched off drop what MAX left, as a lower level does", async () => {
        const off = feeder({}, { drain: false, queue: [{ id: 'm', byMax: true }, { id: 'u' }] });
        expect(await off.J.AiMax.feed()).toBeNull();
        expect(off.removed).toEqual(['m']);
        // Any value but false is on.
        const on = feeder({}, { drain: true });
        await on.J.AiMax.feed();
        expect(on.staged).toEqual(['ai_2025']);
    });

    test('a list rolled back is passed over until the level goes under MAX and back', async () => {
        const { J, staged } = feeder({}, { parked: ['ai_2025', 'vr'] });
        await J.AiMax.feed();
        expect(staged).toEqual(['ai_2024']);
    });

    test('under MAX the feed drops what MAX left and frees the lists rolled back', async () => {
        const left = feeder({}, { level: 3, queue: [{ id: 'm', byMax: true }, { id: 'u' }], parked: ['ai_2025'] });
        expect(await left.J.AiMax.feed()).toBeNull();
        expect(left.removed).toEqual(['m']);
        expect(left.cleared()).toBe(1);
        expect(left.staged).toEqual([]);
        // Nothing of MAX's left: no write.
        const clean = feeder({}, { level: 3, queue: [{ id: 'u' }] });
        await clean.J.AiMax.feed();
        expect(clean.cleared()).toBe(0);
    });

    test('nothing into a full queue, and no list is planned', async () => {
        const { J, staged } = feeder({}, { queue: [{ curatorId: 'a' }, { curatorId: 'b' }, { curatorId: 'c' }] });
        expect(await J.AiMax.feed()).toBeNull();
        expect(staged).toEqual([]);
    });

    test('with the extension off the feed stages nothing and drops nothing', async () => {
        const { J, staged, removed, cleared } = feeder({}, {
            storage: { ilap_master_enabled: false }, queue: [{ id: 'm', byMax: true }], parked: ['ai_2025'],
        });
        expect(await J.AiMax.feed()).toBeNull();
        expect(staged).toEqual([]);
        expect(removed).toEqual([]);
        expect(cleared()).toBe(0);
    });

    test('a level lowered while a list is staged drops the job MAX queued and frees the lists rolled back', async () => {
        const f = feeder({}, { parked: ['vr'] });
        f.J.PresetRun = { stage: async (key, opts) => {
            f.staged.push(key);
            f.queue.push({ id: 'm', curatorId: 'preset_' + key, byMax: opts.byMax });
            f.queue.push({ id: 'u', curatorId: 'c1' });
            f.kv.ilap_ai_level = 3;
            return { kind: 'added' };
        } };
        expect(JSON.parse(JSON.stringify(await f.J.AiMax.feed()))).toEqual({ kind: 'added' });
        expect(f.staged).toEqual(['ai_2025']);
        expect(f.removed).toEqual(['m']);
        expect(f.cleared()).toBe(1);
    });

    test('every list empty is null', async () => {
        const empty = Object.fromEntries(due(DATA).map(k => [k, { kind: 'empty' }]));
        const { J } = feeder(empty);
        expect(await J.AiMax.feed()).toBeNull();
    });
});

test.describe('AI MAX — a lower level (unit)', () => {
    test('drop takes off only the jobs MAX queued', async () => {
        const queue = [{ id: 'a', byMax: true }, { id: 'b' }, { id: 'c', byMax: true }];
        const removed = [];
        let cleared = 0;
        I.Curator = {
            Store: { getQueue: async () => queue, removeJob: async (id) => { removed.push(id); } },
            DoneMarks: { clearParked: async () => { cleared++; } },
        };
        await I.AiMax.drop();
        expect(removed).toEqual(['a', 'c']);
        expect(cleared).toBe(1);
        delete I.Curator;
    });
});
