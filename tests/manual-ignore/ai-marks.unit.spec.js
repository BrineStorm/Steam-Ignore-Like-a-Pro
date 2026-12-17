// SPDX-License-Identifier: GPL-3.0-or-later
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// The config is headed for the login setup, and a CI runner has no display.
test.use({ headless: true });

// AiMarks (src/manual-ignore/ai-marks.js) as Node units over a hand-rolled fake
// DOM: how a scan finds each AI game's row, and what that costs on a long list.
// The marks themselves are ai-flag.spec's, in a browser.

function loadAiMarks() {
    const body = { tag: 'body' };
    const sandbox = { window: { ILAP: { ManualIgnore: {} } }, document: { body }, queueMicrotask };
    vm.createContext(sandbox);
    for (const file of ['mark-dom.js', 'ai-marks.js']) {
        vm.runInContext(fs.readFileSync(
            path.join(__dirname, '..', '..', 'src', 'manual-ignore', file), 'utf8'), sandbox);
    }
    return { AiMarks: sandbox.window.ILAP.ManualIgnore.AiMarks, body };
}

const link = (appid) => ({ getAttribute: (n) => (n === 'href' ? `https://store.steampowered.com/app/${appid}/` : null) });

// A node whose `/app/` links are `links`, counting how often they are asked for.
function node(parentElement, links) {
    const n = { parentElement, calls: 0 };
    n.querySelectorAll = (sel) => {
        if (sel !== 'a[href*="/app/"]') throw new Error('unexpected selector ' + sel);
        n.calls += 1;
        return links;
    };
    return n;
}

// A search page's shape: one result list, a row per game with its capsule and a
// text link to the same game.
function searchPage(body, n) {
    const all = [];
    const list = node(body, all);
    const rows = [];
    for (let i = 0; i < n; i++) {
        const appid = String(1000 + i);
        const own = [link(appid), link(appid)];
        all.push(...own);
        const row = node(list, own);
        rows.push({ appid, row, host: node(row, [own[0]]) });
    }
    return { list, rows };
}

const marksWith = (AiMarks) => new AiMarks({ findContainer() {}, coverOf() {}, popoverOf() { return null; } }, { watch() {}, hide() {} });

test.describe('The marks\' classes check what they are given (unit)', () => {
    // A wiring slip fails at boot, not at the first mark.
    test('AiMarks, and ui.js: DuplicateDetector, SteamFlagTint, FloatTip', () => {
        const { AiMarks } = loadAiMarks();
        const strategies = { findContainer() {}, coverOf() {}, popoverOf() {} };
        const tips = { watch() {}, hide() {} };
        expect(() => new AiMarks(strategies, tips)).not.toThrow();
        expect(() => new AiMarks(undefined, tips)).toThrow(/AiMarks needs strategies/);
        expect(() => new AiMarks({ findContainer() {} }, tips)).toThrow(/AiMarks needs strategies/);
        expect(() => new AiMarks({ findContainer() {}, coverOf() {} }, tips)).toThrow(/AiMarks needs strategies/);
        expect(() => new AiMarks(strategies)).toThrow(/AiMarks needs tips/);

        const sandbox = { window: { ILAP: { ManualIgnore: {}, Sanitizer: {}, t: () => '' } } };
        vm.createContext(sandbox);
        for (const file of ['mark-dom.js', 'ui.js']) {
            vm.runInContext(fs.readFileSync(
                path.join(__dirname, '..', '..', 'src', 'manual-ignore', file), 'utf8'), sandbox);
        }
        const MI = sandbox.window.ILAP.ManualIgnore;
        expect(() => new MI.DuplicateDetector({ hasBadgeInAncestors() {} })).not.toThrow();
        expect(() => new MI.DuplicateDetector()).toThrow(/DuplicateDetector needs a scanner/);
        expect(() => new MI.SteamFlagTint(tips)).not.toThrow();
        expect(() => new MI.SteamFlagTint({ watch() {} })).toThrow(/SteamFlagTint needs tips/);
        expect(() => new MI.FloatTip({ getIconUrl() {} })).not.toThrow();
        expect(() => new MI.FloatTip()).toThrow(/FloatTip needs resources/);
    });
});

test.describe('AiMarks — the row of a game (unit)', () => {
    test('one scan reads the result list once, however many games are in it', () => {
        const { AiMarks, body } = loadAiMarks();
        const { list, rows } = searchPage(body, 200);
        const marks = marksWith(AiMarks);
        for (const r of rows) expect(marks._rowOf(r.host, r.appid)).toBe(r.row);
        expect(list.calls).toBe(1);
    });

    test('the next scan reads it again: the page may have changed since', async () => {
        const { AiMarks, body } = loadAiMarks();
        const { list, rows } = searchPage(body, 3);
        const marks = marksWith(AiMarks);
        marks._rowOf(rows[0].host, rows[0].appid);
        await new Promise(r => setTimeout(r, 0));
        marks._rowOf(rows[1].host, rows[1].appid);
        expect(list.calls).toBe(2);
    });

    test('a block whose links all go to the game is its row, one with another game is not', () => {
        const { AiMarks, body } = loadAiMarks();
        const marks = marksWith(AiMarks);
        // A curator review: the capsule and a text link over the whole review.
        const review = node(body, [link('7'), link('7')]);
        const capsule = node(review, [link('7')]);
        expect(marks._rowOf(capsule, '7')).toBe(review);
        // The same block asked for another game in the same run: not its row.
        const stray = node(review, []);
        expect(marks._rowOf(stray, '8')).toBe(null);
    });
});

