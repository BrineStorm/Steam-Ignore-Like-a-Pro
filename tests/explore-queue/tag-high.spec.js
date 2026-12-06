// SPDX-License-Identifier: GPL-3.0-or-later
const { test, expect } = require('../_fixtures.js');
const { AUTH_FILE, SEL, openExploreQueue, interceptIgnoreApi } = require('./_helpers');
const { setExtensionStorage, clearExtensionStorage } = require('../_extension.js');

test.use({ storageState: AUTH_FILE });

// The Tags tab's HIGH level in a Classic Discovery Queue run: a game with a
// picked tag among its first `top` tags is ignored whatever its reviews, and
// the IGNORED badge's tooltip names the tag. The queue serves whatever game is
// next, so the served page is rewritten on its way in: Steam's review rows are
// renamed away (the game then has no reviews, which "Bad Reviews" mode
// spares), Steam's own tag call is voided, and the test's tags go in. Only a
// tag verdict can ignore such a game. Every ignore is route-faked.

const PIXEL = 3964;
const ACTION = 19;
const MAX_POSITIONS = 8;

// Steam's call as the page writes it, in a comment: the page reads its text
// (src/page-tags.js), and nothing runs it.
const TAGS = '<script data-ilap-test>/* InitAppTagModal( 1, ['
    + `{"tagid":${ACTION},"name":"Action","count":900,"browseable":true},`
    + `{"tagid":${PIXEL},"name":"Pixel Graphics","count":800,"browseable":true}`
    + '], [], "snr", "1_5_9__tags", false ); */</script>';

async function rewriteQueuePages(context) {
    await context.route((url) => /^\/app\/\d+/.test(url.pathname) && url.searchParams.has('queue'), async (route) => {
        if (route.request().resourceType() !== 'document') return route.continue();
        const res = await route.fetch();
        const body = (await res.text())
            .replace(/id="userReviews"/g, 'id="ilap_test_reviews"')
            .replace(/InitAppTagModal\(\s*\d+/g, 'void( 0')
            .replace('</body>', `${TAGS}</body>`);
        await route.fulfill({ response: res, body });
    });
}

// A queue page, loaded again: the queue lands on it by a redirect, which a
// route never sees.
async function openRewrittenGame(page) {
    for (let pos = 0; pos < MAX_POSITIONS; pos++) {
        const appid = await openExploreQueue(page, pos);
        if (!appid) continue;
        await page.reload({ waitUntil: 'domcontentloaded' });
        await expect(page.locator('script[data-ilap-test]')).toHaveCount(1);
        await expect(page.locator(SEL.runBtn)).toBeVisible({ timeout: 15000 });
        return appid;
    }
    throw new Error(`no queue page in the first ${MAX_POSITIONS} positions`);
}

async function runAndReadBadge(page) {
    await page.locator(SEL.runBtn).click();
    const badge = page.locator('.ilap-micro-badge').first();
    await badge.waitFor({ state: 'attached', timeout: 30000 });
    return (await badge.textContent()).trim().toUpperCase();
}

test.describe('Classic DQ — games of picked tags on the Tags tab\'s HIGH level', () => {
    test.beforeEach(async ({ context }) => {
        await clearExtensionStorage(context);
        await setExtensionStorage(context, {
            ilap_q_master: true, ilap_q_mode: 'bad', ilap_automation_ack: true, ilap_lang: 'en',
        });
    });

    test.afterEach(async ({ context }) => {
        await clearExtensionStorage(context);
    });

    test('HIGH ignores a game with no reviews for a picked tag, and the tooltip names it', async ({ page, context }) => {
        test.setTimeout(180000);
        const calls = await interceptIgnoreApi(context);
        await setExtensionStorage(context, { ilap_tag_level: 3, ilap_tag_ids: [PIXEL] });
        await rewriteQueuePages(context);
        const appid = await openRewrittenGame(page);

        expect(await runAndReadBadge(page)).toBe('IGNORED');
        expect(calls.filter(c => c.appid === appid)).toEqual([{ appid, reason: 0 }]);
        const tip = page.locator('.ilap-tooltip').first();
        await expect(tip).toContainText('Ignored for a tag that matches your tag filter');
        await expect(tip).toContainText('Pixel Graphics');
        await expect(tip).not.toContainText('Action');
    });

    test('a picked tag past the counted depth changes nothing', async ({ page, context }) => {
        test.setTimeout(180000);
        const calls = await interceptIgnoreApi(context);
        await setExtensionStorage(context, { ilap_tag_level: 3, ilap_tag_ids: [PIXEL], ilap_tag_top: 1 });
        await rewriteQueuePages(context);
        const appid = await openRewrittenGame(page);

        expect(await runAndReadBadge(page)).toBe('NO REVIEWS');
        expect(calls.filter(c => c.appid === appid)).toEqual([]);
    });

    test('below HIGH the tag changes nothing', async ({ page, context }) => {
        test.setTimeout(180000);
        const calls = await interceptIgnoreApi(context);
        await setExtensionStorage(context, { ilap_tag_level: 2, ilap_tag_ids: [PIXEL] });
        await rewriteQueuePages(context);
        const appid = await openRewrittenGame(page);

        expect(await runAndReadBadge(page)).toBe('NO REVIEWS');
        expect(calls.filter(c => c.appid === appid)).toEqual([]);
    });
});
