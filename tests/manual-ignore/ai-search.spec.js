// SPDX-License-Identifier: GPL-3.0-or-later
const fs = require('fs');
const path = require('path');
const { test, expect } = require('../_fixtures.js');
const { setExtensionStorage, getExtensionStorage, clearExtensionStorage } = require('../_extension.js');

// "Narrow by AI usage" on Steam's search page (src/ai-search.js). The page is
// our own at the search's address, with the column and the rows as Steam
// serves them, so nothing depends on what Steam lists today. That the column
// is still Steam's is the canary's. Which row counts is ai-search.unit.spec's.

const DATA = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'data', 'presets.json'), 'utf8'));
const KEPT = new Set([...DATA.aikeep.translation, ...DATA.aikeep.ingame, ...DATA.airemoved].map(Number));
const AI = Object.values(DATA.ai).flat().map(Number).filter(a => !KEPT.has(a) && !(a in DATA.aidemos));
const ALL = new Set(Object.values(DATA.ai).flat().map(Number));
const TRANSLATED = DATA.aikeep.translation.map(Number)
    .find(a => ALL.has(a) && !DATA.aikeep.ingame.includes(a) && !DATA.airemoved.includes(a));
const REMOVED = DATA.airemoved.map(Number)
    .find(a => ALL.has(a) && !DATA.aikeep.translation.includes(a) && !DATA.aikeep.ingame.includes(a));
const PLAIN = 620;

const row = (appid) => `<a class="search_result_row" data-ds-appid="${appid}"
    href="https://store.steampowered.com/app/${appid}/G/"><span class="title">Game ${appid}</span></a>`;
const PAGE = `<!doctype html><html><head><title>Search</title><style>.search_result_row{display:block;height:45px}</style></head><body>
    <div id="additional_search_options" style="width:308px">
        <div class="block" data-collapse-name="price"><div class="block_header">Price</div></div>
        <div class="block" id="client_filter" data-collapse-name="client_filter"><div class="block_header">Preferences</div></div>
        <div class="block" data-collapse-name="tags"><div class="block_header">Tags</div></div>
    </div>
    <div id="search_results"><div id="search_resultsRows">${[AI[0], PLAIN, TRANSLATED].map(row).join('')}</div></div>
    </body></html>`;

const K = { level: 'ilap_ai_level', hide: 'ilap_ai_search_hide', folded: 'ilap_ai_search_collapsed', translation: 'ilap_ai_keep_translation', removed: 'ilap_ai_keep_removed' };

async function open(page, context, stored = {}, html = PAGE) {
    await clearExtensionStorage(context);
    await setExtensionStorage(context, { ilap_surface_mode: 'popup', ...stored });
    await context.route(url => url.hostname === 'store.steampowered.com' && url.pathname.startsWith('/search'),
        r => r.fulfill({ contentType: 'text/html', body: html }));
    await page.goto('https://store.steampowered.com/search/?term=x');
    await expect(page.locator('#ilap-ai-search')).toHaveClass(/\bshown\b/);
}

const box = (page, id) => page.locator(`#ilap-ai-search [data-box="${id}"]`);
const shown = (page) => page.evaluate(() => [...document.querySelectorAll('a.search_result_row')]
    .filter(r => r.offsetParent).map(r => Number(r.dataset.dsAppid)));

test.afterEach(async ({ context }) => { await clearExtensionStorage(context); });

