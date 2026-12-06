// SPDX-License-Identifier: GPL-3.0-or-later
const fs = require('fs');
const path = require('path');
const { test, expect } = require('../_fixtures.js');
const { SEL, DRAIN_TIMEOUT, waitForContentScript } = require('./_helpers');
const { interceptIgnoreApi } = require('../_steam-routes.js');
const { setExtensionStorage, clearExtensionStorage } = require('../_extension.js');

// The Tags tab's level on a store page (src/manual-ignore/main.js, tag-games.js).
// The games whose first three Steam tags (the default depth) have a picked tag, or a tag the account
// excludes in Steam's store preferences, are flagged with the tag's name at
// Low, and at High are shot with the crossed-out tag, ignored and badged as
// ignored by tag. The shot's animation off, the badge lands with no shot.
// The page is our own on the store's origin, its header reads signed in.
// GetItems, the userdata read and the ignore POST are stubbed. Which games a
// scan takes is ai-browse.unit.spec.js's, the AI tab's level ai-browse.spec.js's.

const DATA = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'data', 'presets.json'), 'utf8'));
const AI = new Set(Object.values(DATA.ai).flat().map(String));
const SOULS = 29482;
const ANIME = 4085;
const SPORTS = 701;
// Games with no AI disclosure: one Souls-like, one with the excluded Anime
// tag, one with neither.
const [SOULSY, ANIMEY, PLAIN] = ['620', '400', '220'];
for (const appid of [SOULSY, ANIMEY, PLAIN]) if (AI.has(appid)) throw new Error(appid + ' is in the AI lists, pick another game');
const TOPS = { [SOULSY]: [19, SOULS, 492], [ANIMEY]: [ANIME, 19], [PLAIN]: [SPORTS, 19, 492] };

const PAGE = 'https://store.steampowered.com/ilaptest/tagbrowse/';
const GIF = 'data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==';
const capsule = (appid) => `<a class="tab_item" href="https://store.steampowered.com/app/${appid}/Game_${appid}/">`
    + `<img src="${GIF}" width="184" height="69" alt=""><div class="tab_item_name">Game ${appid}</div></a>`;
const pageHtml = (appids) => '<!doctype html><html><head><title>ILAP tag browsing</title>'
    + '<style>.tab_item{display:block;width:184px;margin:6px}</style></head><body>'
    + '<div id="global_actions"><a class="user_avatar" href="#">me</a></div>'
    + `<div id="page_root">${appids.map(capsule).join('')}</div></body></html>`;

// Steam's answers: each game's tags by votes, and an account that excludes Anime.
async function routeSteam(context, page) {
    await context.route(PAGE, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: pageHtml(page) }));
    const reads = [];
    await context.route('**/IStoreBrowseService/GetItems/**', (route) => {
        const input = JSON.parse(new URL(route.request().url()).searchParams.get('input_json'));
        reads.push(input);
        const items = input.ids.map(({ appid }) => ({
            appid, tags: (TOPS[appid] || []).map((tagid, i) => ({ tagid, weight: 1000 - i })),
        }));
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ response: { store_items: items } }) });
    });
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
    return reads;
}

const badge = (page, appid) => page.locator(`${SEL.overlay}[data-ilap-appid="${appid}"]`);
const flag = (page, appid) => page.locator(`a[href*="/app/${appid}/"] .ilap-ai-flagbox > .ilap-ai-flag`);
const posted = (calls) => calls.filter(c => !c.remove).map(c => c.appid);

test.beforeEach(async ({ context }) => {
    await clearExtensionStorage(context);
});

test.afterEach(async ({ context }) => {
    await clearExtensionStorage(context);
});

