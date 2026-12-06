const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// What a built-in list's + queues and when the list counts as done
// (ui/popup_presets.js), as the AI tab's boxes move. The drawer itself runs live
// in tests/popup/presets.spec.js.

const ROOT = path.join(__dirname, '..', '..');

function loadPanes(over) {
    const sandbox = { window: { ILAP: { t: (key) => key, i18n: { getLang: () => 'en' } } } };
    vm.createContext(sandbox);
    const run = (file) => vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), sandbox);
    run('src/escape.js');
    run('src/presets.js');
    run('ui/popup_presets.js');
    const I = sandbox.window.ILAP;
    const root = { getElementById: () => null, querySelector: () => null, addEventListener: () => {} };
    const panes = sandbox.window.ILAP_Presets.create(root, Object.assign({
        holdCount: () => () => {},
        store: { getQueue: async () => [] },
        marks: { presetMarks: async () => ({ blocked: new Set(), updated: new Set() }), autoLists: async () => new Set() },
        stage: async () => ({ kind: 'added' }),
        loadPresets: async () => DATA,
        // The kept games leave the list: 2 is translation-only, 3 in-game-only.
        aiGames: (data, keep) => new Set([1, 2, 3].filter(a =>
            !(keep.translation && a === 2) && !(keep.ingame && a === 3))),
        listGames: I.listGames,
        aiDoneRevs: I.aiDoneRevs,
    }, over));
    return panes;
}

// The facade presets.js builds, on its own.
function loadIlap() {
    const sandbox = { window: { ILAP: {} } };
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'src/presets.js'), 'utf8'), sandbox);
    return sandbox.window.ILAP;
}

const DATA = {
    ai: { 2026: [1, 2, 3] },
    vr: [10, 20],
    rev: { ai_2026: 'r5', vr: 'r9' },
};

const plain = (v) => JSON.parse(JSON.stringify(v));

test.describe('Built-in lists — what a + queues and when a list counts as done (unit)', () => {
    test('a missing collaborator refuses construction', () => {
        const sandbox = { window: { ILAP: { t: (key) => key } } };
        vm.createContext(sandbox);
        vm.runInContext(fs.readFileSync(path.join(ROOT, 'src/escape.js'), 'utf8'), sandbox);
        vm.runInContext(fs.readFileSync(path.join(ROOT, 'ui/popup_presets.js'), 'utf8'), sandbox);
        const root = { getElementById: () => null };
        expect(() => sandbox.window.ILAP_Presets.create(root, { holdCount: () => {} })).toThrow('needs opts.store');
    });

    test('an AI list\'s rev says which boxes were ticked, translation first, removed last', () => {
        const I = loadIlap();
        expect(I.listRev(DATA, 'ai_2026', {})).toBe('r5');
        expect(I.listRev(DATA, 'ai_2026', { translation: false, ingame: true })).toBe('r5+l');
        expect(I.listRev(DATA, 'ai_2026', { translation: true, ingame: true })).toBe('r5+t+l');
        expect(I.listRev(DATA, 'ai_2026', { translation: true, ingame: true, removed: true })).toBe('r5+t+l+r');
        expect(I.listRev(DATA, 'vr', { translation: true })).toBe('r9');
    });

    test('keepOfRev reads the boxes back from a rev or done mark', () => {
        const I = loadIlap();
        const keep = { translation: true, ingame: false, removed: true };
        expect(plain(I.keepOfRev(I.listRev(DATA, 'ai_2026', keep)))).toEqual(keep);
        expect(plain(I.keepOfRev('r5'))).toEqual({ translation: false, ingame: false, removed: false });
    });

    test('a list counts as done only at the boxes ticked now', async () => {
        const panes = loadPanes();
        await panes.refresh();
        expect(plain(panes._doneRevs()).ai_2026).toBe('r5');
        panes.keep = { translation: true, ingame: true };
        const revs = plain(panes._doneRevs());
        expect(revs.ai_2026).toBe('r5+t+l');
        panes.keep = { translation: false, ingame: true, removed: true };
        expect(plain(panes._doneRevs()).ai_2026).toBe('r5+l+r');
        // A whole list has no boxes.
        expect(revs.vr).toBe('r9');
    });

    test('a list\'s games as a run queues them: an AI list less the kept games', () => {
        const I = loadIlap();
        const data = { ai: { 2026: [1, 2, 3] }, aikeep: { translation: [2] }, vr: [10, 20], rev: DATA.rev };
        expect(plain(I.listGames(data, 'ai_2026', {}))).toEqual([1, 2, 3]);
        expect(plain(I.listGames(data, 'ai_2026', { translation: true }))).toEqual([1, 3]);
        expect(plain(I.listGames(data, 'vr', { translation: true }))).toEqual([10, 20]);
        expect(plain(I.listGames(data, 'iap', {}))).toEqual([]);
    });

    test('auto-update: an updated list with its ⟳ on lights no folder or button', async () => {
        const panes = loadPanes({
            marks: {
                presetMarks: async () => ({ blocked: new Set(['vr']), updated: new Set(['vr', 'ai_2026']), seen: {} }),
                autoLists: async () => new Set(['vr']),
                seenMark: (key, rev) => key + '@' + rev,
            },
        });
        await panes.refresh();
        expect(panes._nags('vr')).toBe(false);
        expect(panes._nags('ai_2026')).toBe(true);
        expect(plain(panes._news('tab', ['vr', 'ai_2026']))).toEqual(['ai_2026']);
        // Its own row keeps the dot.
        expect(panes._lit('vr')).toBe(true);
    });

    test('refresh goes by what the queue and the done marks say', async () => {
        const panes = loadPanes({
            store: { getQueue: async () => [{ curatorId: 'preset_vr' }, { curatorId: '123' }] },
            marks: { presetMarks: async () => ({ blocked: new Set(['vr', 'ai_2026']), updated: new Set() }), autoLists: async () => new Set() },
        });
        await panes.refresh();
        expect(panes._state('vr')).toBe('queued');
        expect(panes._state('ai_2026')).toBe('done');
    });
});