test.describe('Search page — Narrow by AI usage', () => {
    test('stands under the preferences block, under the price with none', async ({ page, context }) => {
        await open(page, context);
        expect(await page.evaluate(() => document.getElementById('ilap-ai-search').previousElementSibling.id)).toBe('client_filter');
        await context.unrouteAll();
        await open(page, context, {}, PAGE.replace(/<div class="block" id="client_filter".*\n/, ''));
        expect(await page.evaluate(() => document.getElementById('ilap-ai-search').previousElementSibling.dataset.collapseName)).toBe('price');
    });

    test('hides AI games at once, the ones that load later too, and shows them again', async ({ page, context }) => {
        await open(page, context);
        expect(await shown(page)).toEqual([AI[0], PLAIN, TRANSLATED]);
        await page.evaluate(() => { window.scrolls = 0; document.addEventListener('scroll', () => { window.scrolls += 1; }); });
        await box(page, 'hide').click();
        await expect(box(page, 'hide')).toHaveAttribute('aria-checked', 'true');
        await expect.poll(() => shown(page)).toEqual([PLAIN]);
        // Steam's loader listens to the document's scroll: it is told to look again.
        await expect.poll(() => page.evaluate(() => window.scrolls)).toBeGreaterThan(0);

        await page.evaluate((html) => document.getElementById('search_resultsRows').insertAdjacentHTML('beforeend', html), row(AI[1]) + row(440));
        await expect.poll(() => shown(page)).toEqual([PLAIN, 440]);

        // A box of the AI tab changes which games count, with no reload.
        await box(page, 'translation').click();
        await expect.poll(() => shown(page)).toEqual([PLAIN, TRANSLATED, 440]);
        expect(await getExtensionStorage(context, [K.hide, K.translation])).toEqual({ [K.hide]: true, [K.translation]: true });

        await box(page, 'hide').click();
        await expect.poll(() => shown(page)).toEqual([AI[0], PLAIN, TRANSLATED, AI[1], 440]);
    });

    test('wishlisted and owned AI games stay, by Steam\'s marks on their rows', async ({ page, context }) => {
        const marked = (appid, mark) => row(appid).replace('search_result_row', 'search_result_row ds_flagged ' + mark);
        await open(page, context, { [K.hide]: true }, PAGE.replace('<div id="search_resultsRows">',
            '<div id="search_resultsRows">' + marked(AI[1], 'ds_wishlist') + marked(AI[2], 'ds_owned') + marked(AI[3], 'ds_incart') + marked(AI[4], 'ds_ignored')));
        await expect.poll(() => shown(page)).toEqual([AI[1], AI[2], AI[3], PLAIN]);
        // Steam marks a row after it loads, and as the user wishlists the game.
        const mark = (on) => page.evaluate((o) => document.querySelector(`a[data-ds-appid="${o.appid}"]`).classList.toggle('ds_wishlist', o.on), { appid: AI[0], on });
        await mark(true);
        expect(await shown(page)).toEqual([AI[1], AI[2], AI[3], AI[0], PLAIN]);
        await mark(false);
        expect(await shown(page)).toEqual([AI[1], AI[2], AI[3], PLAIN]);
    });

    test('the demos of wishlisted and owned AI games stay, told by the page\'s one account read', async ({ page, context }) => {
        const demos = Object.entries(DATA.aidemos).map(([demo, game]) => ({ demo: Number(demo), game }))
            .filter(d => ALL.has(d.demo) && !KEPT.has(d.demo) && !KEPT.has(d.game)).slice(0, 5);
        const [wished, owned, other, wishedLate, otherLate] = demos;
        let reads = 0;
        await context.route('**/slow.png', r => setTimeout(() => r.abort(), 1500));
        await context.route('**/account/', r => r.fulfill({ contentType: 'text/html', body: 'ok' }));
        await context.route('**/dynamicstore/userdata/**', r => {
            reads += 1;
            return r.fulfill({ contentType: 'application/json', body: JSON.stringify({
                rgIgnoredApps: {}, rgOwnedApps: [owned.game], rgWishlist: [wished.game, wishedLate.game] }) });
        });
        // Steam links a demo's row to the demo's own page or to its game's.
        const toGame = (d) => row(d.demo).replace(`/app/${d.demo}/`, `/app/${d.game}/`);
        const add = (html) => page.evaluate((h) => document.getElementById('search_resultsRows').insertAdjacentHTML('beforeend', h), html);
        // The first three are asked about before the page has loaded: an image
        // keeps it loading. The ignored total's own poll is not due.
        await open(page, context, { [K.hide]: true, ilap_ignored_total_poll: Date.now() },
            PAGE.replace('</div></div>\n    </body>', toGame(wished) + row(owned.demo) + toGame(other)
                + '</div></div><img src="/slow.png"></body>'));
        await expect.poll(() => shown(page)).toEqual([PLAIN, wished.demo, owned.demo]);
        await add(row(wishedLate.demo) + row(otherLate.demo));
        await expect.poll(() => shown(page)).toEqual([PLAIN, wished.demo, owned.demo, wishedLate.demo]);
        expect(reads).toBe(1);
    });

    test('games that removed their AI disclosure go too, until their box is cleared', async ({ page, context }) => {
        await open(page, context, { [K.level]: 3 }, PAGE.replace('<div id="search_resultsRows">', '<div id="search_resultsRows">' + row(REMOVED)));
        await expect(box(page, 'removed')).toHaveAttribute('aria-checked', 'true');
        await expect.poll(() => shown(page)).toEqual([PLAIN]);
        await box(page, 'removed').click();
        await expect.poll(() => shown(page)).toEqual([REMOVED, PLAIN]);
        await expect(box(page, 'removed')).toHaveAttribute('aria-checked', 'false');
        expect(await getExtensionStorage(context, [K.removed])).toEqual({ [K.removed]: true });
    });

    test('Steam\'s loader is told to look again after a new search\'s AI games went, and only then', async ({ page, context }) => {
        // A search replaces the results' element, as Steam's does.
        const scripts = `<script>
            window.scrolls = 0;
            document.addEventListener('scroll', () => { window.scrolls += 1; });
            window.search = (rows) => {
                window.scrolls = 0;
                document.getElementById('search_results').innerHTML = '<div id="search_resultsRows">' + rows + '</div>';
            };
        </script></body>`;
        await open(page, context, { [K.hide]: true }, PAGE.replace('</body>', scripts));
        const scrolls = () => page.evaluate(() => window.scrolls);
        await expect.poll(scrolls).toBe(1);
        for (let i = 0; i < 2; i++) {
            await page.evaluate((rows) => window.search(rows), row(AI[1]) + row(AI[2]));
            await expect.poll(scrolls).toBe(1);
        }
        await page.evaluate((rows) => window.search(rows), row(PLAIN));
        await page.waitForTimeout(1000);
        expect(await scrolls()).toBe(0);
    });

    test('two clicks in a row on a box leave it as it was', async ({ page, context }) => {
        await open(page, context);
        await box(page, 'hide').dblclick();
        await expect.poll(() => getExtensionStorage(context, [K.hide])).toEqual({ [K.hide]: false });
        await expect(box(page, 'hide')).toHaveAttribute('aria-checked', 'false');
        // The box's state is the extension's own: one a script wrote counts for nothing.
        await page.evaluate(() => document.querySelector('#ilap-ai-search [data-box="hide"]').setAttribute('aria-checked', 'true'));
        await box(page, 'hide').click();
        await expect.poll(() => getExtensionStorage(context, [K.hide])).toEqual({ [K.hide]: true });
    });

    test('follows the AI tab, and a new level waits for its tick', async ({ page, context }) => {
        await open(page, context, { [K.level]: 1 });
        await setExtensionStorage(context, { [K.translation]: true });
        await expect(box(page, 'translation')).toHaveAttribute('aria-checked', 'true');

        const ok = page.locator('#ilap-ai-search #ai-level-ok');
        await page.locator('#ilap-ai-search .ai-level-tick[data-level="2"] .ai-level-name').click();
        expect((await getExtensionStorage(context, [K.level]))[K.level]).toBe(1);
        await ok.click();
        await expect.poll(async () => (await getExtensionStorage(context, [K.level]))[K.level]).toBe(2);
    });

    test('folding the block drops a level that has no tick', async ({ page, context }) => {
        await open(page, context, { [K.level]: 1 });
        const head = page.locator('#ilap-ai-search .ilap-ais-head');
        const slider = page.locator('#ilap-ai-search #ai-level');
        await page.locator('#ilap-ai-search .ai-level-tick[data-level="3"] .ai-level-name').click();
        await expect(slider).toHaveAttribute('aria-valuetext', 'High');
        await head.click();
        await expect(head).toHaveAttribute('aria-expanded', 'false');
        await head.click();
        await expect(head).toHaveAttribute('aria-expanded', 'true');
        await expect(slider).toHaveAttribute('aria-valuetext', 'Low');
        await expect(page.locator('#ilap-ai-search #ai-level-ok')).not.toHaveClass(/shown/);
        expect((await getExtensionStorage(context, [K.level]))[K.level]).toBe(1);
    });

    test('Max has the lists\' box in place of the two it fixes', async ({ page, context }) => {
        await open(page, context);
        await expect(box(page, 'drain')).toBeHidden();
        await expect(box(page, 'removed'), 'High\'s and Max\'s alone').toBeHidden();
        await page.locator('#ilap-ai-search .ai-level-tick[data-level="3"] .ai-level-name').click();
        await expect(box(page, 'removed')).toBeVisible();
        await page.locator('#ilap-ai-search .ai-level-tick[data-level="4"] .ai-level-name').click();
        await expect(box(page, 'drain')).toBeVisible();
        await expect(box(page, 'translation')).toBeHidden();
        await expect(box(page, 'ingame')).toBeHidden();
        await expect(box(page, 'removed')).toBeVisible();
    });

    test('the hiding box says what it spares in a tip half a second after the hover', async ({ page, context }) => {
        await open(page, context);
        await expect(box(page, 'hide')).toHaveText('Hide AI games');
        await expect(box(page, 'hide')).toHaveAttribute('aria-description', 'Except wishlist and library games');
        // The block slides in on load, which would move the box out from under the cursor.
        await page.locator('#ilap-ai-search').evaluate((el) =>
            Promise.all(el.getAnimations({ subtree: true }).filter((a) => a instanceof CSSTransition).map((a) => a.finished.catch(() => {}))));
        await box(page, 'hide').hover();
        const tip = page.locator('.ilap-tooltip-floating');
        await expect(tip).toHaveText('Except wishlist and library games');
        await expect(tip).toHaveCSS('transition-delay', /^0\.5s/);
        await expect(tip).toHaveCSS('opacity', '1');
    });

    test('keyboard: the header folds the block for good, Space ticks a box', async ({ page, context }) => {
        await open(page, context);
        // Out of sight on its first frame, it takes no focus yet.
        await expect(box(page, 'hide')).toBeVisible();
        await box(page, 'hide').focus();
        await expect(box(page, 'hide')).toBeFocused();
        await page.keyboard.press('Space');
        await expect(box(page, 'hide')).toHaveAttribute('aria-checked', 'true');
        const head = page.locator('#ilap-ai-search .ilap-ais-head');
        await head.focus();
        await page.keyboard.press('Enter');
        await expect(head).toHaveAttribute('aria-expanded', 'false');
        await expect(box(page, 'hide')).toBeHidden();
        await page.reload();
        await expect(head).toHaveAttribute('aria-expanded', 'false');
        await expect.poll(() => shown(page)).toEqual([PLAIN]);
    });

    test('keyboard: a held Space ticks a box once and scrolls nothing', async ({ page, context }) => {
        await open(page, context, {}, PAGE.replace('</body>', '<div style="height:3000px"></div></body>'));
        await expect(box(page, 'hide')).toBeVisible();
        await box(page, 'hide').focus();
        // A second down of a key that is down is a repeat.
        for (let i = 0; i < 6; i++) await page.keyboard.down('Space');
        await page.keyboard.up('Space');
        await page.waitForTimeout(300);
        await expect(box(page, 'hide')).toHaveAttribute('aria-checked', 'true');
        expect(await page.evaluate(() => window.scrollY)).toBe(0);
    });

    test('the hiding box pulses until the first click in the block, for good', async ({ page, context }) => {
        await open(page, context);
        const pulse = page.locator('#ilap-ai-search .ilap-ais-pulse');
        await expect(pulse).toHaveClass(/\bon\b/);
        await page.evaluate(() => document.querySelector('#ilap-ai-search .ilap-ais-head').click());
        await expect(pulse).toHaveClass(/\bon\b/);
        // Any place in it, a level's name in the slider's shadow root too.
        await page.locator('#ilap-ai-search .ai-level-tick[data-level="2"] .ai-level-name').click();
        await expect(pulse).not.toHaveClass(/\bon\b/);
        await expect(pulse).toHaveCSS('opacity', '0');
        await page.reload();
        await expect(page.locator('#ilap-ai-search')).toHaveClass(/\bshown\b/);
        await expect(pulse).not.toHaveClass(/\bon\b/);
    });

    for (const level of [3, 4]) {
        test(`at level ${level} the hiding box is ticked as the search opens, with no pulse, and a click clears it for good`, async ({ page, context }) => {
            await open(page, context, { [K.level]: level, [K.translation]: true, ilap_ai_max_drain: false });
            await expect(box(page, 'hide')).toHaveAttribute('aria-checked', 'true');
            await expect.poll(() => shown(page)).toEqual([PLAIN, TRANSLATED]);
            await expect(page.locator('#ilap-ai-search .ilap-ais-pulse')).not.toHaveClass(/\bon\b/);
            await box(page, 'hide').click();
            await expect.poll(() => shown(page)).toEqual([AI[0], PLAIN, TRANSLATED]);
            await page.reload();
            await expect(page.locator('#ilap-ai-search')).toHaveClass(/\bshown\b/);
            await expect(box(page, 'hide')).toHaveAttribute('aria-checked', 'false');
        });
    }

    test('applying High or Max in the block ticks the hiding box, one cleared before too', async ({ page, context }) => {
        await open(page, context, { [K.level]: 1, [K.hide]: false });
        await page.locator('#ilap-ai-search .ai-level-tick[data-level="3"] .ai-level-name').click();
        await expect(box(page, 'hide')).toHaveAttribute('aria-checked', 'false');
        await page.locator('#ilap-ai-search #ai-level-ok').click();
        await expect(box(page, 'hide')).toHaveAttribute('aria-checked', 'true');
        await expect.poll(() => shown(page)).toEqual([PLAIN, TRANSLATED]);
        await box(page, 'hide').click();
        await expect.poll(() => getExtensionStorage(context, [K.hide])).toEqual({ [K.hide]: false });
        await page.locator('#ilap-ai-search .ai-level-tick[data-level="4"] .ai-level-name').click();
        await page.locator('#ilap-ai-search #ai-level-ok').click();
        await expect.poll(() => getExtensionStorage(context, [K.level])).toEqual({ [K.level]: 4 });
        await expect(box(page, 'hide')).toHaveAttribute('aria-checked', 'true');
    });

    test('the icon stands at the header\'s right end, 16 pixels, and the header is no taller for it', async ({ page, context }) => {
        await open(page, context);
        const icon = page.locator('#ilap-ai-search .ilap-ais-icon');
        await expect(box(page, 'hide')).toBeVisible();
        const at = () => page.evaluate(() => {
            const head = document.querySelector('#ilap-ai-search .ilap-ais-head').getBoundingClientRect();
            const img = document.querySelector('#ilap-ai-search .ilap-ais-icon').getBoundingClientRect();
            return { w: img.width, h: img.height, right: head.right - img.right, head: head.height };
        });
        const on = await at();
        expect([on.w, on.h]).toEqual([16, 16]);
        expect(on.right).toBeLessThan(12);
        // Its tip stays in the window, the block at the window's right edge too,
        // under the extension's own launcher.
        await page.evaluate(() => { document.getElementById('additional_search_options').style.margin = '200px 0 0 calc(100vw - 330px)'; });
        await icon.hover();
        const tip = page.locator('.ilap-tooltip-floating');
        await expect(tip).toHaveClass(/\bshow\b/);
        expect(await tip.evaluate(el => {
            const r = el.getBoundingClientRect();
            return r.left >= 0 && r.right <= document.documentElement.clientWidth && el.scrollWidth <= el.clientWidth + 1;
        })).toBe(true);
        await icon.evaluate(el => { el.style.display = 'none'; });
        expect((await at()).head).toBe(on.head);
    });

    test('a script\'s click changes nothing', async ({ page, context }) => {
        await open(page, context);
        await page.evaluate(() => document.querySelector('#ilap-ai-search [data-box="hide"]').click());
        await page.waitForTimeout(300);
        await expect(box(page, 'hide')).toHaveAttribute('aria-checked', 'false');
        expect(await getExtensionStorage(context, [K.hide])).toEqual({});
    });

    test('the master switch takes the block away and shows every row, then puts both back', async ({ page, context }) => {
        await open(page, context, { [K.hide]: true });
        await expect.poll(() => shown(page)).toEqual([PLAIN]);
        await setExtensionStorage(context, { ilap_master_enabled: false });
        await expect(page.locator('#ilap-ai-search')).toHaveCount(0);
        await expect.poll(() => shown(page)).toEqual([AI[0], PLAIN, TRANSLATED]);
        await setExtensionStorage(context, { ilap_master_enabled: true });
        await expect(page.locator('#ilap-ai-search')).toHaveClass(/\bshown\b/);
        await expect.poll(() => shown(page)).toEqual([PLAIN]);
    });

    test('the block is in the page\'s language, whatever the panel\'s', async ({ page, context }) => {
        await open(page, context, { ilap_lang: 'ru' }, PAGE.replace('<html>', '<html lang="zh-cn">'));
        const block = page.locator('#ilap-ai-search');
        await expect(block).toHaveAttribute('lang', 'zh-CN');
        // Out of sight on its first frame, it has no text yet.
        await expect(box(page, 'hide')).toBeVisible();
        const words = await block.innerText();
        const ticks = await block.locator('.ai-level-ticks').innerText();
        expect(words + ticks).not.toMatch(/[\u0400-\u04ff]/);
        expect(ticks).toMatch(/[\u4e00-\u9fff]/);
        await setExtensionStorage(context, { ilap_lang: 'de' });
        await expect(block).toHaveAttribute('lang', 'zh-CN');
        expect(await block.innerText()).toBe(words);
    });

    test('on a page in a language we have no words in, the block follows the panel\'s', async ({ page, context }) => {
        await open(page, context, {}, PAGE.replace('<html>', '<html lang="da">'));
        const title = page.locator('#ilap-ai-search [data-key="ai_search_title"]');
        await expect(title).toHaveText('Narrow by AI usage');
        await setExtensionStorage(context, { ilap_lang: 'ru' });
        await expect(title).not.toHaveText('Narrow by AI usage');
        await expect(page.locator('#ilap-ai-search')).toHaveAttribute('lang', 'ru');
    });
});