test.describe('Manual Ignore — games of Steam tags while browsing', () => {

    test('at Off the page is left and Steam is not asked', async ({ page, context }) => {
        const calls = await interceptIgnoreApi(context);
        const reads = await routeSteam(context, [SOULSY, ANIMEY, PLAIN]);
        await setExtensionStorage(context, { ilap_tag_level: 0, ilap_tag_ids: [SOULS] });
        await page.goto(PAGE);
        await waitForContentScript(page);
        await page.waitForTimeout(2500);
        await expect(page.locator('.ilap-ai-flagbox')).toHaveCount(0);
        expect(reads).toEqual([]);
        expect(calls).toEqual([]);
    });

    test('Low flags the games of a picked tag and of a tag the account excludes, with the tag\'s name', async ({ page, context }) => {
        const calls = await interceptIgnoreApi(context);
        await routeSteam(context, [SOULSY, ANIMEY, PLAIN]);
        await setExtensionStorage(context, { ilap_tag_level: 1, ilap_tag_ids: [SOULS] });
        await page.goto(PAGE);
        await waitForContentScript(page);
        await expect(flag(page, SOULSY)).toHaveText('Souls-like', { timeout: 10000 });
        await expect(flag(page, SOULSY)).toHaveAttribute('data-kind', `tag:${SOULS}`);
        await expect(flag(page, ANIMEY)).toHaveText('Anime');
        await expect(flag(page, PLAIN)).toHaveCount(0);
        await page.waitForTimeout(1500);
        expect(calls).toEqual([]);
        await expect(page.locator(SEL.overlay)).toHaveCount(0);
    });

    // The class of every shot node the page gets, once each, the flight's
    // inside its wrapper too.
    const countShots = (page) => page.addInitScript(() => {
        window.__ilapShots = [];
        window.__ilapRanks = [];
        const SHOT = /\bilap-(shot|fly)-/;
        const seen = new WeakSet();
        new MutationObserver((ms) => {
            for (const m of ms) for (const n of m.addedNodes) {
                if (n.nodeType !== 1) continue;
                for (const el of [n, ...n.querySelectorAll('*')]) {
                    if (seen.has(el) || !SHOT.test(el.className)) continue;
                    seen.add(el);
                    window.__ilapShots.push(String(el.className));
                    if (el.classList.contains('ilap-shot-rank')) window.__ilapRanks.push(el.textContent);
                }
            }
        }).observe(document, { childList: true, subtree: true });
    });

    async function expectIgnoredByTag(page, calls) {
        for (const appid of [SOULSY, ANIMEY]) {
            await expect(badge(page, appid)).toHaveCount(1, { timeout: 10000 });
            await expect(badge(page, appid)).toHaveClass(/\bilap-ignored-auto\b/);
            await expect(badge(page, appid)).toContainText('Ignored by tag');
            await expect(page.locator(`a[href*="/app/${appid}/"] .ilap-ai-tag`)).toHaveCount(0);
        }
        await expect.poll(() => posted(calls).sort(), { timeout: DRAIN_TIMEOUT }).toEqual([SOULSY, ANIMEY].sort());
        await expect(badge(page, PLAIN)).toHaveCount(0);
    }

    // DLC follow off in both: the games' DLCs would be ignored too (src/dlc.js).
    test('High shoots them with the crossed-out tag whatever the AI tab\'s shot, badged as ignored by tag with no AI mark', async ({ page, context }) => {
        const calls = await interceptIgnoreApi(context);
        await routeSteam(context, [SOULSY, ANIMEY, PLAIN]);
        await setExtensionStorage(context, { ilap_tag_level: 3, ilap_tag_ids: [SOULS], ilap_ai_shot: 'tomato', ilap_dlc_follow: false });
        await countShots(page);
        await page.goto(PAGE);
        await waitForContentScript(page);
        await expectIgnoredByTag(page, calls);
        const shots = await page.evaluate(() => window.__ilapShots);
        expect(shots.filter(c => /\bilap-shot-tagmark\b/.test(c)).length).toBe(2);
        expect(shots.filter(c => /\bilap-fly-tagmark\b/.test(c)).length).toBe(2);
        expect(shots.filter(c => /aimark|splat|tomato/.test(c))).toEqual([]);
        // Each stamp, flying and landed, shows where the game's tag stands
        // among its tags: Souls-like 2nd, Anime 1st.
        expect((await page.evaluate(() => window.__ilapRanks)).sort()).toEqual(['1', '1', '2', '2']);
    });

    test('High with the shot\'s animation off badges them with no shot', async ({ page, context }) => {
        const calls = await interceptIgnoreApi(context);
        await routeSteam(context, [SOULSY, ANIMEY, PLAIN]);
        await setExtensionStorage(context, { ilap_tag_level: 3, ilap_tag_ids: [SOULS], ilap_tag_shot_anim: false, ilap_dlc_follow: false });
        await countShots(page);
        await page.goto(PAGE);
        await waitForContentScript(page);
        await expectIgnoredByTag(page, calls);
        expect(await page.evaluate(() => window.__ilapShots)).toEqual([]);
    });
});
