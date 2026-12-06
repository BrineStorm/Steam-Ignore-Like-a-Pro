// SPDX-License-Identifier: GPL-3.0-or-later
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { loadSettingsSchema } = require('../_settings-schema.js');

// What src/explore-queue/main.js reads from storage for the Queue Helper's two
// verdicts (AiVerdict, TagVerdict, in explore-queue/utils.js): their readOptions.
// main.js builds both inside init(), which runs as the file loads. Here it runs
// on a queue page with every module it wires stubbed, and the two verdicts'
// constructors keep the deps main.js hands them. Node unit, no browser.

const src = (...p) => fs.readFileSync(path.join(__dirname, '..', '..', 'src', ...p), 'utf8');

const Settings = (() => {
    const sandbox = { window: {} };
    vm.createContext(sandbox);
    loadSettingsSchema(sandbox);
    return sandbox.window.ILAP.Settings;
})();
const K = Settings.KEYS;
const L = Settings.AI_LEVELS;

// main.js run over `stored` (storage key → value). Answers the deps each
// verdict was built with: { ai, tag }.
function boot(stored = {}) {
    const deps = {};
    const keep = (name) => class { constructor(d) { deps[name] = d; } };
    const Stub = class { kick() {} };
    const sandbox = {
        window: { addEventListener: () => {} },
        chrome: { storage: { local: { get: (keys, cb) =>
            cb(Object.fromEntries(keys.filter(k => k in stored).map(k => [k, stored[k]]))) } } },
        location: { href: 'https://store.steampowered.com/app/10/' },
        document: {},
        setInterval: () => 0,
        console,
    };
    vm.createContext(sandbox);
    loadSettingsSchema(sandbox);
    Object.assign(sandbox.window.ILAP, {
        SessionStateService: Stub,
        ResourceService: Stub,
        PageTags: { read: () => [], matched: () => 0 },
        Explore: {
            NavigationGuard: Stub, RunLedger: Stub, QueueSettings: Stub, UI: Stub, AutomatorClass: Stub,
            Context: { isQueuePage: () => true },
            AiVerdict: keep('ai'),
            TagVerdict: keep('tag'),
        },
    });
    vm.runInContext(src('explore-queue', 'main.js'), sandbox);
    return deps;
}

const tagOptions = async (stored) => JSON.parse(JSON.stringify(await boot(stored).tag.readOptions()));
const aiOptions = async (stored) => JSON.parse(JSON.stringify(await boot(stored).ai.readOptions()));

test.describe('Queue Helper verdict options (unit)', () => {

    test('the tag verdict looks for the picked tags and then the tags the account excludes on Steam', async () => {
        const opts = await tagOptions({ [K.TAG_IDS]: [3964, 29482], [K.TAG_EXCLUDED]: [1662, 4085] });
        expect(opts.ids).toEqual([3964, 29482, 1662, 4085]);
    });

    test('with no tag picked the excluded tags are all the tag verdict looks for, and with neither it looks for none', async () => {
        expect((await tagOptions({ [K.TAG_EXCLUDED]: [1662] })).ids).toEqual([1662]);
        expect((await tagOptions({})).ids).toEqual([]);
    });

    test('a picked list that is no list of tag ids is cleaned, and an excluded value that is no list adds nothing', async () => {
        const opts = await tagOptions({ [K.TAG_IDS]: [3964, 'x', 3964, -1, 29482], [K.TAG_EXCLUDED]: '1662' });
        expect(opts.ids).toEqual([3964, 29482]);
    });

    test('the tag verdict ignores on the Tags tab\'s HIGH level only', async () => {
        expect((await tagOptions({ [K.TAG_LEVEL]: L.HIGH })).high).toBe(true);
        for (const level of [L.OFF, L.LOW, L.MEDIUM, undefined]) {
            expect((await tagOptions({ [K.TAG_LEVEL]: level })).high, String(level)).toBe(false);
        }
        // MAX is the AI tab's alone: stored on the Tags tab it reads as LOW.
        expect((await tagOptions({ [K.TAG_LEVEL]: L.MAX })).high).toBe(false);
    });

    test('the tag verdict\'s depth is the stored one, capped at 5, and 3 with none', async () => {
        expect((await tagOptions({ [K.TAG_TOP]: 1 })).top).toBe(1);
        expect((await tagOptions({ [K.TAG_TOP]: 9 })).top).toBe(Settings.TAG_TOP_MAX);
        expect((await tagOptions({})).top).toBe(Settings.DEFAULT_TAG_TOP);
    });

    test('the AI verdict ignores on the AI tab\'s HIGH and MAX levels', async () => {
        for (const level of [L.HIGH, L.MAX]) {
            expect((await aiOptions({ [K.AI_LEVEL]: level })).high, String(level)).toBe(true);
        }
        for (const level of [L.OFF, L.LOW, L.MEDIUM, undefined]) {
            expect((await aiOptions({ [K.AI_LEVEL]: level })).high, String(level)).toBe(false);
        }
    });

    test('the AI verdict gets the AI tab\'s boxes as stored, each off unless true', async () => {
        const stored = { [K.AI_LEVEL]: L.HIGH, [K.AI_KEEP_TRANSLATION]: true, [K.AI_KEEP_INGAME]: 'yes', [K.AI_KEEP_REMOVED]: true };
        expect((await aiOptions(stored)).keep).toEqual({ translation: true, ingame: false, removed: true });
        expect((await aiOptions({})).keep).toEqual({ translation: false, ingame: false, removed: false });
    });
});
