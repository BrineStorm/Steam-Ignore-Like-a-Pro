// SPDX-License-Identifier: GPL-3.0-or-later
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// The page's own tags (src/page-tags.js) and TagVerdict (src/explore-queue/
// utils.js): which Classic Discovery Queue games the Queue Helper ignores for
// their tags on the Tags tab's HIGH level. Node unit, the page is a stub.
const src = (...p) => fs.readFileSync(path.join(__dirname, '..', '..', 'src', ...p), 'utf8');

function load() {
    const sandbox = { window: {} };
    vm.createContext(sandbox);
    vm.runInContext(src('page-tags.js'), sandbox);
    vm.runInContext(src('queue-common', 'steam-palette.js'), sandbox);
    vm.runInContext(src('explore-queue', 'utils.js'), sandbox);
    return sandbox.window.ILAP;
}

// Steam's own call, as a game page writes it (app 413150, cut down).
const SCRIPT = `
    $J( function() {
        InitAppTagModal( 413150,
            [{"tagid":87918,"name":"Farming Sim","count":8984,"browseable":true},{"tagid":3964,"name":"Pixel Graphics","count":7034,"browseable":true},{"tagid":1662,"name":"Survival","count":3000,"browseable":true},{"tagid":29482,"name":"Souls-like","count":120,"browseable":true}],
            [],
            "snr", "1_5_9__tags", false
        );
    } );`;

test.describe('PageTags (unit)', () => {
    test('reads the tags in vote order, with their ids and the page\'s names', () => {
        const { PageTags } = load();
        expect(JSON.parse(JSON.stringify(PageTags.parse(SCRIPT)))).toEqual([
            { id: 87918, name: 'Farming Sim' },
            { id: 3964, name: 'Pixel Graphics' },
            { id: 1662, name: 'Survival' },
            { id: 29482, name: 'Souls-like' },
        ]);
    });

    test('a page with no call, or a broken one, has no tags', () => {
        const { PageTags } = load();
        expect(PageTags.parse('var x = 1;').length).toBe(0);
        expect(PageTags.parse('InitAppTagModal( 1, [{"tagid":', ).length).toBe(0);
        expect(PageTags.parse('').length).toBe(0);
    });

    test('read skips external scripts and the ones without the call', () => {
        const { PageTags } = load();
        const doc = { scripts: [
            { src: 'https://x/app.js', textContent: SCRIPT },
            { src: '', textContent: 'var a = 1;' },
            { src: '', textContent: SCRIPT },
        ] };
        expect(PageTags.read(doc).map(t => t.id)).toEqual([87918, 3964, 1662, 29482]);
    });

    test('matched counts only the wanted tags among the first `top`', () => {
        const { PageTags } = load();
        const tags = PageTags.parse(SCRIPT);
        expect(PageTags.matched(tags, [3964, 29482], 3).map(t => t.name)).toEqual(['Pixel Graphics']);
        expect(PageTags.matched(tags, [3964, 29482], 5).map(t => t.name)).toEqual(['Pixel Graphics', 'Souls-like']);
        expect(PageTags.matched(tags, [1662], 2).length).toBe(0);
        expect(PageTags.matched(tags, [], 5).length).toBe(0);
    });
});

test.describe('Classic DQ — TagVerdict (unit)', () => {
    function verdict({ high = true, ids = [3964], top = 3 } = {}) {
        const ILAP = load();
        const reads = { page: 0 };
        const v = new ILAP.Explore.TagVerdict({
            readOptions: async () => ({ high, ids, top }),
            pageTags: () => { reads.page++; return ILAP.PageTags.parse(SCRIPT); },
            matched: ILAP.PageTags.matched,
        });
        return { v, reads };
    }

    test('a missing collaborator refuses construction, naming it', () => {
        const ILAP = load();
        for (const name of ['readOptions', 'pageTags', 'matched']) {
            const deps = { readOptions: async () => ({}), pageTags: () => [], matched: () => [] };
            delete deps[name];
            expect(() => new ILAP.Explore.TagVerdict(deps)).toThrow(`needs deps.${name}`);
        }
    });

    test('on HIGH a picked tag among the first `top` names the game', async () => {
        const { v } = verdict();
        expect((await v.tagsOf('413150')).map(t => t.name)).toEqual(['Pixel Graphics']);
    });

    test('below HIGH, or with no tags picked, no game counts and the page is not read', async () => {
        for (const opts of [{ high: false }, { ids: [] }]) {
            const { v, reads } = verdict(opts);
            expect((await v.tagsOf('413150')).length).toBe(0);
            expect(reads.page).toBe(0);
        }
    });

    test('a picked tag past `top` does not count', async () => {
        const { v } = verdict({ ids: [29482], top: 3 });
        expect((await v.tagsOf('413150')).length).toBe(0);
    });
});
