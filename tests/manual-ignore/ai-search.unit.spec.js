// SPDX-License-Identifier: GPL-3.0-or-later
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// Which search rows "Hide AI games" takes, and what the block needs to be built
// (src/ai-search.js), in Node.

function loadAiSearch() {
    const file = (name) => fs.readFileSync(path.join(__dirname, '..', '..', 'src', name), 'utf8');
    const sandbox = { window: { ILAP: {} }, document: { readyState: 'loading', addEventListener() {} }, console };
    vm.createContext(sandbox);
    vm.runInContext(file('settings-schema.js'), sandbox);
    vm.runInContext(file('ai-search.js'), sandbox);
    return sandbox.window.ILAP.AiSearch;
}

test.describe('isAiRow (unit)', () => {
    const { isAiRow } = loadAiSearch();
    const ai = new Set([10, 20]);
    const app = (id) => `https://store.steampowered.com/app/${id}/Name/?snr=1`;

    test('a game\'s row goes by the game it links to', () => {
        expect(isAiRow(app(10), '10', ai)).toBe(true);
        expect(isAiRow(app(11), '11', ai)).toBe(false);
    });

    test('a demo\'s row links to its game, which decides', () => {
        expect(isAiRow(app(10), '999', ai)).toBe(true);
        expect(isAiRow(app(11), '999', ai)).toBe(false);
    });

    test('a bundle or package goes only with every game in it an AI game', () => {
        const sub = 'https://store.steampowered.com/sub/5/';
        expect(isAiRow(sub, '10,20', ai)).toBe(true);
        expect(isAiRow(sub, '10,11', ai)).toBe(false);
        expect(isAiRow(sub, undefined, ai)).toBe(false);
    });
});

test('gameOfDemo (unit): a demo\'s game from the lists, else from its link, and none for other rows', () => {
    const { gameOfDemo } = loadAiSearch();
    const demos = new Map([[999, 10]]);
    const app = (id) => `https://store.steampowered.com/app/${id}/Name/?snr=1`;
    expect(gameOfDemo(app(999), '999', demos)).toBe(10);
    expect(gameOfDemo(app(10), '999', demos)).toBe(10);
    expect(gameOfDemo(app(20), '998', demos)).toBe(20);
    expect(gameOfDemo(app(10), '10', demos)).toBe(null);
    expect(gameOfDemo('https://store.steampowered.com/sub/5/', '10,20', demos)).toBe(null);
    expect(gameOfDemo(app(10), undefined, demos)).toBe(null);
});

test('SearchBlock names the dependency it was built without', () => {
    const { SearchBlock } = loadAiSearch();
    const deps = { tips: { watch() {} }, AiLevel: class {}, feedMax() {}, dropMax() {}, save() {} };
    expect(() => new SearchBlock()).toThrow(/needs deps\.AiLevel/);
    for (const name of Object.keys(deps)) {
        expect(() => new SearchBlock({ ...deps, [name]: undefined }, null)).toThrow('[ILAP] SearchBlock needs deps.' + name);
    }
});
