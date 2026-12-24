// SPDX-License-Identifier: GPL-3.0-or-later
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// The Tags tab's games on a store page as Node units: which games count for
// the picked tags (src/manual-ignore/tag-games.js), the Steam read under it
// (src/steam-net.js fetchTopTags) and the tags the build offers
// (src/tag-catalog.js, data/steam-tags.json). The scan that marks and queues them is AiBrowse's
// (ai-browse.unit.spec.js).

const SRC = path.join(__dirname, '..', '..', 'src');
function load(files, extra) {
    const sandbox = Object.assign({ window: { ILAP: { ManualIgnore: {} } } }, extra);
    vm.createContext(sandbox);
    for (const f of files) vm.runInContext(fs.readFileSync(path.join(SRC, f), 'utf8'), sandbox);
    return sandbox.window.ILAP;
}

// A Steam that knows each game's top tags (`tops`: appid → [tag id]) and
// counts its reads. `fail`: how many reads fail first.
// `clock`: { now } in place of the real time (only Date.now is read).
function lookup({ tops = {}, fail = 0, batch = 100, clock } = {}) {
    const { TagLookup } = load(['manual-ignore/tag-games.js'], clock ? { Date: { now: () => clock.now } } : {}).ManualIgnore;
    const calls = { reads: [], paced: 0 };
    const l = new TagLookup({
        fetchTop: async (appids) => {
            calls.reads.push({ appids: appids.slice() });
            if (fail > 0) { fail -= 1; return null; }
            return new Map(appids.filter(a => tops[a]).map(a => [a, tops[a].slice()]));
        },
        pace: async () => { calls.paced += 1; },
        active: () => calls.active !== false,
        batch,
    });
    return { l, calls };
}

// What the Tags tab asks: a read of the games, then which of them count.
async function match(l, appids, tagIds, top) {
    await l.read(appids);
    return l.known(appids, tagIds, top);
}

const SOULS = 29482;
const PIXEL = 3964;

