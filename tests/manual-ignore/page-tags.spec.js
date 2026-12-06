// SPDX-License-Identifier: GPL-3.0-or-later
const { test, expect } = require('../_fixtures.js');
const { waitForContentScript } = require('./_helpers');
const { interceptIgnoreApi } = require('../_steam-routes.js');
const { setExtensionStorage, clearExtensionStorage } = require('../_extension.js');

// A game page's own tags the Tags tab counts are ovals in Steam's tag row,
// tinted with the level's colour
// (src/manual-ignore/main.js paintPageTags, src/page-tags.js): a picked tag or
// one the account excludes, among the game's first `top` tags, on any level
// from Low. The page is our own on the store's origin, a game page by its
// path, its header reads signed in. The userdata read is stubbed.

const SOULS = 29482;
const ANIME = 4085;
const PIXEL = 3964;
const ACTION = 19;
// By votes: Action, Souls-like, Anime, Pixel Graphics. The default depth is 3,
// the tests pick Souls-like and Pixel Graphics (PICKED), the account excludes Anime.
const TAGS = [[ACTION, 'Action'], [SOULS, 'Souls-like'], [ANIME, 'Anime'], [PIXEL, 'Pixel Graphics']];
const PICKED = [SOULS, PIXEL];

const PAGE = 'https://store.steampowered.com/app/620/ilaptest_pagetags/';
// Steam's markup: the names padded with whitespace, the later tags hidden.
const anchor = ([, name], i) => `<a href="https://store.steampowered.com/tags/en/${encodeURIComponent(name)}/" class="app_tag"`
    + `${i > 2 ? ' style="display: none;"' : ''}>\n\t\t\t\t${name}\t\t\t\t</a>`;
const pageHtml = () => '<!doctype html><html><head><title>ILAP page tags</title></head><body>'
    + '<div id="global_actions"><a class="user_avatar" href="#">me</a></div>'
    + '<div class="glance_tags popular_tags" data-appid="620">'
    + TAGS.map(anchor).join('') + '<div class="app_tag add_button">+</div></div>'
    + '<script>$J = function() {}; $J( function() { InitAppTagModal( 620, '
    + JSON.stringify(TAGS.map(([tagid, name], i) => ({ tagid, name, count: 100 - i, browseable: true })))
    + ', [], "snr", "1_5_9__tags", false ); } );</script></body></html>';

async function routeSteam(context) {
    await context.route(PAGE, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: pageHtml() }));
    await context.route('**/dynamicstore/userdata/**', async (route) => {
        if (!new URL(route.request().url()).searchParams.has('_')) return route.continue();
        await route.fulfill({
            status: 200, contentType: 'application/json',
            body: JSON.stringify({
                rgIgnoredApps: {}, rgOwnedApps: [1], rgWishlist: [],
                rgExcludedTags: [{ tagid: ANIME, name: 'Anime', timestamp_added: 1 }],
            }),
        });
    });
}

const tag = (page, name) => page.locator('.glance_tags.popular_tags a.app_tag', { hasText: name });
const marked = (page) => page.locator('.glance_tags.popular_tags a.app_tag[data-ilap-tag-hit]');

test.beforeEach(async ({ context }) => {
    await clearExtensionStorage(context);
    await interceptIgnoreApi(context);
    await routeSteam(context);
});

test.afterEach(async ({ context }) => {
    await clearExtensionStorage(context);
});

test.describe('Manual Ignore — the Tags tab\'s tags on a game\'s page', () => {

    test('with nothing stored, Low marks only the tag the account excludes', async ({ page }) => {
        await page.goto(PAGE);
        await waitForContentScript(page);
        await expect(tag(page, 'Anime')).toHaveAttribute('data-ilap-tag-hit', '', { timeout: 10000 });
        await page.waitForTimeout(1000);
        await expect(marked(page)).toHaveCount(1);
    });

    test('Low makes a picked tag and an excluded one within the depth ovals in its colour, High in its own', async ({ page, context }) => {
        await setExtensionStorage(context, { ilap_tag_level: 1, ilap_tag_ids: PICKED });
        await page.goto(PAGE);
        await waitForContentScript(page);
        await expect(tag(page, 'Souls-like')).toHaveAttribute('data-ilap-tag-hit', '', { timeout: 10000 });
        await expect(tag(page, 'Anime')).toHaveAttribute('data-ilap-tag-hit', '', { timeout: 10000 });
        await expect(marked(page)).toHaveCount(2);
        const look = () => tag(page, 'Souls-like').evaluate(a => { const s = getComputedStyle(a); return { radius: s.borderRadius, ink: s.color, bg: s.backgroundColor }; });
        await expect.poll(look).toEqual({ radius: '999px', ink: 'rgb(92, 184, 255)', bg: 'rgba(92, 184, 255, 0.2)' });
        expect(await tag(page, 'Action').evaluate(a => getComputedStyle(a).borderRadius)).toBe('0px');

        await setExtensionStorage(context, { ilap_tag_level: 3 });
        await expect.poll(look).toEqual({ radius: '999px', ink: 'rgb(255, 107, 99)', bg: 'rgba(255, 107, 99, 0.2)' });
    });

    test('a marked tag says on hover why it counts, a picked one and an excluded one apart', async ({ page, context }) => {
        await setExtensionStorage(context, { ilap_tag_level: 1, ilap_tag_ids: PICKED, ilap_lang: 'en' });
        await page.goto(PAGE);
        await waitForContentScript(page);
        await expect(marked(page)).toHaveCount(2, { timeout: 10000 });
        const tip = page.locator('.ilap-tooltip-floating.show');

        await tag(page, 'Souls-like').hover();
        await expect(tip).toContainText('One of your Additional Tags To Exclude');
        await page.mouse.move(0, 0);
        await expect(tip).toHaveCount(0);

        await tag(page, 'Anime').hover();
        await expect(tip).toContainText('In your Tags To Exclude on Steam');

        await page.mouse.move(0, 0);
        await tag(page, 'Action').hover();
        await page.waitForTimeout(800);
        await expect(tip).toHaveCount(0);
        await expect(tag(page, 'Action')).not.toHaveAttribute('data-ilap-tip');
    });

    test('a deeper depth takes a later tag, and Off takes every mark away', async ({ page, context }) => {
        await setExtensionStorage(context, { ilap_tag_level: 3, ilap_tag_ids: PICKED });
        await page.goto(PAGE);
        await waitForContentScript(page);
        await expect(marked(page)).toHaveCount(2, { timeout: 10000 });
        await expect(tag(page, 'Pixel Graphics')).not.toHaveAttribute('data-ilap-tag-hit', '');

        await setExtensionStorage(context, { ilap_tag_top: 4 });
        await expect(tag(page, 'Pixel Graphics')).toHaveAttribute('data-ilap-tag-hit', '', { timeout: 10000 });
        await expect(tag(page, 'Action')).not.toHaveAttribute('data-ilap-tag-hit', '');

        await setExtensionStorage(context, { ilap_tag_level: 0 });
        await expect(marked(page)).toHaveCount(0, { timeout: 10000 });
        await expect(page.locator('.glance_tags [data-ilap-tip]')).toHaveCount(0);
    });
});