// The marks on a capsule in a blank Chromium page: the two scripts and a
// capsule of ours, no extension, no Steam.
test.describe('AiMarks.tag on a capsule (unit, in a page)', () => {
    const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

    async function capsulePage(page) {
        await page.setContent(`<div id="list"><div class="row">
            <a class="cap" data-ds-appid="111" href="https://store.steampowered.com/app/111/" style="display:block;position:relative;width:184px;height:69px">
                <img src="${PNG}" style="width:184px;height:69px"></a></div></div>`);
        await page.evaluate(() => {
            window.ILAP = { ManualIgnore: {}, t: () => '', i18n: { getLang: () => 'en' } };
        });
        for (const file of ['mark-dom.js', 'ai-marks.js']) {
            await page.addScriptTag({ content: fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'manual-ignore', file), 'utf8') });
        }
        await page.evaluate(() => {
            window.marks = new window.ILAP.ManualIgnore.AiMarks({
                findContainer: (l) => ({ element: l }), coverOf: (h) => h, popoverOf: () => null,
            }, { watch() {}, hide() {} });
            window.link = document.querySelector('a.cap');
            window.state = () => ({
                flags: document.querySelectorAll('.ilap-ai-flagbox[data-ilap-appid="111"]').length,
                blurred: document.querySelectorAll('[data-ilap-ai-blur="111"]').length,
                other: document.querySelectorAll('[data-ilap-ai-blur="222"].ilap-ai-blur').length,
            });
        });
    }

    test('a scan that no longer asks for the flag and the blur takes them off at once', async ({ page }) => {
        // A game the AI tab flagged and blurred before its tag read passed it to the Tags tab's High.
        await capsulePage(page);
        expect(await page.evaluate(() => { window.marks.tag(window.link, '111', true, 'ai', true); return window.state(); }))
            .toEqual({ flags: 1, blurred: 1, other: 0 });
        expect(await page.evaluate(() => { window.marks.tag(window.link, '111', true, 'ai', true); return window.state(); }))
            .toEqual({ flags: 1, blurred: 1, other: 0 });
        expect(await page.evaluate(() => { window.marks.tag(window.link, '111', false, 'tag:1', false); return window.state(); }))
            .toEqual({ flags: 0, blurred: 0, other: 0 });
    });

    test('a capsule React stripped of its blur is blurred again, though its trailer still is', async ({ page }) => {
        await capsulePage(page);
        expect(await page.evaluate(() => {
            // The top carousel of a tag page: the trailer's pane beside the capsule.
            const row = document.querySelector('.row');
            row.className = 'VideoRow';
            row.parentElement.className = 'contenthubmaincarousel';
            row.insertAdjacentHTML('afterbegin', '<div class="AppVideoCtn"><div class="box"><video style="width:300px;height:150px"></video></div></div>');
            const img = document.querySelector('a.cap img');
            const blurred = () => [document.querySelector('.box'), img].map(el => el.classList.contains('ilap-ai-blur'));
            window.marks.tag(window.link, '111', true, 'ai', true);
            const first = blurred();
            img.removeAttribute('class');
            const stripped = blurred();
            window.marks.tag(window.link, '111', true, 'ai', true);
            return [first, stripped, blurred()];
        })).toEqual([[true, true], [true, false], [true, true]]);
    });

    // Steam's carousel may put the trailer in after the capsule has its mark.
    test('a trailer that comes in after its capsule is blurred on the next pass, the AI blur and the badge\'s', async ({ page }) => {
        await capsulePage(page);
        await page.addScriptTag({ content: fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'manual-ignore', 'ui.js'), 'utf8') });
        expect(await page.evaluate(() => {
            const row = document.querySelector('.row');
            row.className = 'VideoRow';
            row.parentElement.className = 'contenthubmaincarousel';
            row.insertAdjacentHTML('afterbegin', '<div class="AppVideoCtn"></div>');
            const MI = window.ILAP.ManualIgnore;
            let mask = true;
            const renderer = new MI.BadgeRenderer({
                strategies: { findContainer: (l) => ({ element: l, type: 'hero' }) },
                detector: new MI.DuplicateDetector({ hasBadgeInAncestors: () => false }),
                classes: { HERO: 'hero', GRID: 'grid' }, tips: { watch() {} },
                maskConfig: { isEnabled: () => mask }, aiMarks: window.marks,
            });
            const pass = () => {
                renderer.render(window.link, '111', 0);
                window.marks.tag(window.link, '111', true, 'ai', false);
            };
            pass();
            document.querySelector('.AppVideoCtn').innerHTML = '<div class="box"><video style="width:300px;height:150px"></video></div>';
            const blurs = () => ['ilap-ignored-blur', 'ilap-ai-blur'].map(c => document.querySelector('.box').classList.contains(c));
            const late = blurs();
            mask = false;
            pass();
            const off = blurs();
            mask = true;
            pass();
            return [late, off, blurs(), document.querySelectorAll('.ilap-ignored-overlay').length];
        })).toEqual([[false, false], [false, true], [true, true], 1]);
    });

    test('a flag with no blur keeps the flag and sharpens the cover, and another game\'s blur in the capsule stays', async ({ page }) => {
        await capsulePage(page);
        expect(await page.evaluate(() => {
            window.marks.tag(window.link, '111', true, 'ai', true);
            const other = document.createElement('span');
            other.className = 'ilap-ai-blur';
            other.dataset.ilapAiBlur = '222';
            window.link.appendChild(other);
            window.marks.tag(window.link, '111', false, 'ai', true);
            return window.state();
        })).toEqual({ flags: 1, blurred: 0, other: 1 });
    });
});