test.describe('ManualIgnore — games of the picked Steam tags (unit)', () => {
    test('a game counts for a picked tag among its first `top`, with the highest of them', async () => {
        const { l, calls } = lookup({ tops: {
            10: [SOULS, 19, 21], 20: [1, 2, 3, PIXEL], 30: [PIXEL, SOULS, 4], 40: [5],
        } });
        const m = await match(l, ['10', '20', '30', '40'], [PIXEL, SOULS], 3);
        expect(Array.from(m)).toEqual([['10', SOULS], ['30', PIXEL]]);
        expect(calls.reads).toEqual([{ appids: ['10', '20', '30', '40'] }]);
        expect(calls.paced).toBe(1);
    });

    test('place answers where a tag stands among the game\'s tags from 1, 0 for none or an unread game', async () => {
        const { l } = lookup({ tops: { 10: [1, SOULS, PIXEL] } });
        await match(l, ['10'], [SOULS], 3);
        expect(l.place('10', SOULS)).toBe(2);
        expect(l.place(10, String(PIXEL))).toBe(3);
        expect(l.place('10', 99)).toBe(0);
        expect(l.place('20', SOULS)).toBe(0);
    });

    test('a new depth counts deeper or shallower tags with no new read', async () => {
        const { l, calls } = lookup({ tops: { 10: [1, 2, 3, PIXEL], 20: [SOULS] } });
        expect(Array.from(await match(l, ['10', '20'], [PIXEL], 3))).toEqual([]);
        expect(Array.from(await match(l, ['10', '20'], [PIXEL], 4))).toEqual([['10', PIXEL]]);
        expect(Array.from(await match(l, ['10', '20'], [SOULS, PIXEL], 1))).toEqual([['20', SOULS]]);
        expect(calls.reads).toHaveLength(1);
    });

    test('a game is read once per page: the next ask, a new pick or a grown page reads only what it lacks', async () => {
        const { l, calls } = lookup({ tops: { 10: [SOULS], 20: [PIXEL], 30: [PIXEL] } });
        await match(l, ['10', '20'], [SOULS], 3);
        expect(Array.from(await match(l, ['10', '20'], [PIXEL], 3))).toEqual([['20', PIXEL]]);
        await match(l, ['10', '20', '30', '30'], [PIXEL], 3);
        expect(calls.reads.map(r => r.appids)).toEqual([['10', '20'], ['30']]);
        // A game Steam left out of its answer is not asked about again.
        await match(l, ['99'], [PIXEL], 3);
        await match(l, ['99'], [PIXEL], 3);
        expect(calls.reads).toHaveLength(3);
    });

    test('no tag picked counts nothing, and a link that names no game reads nothing', async () => {
        const { l, calls } = lookup({ tops: { 10: [SOULS] } });
        expect((await match(l, ['10'], [], 3)).size).toBe(0);
        calls.reads.length = 0;
        expect(l.lacks(['x1', ''])).toBe(false);
        expect((await match(l, ['x1', ''], [PIXEL], 3)).size).toBe(0);
        expect(calls.reads).toEqual([]);
    });

    test('lacks a game not read yet, and nothing while a failed read waits out its minute', async () => {
        const clock = { now: 1e12 };
        const { l } = lookup({ fail: 1, tops: { 10: [SOULS] }, clock });
        expect(l.lacks(['10'])).toBe(true);
        await l.read(['10']);
        expect(l.lacks(['10'])).toBe(false);
        clock.now += 60000;
        expect(l.lacks(['10'])).toBe(true);
        await l.read(['10']);
        expect(l.lacks(['10'])).toBe(false);
    });

    test('a big page is read in batches, one paced read each', async () => {
        const ids = Array.from({ length: 5 }, (_, i) => String(100 + i));
        const { l, calls } = lookup({ batch: 2, tops: { 104: [PIXEL] } });
        expect(Array.from(await match(l, ids, [PIXEL], 3))).toEqual([['104', PIXEL]]);
        expect(calls.reads.map(r => r.appids)).toEqual([['100', '101'], ['102', '103'], ['104']]);
        expect(calls.paced).toBe(3);
    });

    test('a failed read counts nothing, waits a minute, then the games are read again', async () => {
        const clock = { now: 1e12 };
        const { l, calls } = lookup({ fail: 1, tops: { 10: [SOULS] }, clock });
        expect((await match(l, ['10'], [SOULS], 3)).size).toBe(0);
        clock.now += 59999;
        expect((await match(l, ['10'], [SOULS], 3)).size).toBe(0);
        expect(calls.reads).toHaveLength(1);
        clock.now += 1;
        expect(Array.from(await match(l, ['10'], [SOULS], 3))).toEqual([['10', SOULS]]);
        expect(calls.reads).toHaveLength(2);
    });

    test('known answers from the reads made so far and reads nothing', async () => {
        const { l, calls } = lookup({ tops: { 10: [SOULS], 20: [SOULS] } });
        expect(l.known(['10', '20'], [SOULS], 3).size).toBe(0);
        await match(l, ['10'], [SOULS], 3);
        expect(Array.from(l.known(['10', '20'], [SOULS], 3))).toEqual([['10', SOULS]]);
        expect(calls.reads).toHaveLength(1);
    });

    test('a big page stops between batches once the reads are no longer wanted, and reads the rest later', async () => {
        const ids = ['100', '101', '102', '103'];
        const { l, calls } = lookup({ batch: 2, tops: { 103: [PIXEL] } });
        const firstRead = l.d.fetchTop;
        l.d.fetchTop = async (appids) => { calls.active = false; return firstRead(appids); };
        expect((await match(l, ids, [PIXEL], 3)).size).toBe(0);
        expect(calls.reads.map(r => r.appids)).toEqual([['100', '101']]);
        calls.active = true;
        l.d.fetchTop = firstRead;
        expect(Array.from(await match(l, ids, [PIXEL], 3))).toEqual([['103', PIXEL]]);
        expect(calls.reads.map(r => r.appids)).toEqual([['100', '101'], ['102', '103']]);
    });

    test('asks made together share one read', async () => {
        const { l, calls } = lookup({ tops: { 10: [SOULS] } });
        const [a, b] = await Promise.all([match(l, ['10'], [SOULS], 3), match(l, ['10'], [SOULS], 3)]);
        expect(a.get('10')).toBe(SOULS);
        expect(b.get('10')).toBe(SOULS);
        expect(calls.reads).toHaveLength(1);
    });

    test('a missing hook fails at construction', () => {
        const { TagLookup } = load(['manual-ignore/tag-games.js']).ManualIgnore;
        const ok = { fetchTop: async () => new Map(), pace: async () => {}, active: () => true, batch: 100 };
        expect(() => new TagLookup(ok)).not.toThrow();
        for (const drop of ['fetchTop', 'pace', 'active', 'batch']) {
            const deps = Object.assign({}, ok);
            delete deps[drop];
            expect(() => new TagLookup(deps)).toThrow(new RegExp(drop));
        }
    });
});

test.describe('Steam tags — the reads (unit)', () => {
    function net(answer) {
        const urls = [];
        const ILAP = load(['steam-net.js'], {
            fetch: async (url) => { urls.push(url); return answer; },
            AbortController, setTimeout: () => 0, clearTimeout: () => {},
        });
        return { SteamNet: ILAP.SteamNet, urls };
    }
    const reply = (body, ok = true) => ({ ok, json: async () => body });

    test('fetchTopTags asks GetItems for the games and keeps each one\'s top tags by votes', async () => {
        const { SteamNet, urls } = net(reply({ response: { store_items: [
            { appid: 10, tags: [{ tagid: 1, weight: 50 }, { tagid: SOULS, weight: 900 }, { tagid: 2, weight: 100 }, { tagid: 3, weight: 80 }] },
            { appid: 20 },
            { appid: 'x', tags: [{ tagid: PIXEL, weight: 1 }] },
        ] } }));
        const top = await SteamNet.fetchTopTags(['10', '20'], 3, 'DE');
        expect(Array.from(top)).toEqual([['10', [SOULS, 2, 3]], ['20', []]]);
        const input = JSON.parse(decodeURIComponent(urls[0].split('input_json=')[1]));
        expect(input).toEqual({
            ids: [{ appid: 10 }, { appid: 20 }],
            context: { language: 'english', country_code: 'DE' },
            data_request: { include_tag_count: 3 },
        });
    });

    test('fetchTopTags answers null for a failed or odd reply', async () => {
        expect(await net(reply({}, false)).SteamNet.fetchTopTags(['10'], 3)).toBe(null);
        expect(await net(reply({ response: {} })).SteamNet.fetchTopTags(['10'], 3)).toBe(null);
        expect(await net(reply(null)).SteamNet.fetchTopTags(['10'], 3)).toBe(null);
    });

    // Steam's 429 asks for less of everything. The Tags tab's read hands it
    // to the shared penalty through this hook (manual-ignore/main.js).
    const limited = (retryAfter) => ({ ok: false, status: 429,
        headers: { get: (h) => (h === 'Retry-After' ? retryAfter : null) } });

    test('a 429 on fetchTopTags tells the hook its Retry-After in ms, 0 with none, and answers null', async () => {
        const told = [];
        const onRateLimited = async (ms) => { told.push(ms); };
        expect(await net(limited('7')).SteamNet.fetchTopTags(['10'], 3, 'US', { onRateLimited })).toBe(null);
        expect(await net(limited(null)).SteamNet.fetchTopTags(['10'], 3, 'US', { onRateLimited })).toBe(null);
        expect(told).toEqual([7000, 0]);
        // Any other refusal leaves the hook alone.
        expect(await net({ ok: false, status: 500, headers: { get: () => '7' } })
            .SteamNet.fetchTopTags(['10'], 3, 'US', { onRateLimited })).toBe(null);
        expect(told).toEqual([7000, 0]);
        // With no hook a 429 is a plain failed read.
        expect(await net(limited('7')).SteamNet.fetchTopTags(['10'], 3)).toBe(null);
    });

    test('fetchTopTags answers only once the 429 hook has finished', async () => {
        let release;
        const onRateLimited = () => new Promise(resolve => { release = resolve; });
        let answered = false;
        const read = net(limited('3')).SteamNet.fetchTopTags(['10'], 3, 'US', { onRateLimited })
            .then((v) => { answered = true; return v; });
        await new Promise(resolve => setImmediate(resolve));
        expect(answered).toBe(false);
        release();
        expect(await read).toBe(null);
        expect(answered).toBe(true);
    });

    test('the account read gives the tags excluded in the store preferences, by id with their names', async () => {
        const body = {
            rgIgnoredApps: {}, rgWishlist: [], rgOwnedApps: [],
            rgExcludedTags: [{ tagid: SOULS, name: 'Souls-like', timestamp_added: 1 }, 4085, { tagid: 'x' }, { name: 'Odd' }, null],
        };
        const map = await net(reply(body)).SteamNet.fetchIgnoredAppsStrict();
        expect(Array.from(map.excludedTags)).toEqual([[SOULS, 'Souls-like'], [4085, '']]);
        const none = await net(reply({ rgIgnoredApps: {} })).SteamNet.fetchIgnoredAppsStrict();
        expect(none.excludedTags.size).toBe(0);
    });
});

test.describe('Steam tags — the catalog (unit)', () => {
    const DATA = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'data', 'steam-tags.json'), 'utf8'));
    function catalog(data = DATA) {
        const ILAP = load(['tag-catalog.js']);
        ILAP.TagCatalog.setData(data);
        return ILAP.TagCatalog;
    }

    test('names each tag as Steam does in the panel language, English where Steam has none', () => {
        const c = catalog();
        expect(c.name(SOULS, 'en')).toBe('Souls-like');
        expect(c.name(PIXEL, 'ru')).toBe('Пиксельная графика');
        expect(c.name(String(PIXEL), 'sr')).toBe('Pixel Graphics');
        expect(c.name(1, 'en')).toBe('');
        expect(c.has(SOULS)).toBe(true);
        expect(c.has(1)).toBe(false);
    });

    test('the shipped file names every tag in every panel language but Serbian', () => {
        const { i18n } = load(['i18n.js']);
        expect(DATA.ids.length).toBeGreaterThan(300);
        expect(new Set(DATA.ids).size).toBe(DATA.ids.length);
        for (const { code } of i18n.getLanguages()) {
            if (code === 'sr') {
                expect(DATA.names[code]).toBeUndefined();
                continue;
            }
            expect(DATA.names[code], code).toHaveLength(DATA.ids.length);
            expect(DATA.names[code].every(n => typeof n === 'string' && n.trim()), code).toBe(true);
        }
    });

    test('search finds a tag by its name in the panel language or in English, with no case, accents or dashes', () => {
        const c = catalog();
        expect(c.search('soulslike', 'en', 8)[0]).toBe(SOULS);
        expect(c.search('пиксел', 'ru', 8)).toContain(PIXEL);
        expect(c.search('Pixel Graphics', 'ru', 8)[0]).toBe(PIXEL);
        expect(c.search('grafica pixelata', 'ro', 8)).toContain(PIXEL);
        expect(c.search('  ', 'en', 8)).toEqual([]);
        expect(c.search('act', 'en', 5)).toHaveLength(5);
    });

    test('a search of one or two letters matches a whole name only, except in Chinese, Japanese and Korean', () => {
        const c = catalog({
            ids: [1, 2, 3],
            names: { en: ['2D', '2D Platformer', 'Action'], 'zh-CN': ['2D', '2D 平台', '动作'] },
        });
        expect(c.search('2d', 'en', 8)).toEqual([1]);
        expect(c.search('a', 'en', 8)).toEqual([]);
        expect(c.search('动', 'zh-CN', 8)).toEqual([3]);
    });

    test('a name that starts with the search comes before one that only has it', () => {
        const c = catalog({ ids: [1, 2], names: { en: ['Space Pixel', 'Pixel Art'] } });
        expect(c.search('pixel', 'en', 8)).toEqual([2, 1]);
    });

    test('the account names a tag the file does not list, and never renames one it lists', () => {
        const c = catalog();
        c.remember(999999, 'Rare tag');
        c.remember(SOULS, 'Other');
        c.remember(0, 'Zero');
        expect(c.name(999999, 'en')).toBe('Rare tag');
        expect(c.name(SOULS, 'en')).toBe('Souls-like');
        expect(c.name(0, 'en')).toBe('');
        expect(c.has(999999)).toBe(false);
    });

    test('a malformed file leaves no tags', () => {
        for (const bad of [null, {}, { ids: [1] }, { ids: 'x', names: { en: [] } }]) {
            const c = catalog(bad);
            expect(c.has(SOULS)).toBe(false);
            expect(c.search('souls', 'en', 8)).toEqual([]);
        }
    });
});
