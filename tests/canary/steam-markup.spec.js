// SPDX-License-Identifier: GPL-3.0-or-later
//
// Steam markup canary. NOT a product test — nothing here loads the extension,
// logs in, or writes anything. It opens the four public store surfaces the
// content scripts read and asserts the anchors those scripts cannot work
// without are still there. When Steam reshuffles its storefront, this goes red
// on a schedule instead of a user noticing the badges stopped appearing.
//
// Why it is its own project: the unit layer in CI runs modules through `vm` and
// never opens a page, so it is structurally blind to markup drift; the suites
// that WOULD catch it need a logged-in session and a headed browser, so they can
// only run locally. This is the slice that survives on a bare runner —
// anonymous, headless, read-only.
//
// Deliberately NOT asserted: every selector in a fallback chain. The badge-target
// and name strategies in src/manual-ignore/containers.js and src/utils.js are long
// OR-lists on purpose, and several of their branches are already dead on today's
// storefront (.tab_item, .home_smallcap_title, .capsule_name and .game_capsule
// match nothing anywhere). Requiring those would be red forever and teach us to
// ignore this file. What is asserted is the capability: on each surface, at
// least one path through the chain still resolves.
//
// The auth-only surfaces — the Discovery Queue modal, the /explore/ queue
// chrome, the curator admin — are out of reach from here. They are covered by
// the local run schedule instead.

const { test, expect } = require('@playwright/test');
const { APP_POOL, randomAppPage } = require('../_app-pool.js');
const { searchUrl } = require('../_search.js');
const { tagUrl } = require('../_tags.js');
// READ OUT OF THE PRODUCT, not retyped here. The first version of this guard
// kept its own copy of the shades and that copy was the Explore Queue's; when
// Steam repainted the Discovery Queue modal the canary stayed green through a
// feature that had silently stopped ignoring anything. A guard with its own copy
// of the thing it guards guards nothing.
const { PALETTE } = require('../_palette.js');
// The curator id and the product's own recommendations URL — same principle as
// the palette above: read out of src/, not retyped here.
const { CURATOR_ID, curatorPath, recommendationsPath } = require('../_curator.js');
// The sale-reward check, run as the product runs it (src/queue-common/sale-reward.js builds
// the request and reads the answer); only the network is the canary's.
const { loadSaleReward, claimedResponse, ENDPOINT } = require('../_sale-reward.js');
// The anonymous store reads (src/steam-net.js), run as the product runs them.
const { loadSteamNet } = require('../_steam-net.js');

// A game with dozens of DLCs, most of them expansions rather than soundtracks,
// on sale for years with no age gate: the DLC checks below need one.
const DLC_GAME = '281990';  // Stellaris

// A game whose page sells bundles, for years and with no age gate.
const BUNDLE_GAME = '620';  // Portal 2

// The review-summary colours src/explore-queue/utils.js classifies by: a game is
// only IGNORE-worthy when a row colour matches MIXED or NEGATIVE, and anything
// unrecognised is treated as SPARE. That is the dangerous failure mode this
// check exists for — restyle the palette and classification does not throw, it
// silently stops ignoring anything, with nothing in the logs.
// ONLY the current shade of each band. The product deliberately also accepts the
// shades Steam painted before (see src/queue-common/steam-palette.js) so a rollback cannot
// disable ignoring for users — but the canary must not: an older shade coming
// back is exactly the kind of move we want to hear about, quietly survived or
// not. Anything unlisted, current-but-different or resurrected alike, is red.
const REVIEW_COLORS = new Map([
    [PALETTE.current('BLUE'), 'positive (BLUE)'],
    [PALETTE.current('MIXED'), 'mixed (MIXED)'],
    [PALETTE.current('NEGATIVE'), 'negative (NEGATIVE)'],
    // Steam paints "too few reviews" #929396. Nothing classifies on it — it is
    // here so the assertion below does not read it as an unknown shade.
    ['rgb(146, 147, 150)', 'too few reviews (#929396)'],
]);

// English store, and past the age gate: the hunt below opens whatever the search
// hands back, which can be a mature title. Without birthtime that page is an
// interstitial and every assertion misses for the wrong reason.
test.beforeEach(async ({ context }) => {
    await context.addCookies([
        { name: 'Steam_Language', value: 'english', domain: 'store.steampowered.com', path: '/' },
        { name: 'birthtime', value: '283993201', domain: 'store.steampowered.com', path: '/' },
    ]);
});

// Read every review row the way ReviewAnalyzer.getRowSummaries does: the status
// span plus the bracketed count, both required before a row counts.
function readReviewRows(page) {
    return page.evaluate(() =>
        [...document.querySelectorAll('#userReviews .user_reviews_summary_row .summary.column')].map((col) => {
            const status = col.querySelector('.game_review_summary');
            const count = col.querySelector('.responsive_hidden');
            return {
                text: status ? status.textContent.trim() : null,
                color: status ? getComputedStyle(status).color : null,
                count: count ? count.textContent.trim() : null,
            };
        }));
}

test.describe('Steam markup canary', () => {
    test('search results still expose ignorable rows', async ({ page }) => {
        await page.goto(searchUrl(), { waitUntil: 'domcontentloaded' });

        const rows = page.locator('a.search_result_row');
        expect(await rows.count(), 'no a.search_result_row on /search/ — the manual-ignore row surface is gone')
            .toBeGreaterThan(9);

        const first = rows.first();
        expect(await first.getAttribute('href'), 'a search row no longer links to /app/<id>')
            .toMatch(/\/app\/\d+/);
        expect(await first.locator('img').count(), 'a search row has no img — nothing to anchor a badge to')
            .toBeGreaterThan(0);

        // The AI block's place and the rows it hides (src/ai-search.js).
        expect(await page.locator('#additional_search_options [data-collapse-name="price"]').count(), 'the filter column is gone')
            .toBe(1);
        expect(await page.locator('#search_results a.search_result_row[data-ds-appid]').count(), 'the rows left #search_results or lost data-ds-appid')
            .toBeGreaterThan(9);
        expect(await page.locator('#search_results #search_resultsRows > a.search_result_row').count(), 'the rows left #search_resultsRows')
            .toBeGreaterThan(9);
        // Steam's marks that keep a wishlisted or owned AI game in the results.
        const marks = await page.evaluate(() => String(window.GDynamicStore.DecorateDynamicItems));
        for (const mark of ['ds_owned', 'ds_wishlist', 'ds_incart']) {
            expect(marks, `Steam no longer marks a row ${mark}`).toContain(mark);
        }
        // The scroll we send after rows went reaches Steam's loader.
        expect(await page.evaluate(() => String(window.CAjaxInfiniteScrollingControls)), 'Steam\'s loader no longer listens to the document\'s scroll')
            .toContain('$J(document).scroll');
        // It looks again by itself after every page it loads.
        expect(await page.evaluate(() => String(window.InitInfiniteScroll)), 'Steam\'s loader no longer looks again after a page')
            .toContain('OnScroll');
    });

    test('app page still exposes the game name', async ({ page }) => {
        await page.goto(randomAppPage(), { waitUntil: 'domcontentloaded' });

        const title = page.locator('#appHubAppName, .apphub_AppName').first();
        await expect(title, 'neither #appHubAppName nor .apphub_AppName on an app page — PageTitleStrategy is blind')
            .toBeVisible();
        expect(((await title.textContent()) || '').trim().length, 'the app-page title element is empty')
            .toBeGreaterThan(0);
    });

    test('app page still exposes the review rows the classifier reads', async ({ page }) => {
        await page.goto(randomAppPage(), { waitUntil: 'domcontentloaded' });

        await expect(page.locator('#userReviews'), 'userReviews block is gone from the app page')
            .toBeAttached();

        const rows = await readReviewRows(page);
        expect(rows.length, 'userReviews .user_reviews_summary_row .summary.column matched nothing')
            .toBeGreaterThan(0);

        const usable = rows.filter((r) => r.text && r.count && r.count.startsWith('(') && r.count.endsWith(')'));
        expect(usable.length,
            `no review row has both .game_review_summary and a bracketed .responsive_hidden count: ${JSON.stringify(rows)}`)
            .toBeGreaterThan(0);
    });

    test('review-summary colours still match the classifier palette', async ({ page }) => {
        // Hunt a Mixed / Negative title from the search rows own summary classes,
        // so the two colours that actually trigger an ignore get checked and not
        // just the blue every evergreen game shows. The search filter params are
        // ignored anonymously (review_score= changes nothing), hence the scan.
        await page.goto(searchUrl(), { waitUntil: 'domcontentloaded' });
        const targets = await page.evaluate(() => {
            const byKind = {};
            for (const row of document.querySelectorAll('a.search_result_row')) {
                const summary = row.querySelector('.search_review_summary');
                if (!summary) continue;
                const kind = [...summary.classList].find((c) => c !== 'search_review_summary');
                const appid = (row.href.match(/\/app\/(\d+)/) || [])[1];
                if (kind && appid && !byKind[kind]) byKind[kind] = appid;
            }
            return byKind;
        });

        // Always check one evergreen page too, so the test still asserts something
        // on a search page that happens to be all-positive.
        const pages = [randomAppPage()];
        for (const kind of ['mixed', 'negative']) {
            if (targets[kind]) pages.push(`/app/${targets[kind]}/`);
        }

        let seen = 0;
        for (const url of pages) {
            await page.goto(url, { waitUntil: 'domcontentloaded' });
            for (const row of await readReviewRows(page)) {
                if (!row.color) continue;
                seen++;
                // A shade the product still accepts, but not the current one, is a
                // rollback or a partial rollout: users keep working, we get told.
                const legacy = PALETTE.isBad(row.color)
                    ? ' — this is a PREVIOUS shade the product still accepts, so ignoring keeps working: Steam has rolled back or is rolling out in parts'
                    : ' — the classifier treats anything unrecognised as SPARE, so ignoring silently stops';
                expect(REVIEW_COLORS.has(row.color),
                    `unexpected review-summary colour ${row.color} for "${row.text}" on ${url}${legacy}. ` +
                    `Current palette: [${[...REVIEW_COLORS.entries()].map(([c, n]) => `${n} ${c}`).join(', ')}]`)
                    .toBe(true);
            }
        }
        expect(seen, 'no review summary was readable on any sampled app page').toBeGreaterThan(0);
    });

    test('tag page still exposes the queue widget and capsule blocks', async ({ page }) => {
        await page.goto(tagUrl(), { waitUntil: 'domcontentloaded' });

        await expect(page.locator('.SaleSectionCtn.discoveryqueue'),
            'the Explore-your-Discovery-Queue widget is gone from the tag page — the DQ entry point')
            .toBeAttached({ timeout: 15000 });

        // Capsule rows hydrate lazily; nudge the page before counting them.
        for (let i = 0; i < 4; i++) {
            await page.mouse.wheel(0, 1200);
            await page.waitForTimeout(600);
        }

        expect(await page.locator('[class*="SaleSectionCtn"]').count(),
            'no [class*="SaleSectionCtn"] block — the legacy container root for badge placement')
            .toBeGreaterThan(0);
        expect(await page.locator('[class*="CapsuleImageCtn"]').count(),
            'no [class*="CapsuleImageCtn"] — the direct-image badge target on sale surfaces')
            .toBeGreaterThan(0);
        expect(await page.locator('a[href*="/app/"]').count(), 'no app links on the tag page')
            .toBeGreaterThan(0);
    });

    // The curator surfaces, which ARE public — unlike the Discovery Queue modal
    // and the /explore/ chrome, which need a session and stay with the local
    // run schedule. This is the quietest failure in the extension: the enqueue
    // path reads rows out of a JSON field with a string parser, and a markup
    // change there does not throw — it parses zero rows, the job is dropped and
    // the user gets a generic "couldn't build a list" toast with nothing naming
    // the cause. A curator id is discovered live rather than pinned, so the test
    // does not rot when one curator goes away.
    test('curator recommendations still include the rows the enqueue path parses', async ({ page }) => {
        // Land on the curator page first, so the ajax call below is same-origin
        // and sends the Referer a real enumeration sends.
        await page.goto(curatorPath(), { waitUntil: 'domcontentloaded' });

        const data = await page.evaluate(async (url) => {
            const res = await fetch(url, {
                credentials: 'include',
                headers: { 'X-Requested-With': 'XMLHttpRequest', 'Accept': 'application/json' },
            });
            if (!res.ok) return { httpError: res.status };
            return res.json();
        }, recommendationsPath());

        expect(data.httpError, `the curator recommendations endpoint answered HTTP ${data.httpError}`)
            .toBeUndefined();
        expect(data.success, 'curator recommendations no longer answer success:1').toBe(1);
        expect(typeof data.total_count,
            'total_count is gone from the response — enumerate paginates on it').toBe('number');
        expect(typeof data.results_html,
            'results_html is gone from the response — the row source the parser splits').toBe('string');

        // The three anchors parseResults depends on, asserted separately so a red
        // run names which one moved. A curator with no recommendations at all
        // would fail these for an innocent reason, so require rows first.
        expect(data.results_html.length,
            `curator ${CURATOR_ID} returned an empty results_html`).toBeGreaterThan(0);
        expect(data.results_html,
            'no class="recommendation" wrapper — parseResults splits the rows on exactly this string')
            .toContain('class="recommendation"');
        expect(data.results_html,
            'no data-ds-appid in a recommendation row — the appid the parser reads')
            .toMatch(/data-ds-appid="\d+"/);
        expect(data.results_html,
            'no color_* review class — the type the parser classifies rows by')
            .toMatch(/color_(not_recommended|recommended|informational)/);
    });

    test('curator page still exposes the button injection point', async ({ page }) => {
        await page.goto(curatorPath(), { waitUntil: 'domcontentloaded' });
        // src/curator/main.js injects its control into .curator_report, before the
        // first <a> in it (the Options gear).
        await expect(page.locator('.curator_report').first(),
            '.curator_report is gone from the curator page — the "Add to ignore queue" control has nowhere to mount')
            .toBeAttached({ timeout: 15000 });
    });

    test('home page still exposes the hero capsule and structural roots', async ({ page }) => {
        await page.goto('/', { waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(2000);

        // A seasonal sale takes the homepage over (body.seasonal_sale): the
        // featured carousel is gone and .hero_capsule stands in for it.
        if (await page.locator('body.seasonal_sale').count()) {
            expect(await page.locator('.hero_capsule').count(),
                '.hero_capsule is gone — the hero badge surface on the seasonal-sale storefront')
                .toBeGreaterThan(0);
        } else {
            expect(await page.locator('.store_main_capsule').count(),
                '.store_main_capsule is gone — the hero badge surface on the storefront')
                .toBeGreaterThan(0);
        }
        expect(await page.locator('[data-ds-appid]').count(),
            'no [data-ds-appid] on the storefront — the structural container root the resolver falls back to')
            .toBeGreaterThan(0);
    });

    // The lists' DLCs and the pack button's "all DLC" (src/manual-ignore/pack-button.js
    // appsOf) read a game's DLCs from appdetails `dlc`. An answer without the
    // field reads as a game with none, so nothing follows its game.
    test('appdetails still lists the DLCs of a game', async () => {
        const { SteamNet, seen } = loadSteamNet();
        const dlcs = await SteamNet.fetchAppDlcs(DLC_GAME);
        expect(dlcs, `appdetails for ${DLC_GAME} did not answer: ${JSON.stringify(seen.at(-1)).slice(0, 400)}`)
            .not.toBeNull();
        expect(dlcs.length, `appdetails for ${DLC_GAME} lists no dlc — the field moved or was renamed`)
            .toBeGreaterThan(0);
    });

    // A DLC's page mounts the pack button into a bundle's title in the purchase
    // area, or into .apphub_OtherSiteInfo when it sells no bundle, and finds its
    // game through the "requires the base game" bubble (pageTarget). Either gone,
    // the button stays away with nothing in the logs.
    test('DLC page still exposes the base-game bubble and the hub block', async ({ page }) => {
        const dlcs = (await loadSteamNet().SteamNet.fetchAppDlcs(DLC_GAME)) || [];
        // A soundtrack has a bubble of its own, so try a few for an expansion.
        let found = null;
        for (const dlc of dlcs.slice(0, 5)) {
            await page.goto(`/app/${dlc}/`, { waitUntil: 'domcontentloaded' });
            if (await page.locator('.game_area_dlc_bubble').count()) { found = dlc; break; }
        }
        expect(found, `no .game_area_dlc_bubble on the first DLC pages of ${DLC_GAME} (${dlcs.slice(0, 5).join(', ')})`)
            .not.toBeNull();
        expect(await page.locator(`.game_area_dlc_bubble a[href*="/app/${DLC_GAME}"]`).count(),
            'the DLC bubble no longer links to its base game')
            .toBeGreaterThan(0);
        await expect(page.locator('.apphub_OtherSiteInfo').first(),
            '.apphub_OtherSiteInfo is gone from the DLC page — the pack button has nowhere to mount')
            .toBeAttached();
    });

    // A bundle's page mounts the pack button in the <h2> before its list of games
    // and names the job after .pageheader (pageTarget). A bundle is found live, from
    // the page of a game it sells: the search has no Bundles category any more.
    test('bundle page still exposes the list heading and the title', async ({ page }) => {
        await page.goto(`/app/${BUNDLE_GAME}/`, { waitUntil: 'domcontentloaded' });
        const link = page.locator('a[href*="/bundle/"]').first();
        await expect(link, `no /bundle/ link on the page of ${BUNDLE_GAME} — pick another game if it left its bundles`)
            .toBeAttached();
        const href = await link.getAttribute('href');
        await page.goto(href, { waitUntil: 'domcontentloaded' });
        await expect(page.locator('h2:has(~ .bundle_package_item)').first(),
            `no <h2> before .bundle_package_item on ${href} — the pack button has nowhere to mount`)
            .toBeAttached();
        const header = page.locator('.page_title_area .pageheader').first();
        await expect(header, `.page_title_area .pageheader is gone from ${href} — the job has no name`)
            .toBeAttached();
        expect(((await header.textContent()) || '').trim().length, 'the bundle header is empty — the job has no name')
            .toBeGreaterThan(0);
    });

    // The Tags tab counts a game for a tag among its first N by votes
    // (SteamNet.fetchTopTags). Without `weight` the sort does nothing and the
    // "first N" become Steam's array order, silently.
    test('GetItems still answers tags with their votes', async () => {
        const { SteamNet, seen } = loadSteamNet();
        const top = await SteamNet.fetchTopTags(APP_POOL, 20, 'US');
        const raw = seen.find(r => r.url.includes('/GetItems/'));
        expect(top, `GetItems did not answer: ${JSON.stringify(raw).slice(0, 400)}`).not.toBeNull();
        expect([...top.values()].filter(t => t.length).length, 'GetItems answered no tags for any pool game')
            .toBeGreaterThan(0);
        const tags = raw.body.response.store_items.flatMap(i => i.tags || []);
        expect(tags.every(t => Number.isInteger(t.tagid) && typeof t.weight === 'number'),
            `a GetItems tag has no numeric weight: ${JSON.stringify(tags.slice(0, 5))}`)
            .toBe(true);
    });

    // Not markup but the same kind of dependency: the queue automators gate on
    // the sale reward, read from the store's own /um/ route with the session's
    // cookies. That check lets a run through whenever the answer cannot be
    // read, so a route Steam removed would switch it off without a sound: this
    // is the alarm for it. The canary has no session, so it sends the PRODUCT's
    // own request (src/queue-common/sale-reward.js builds it) signed out and
    // expects what a living route says to that: 200 with Steam's "not logged
    // on" result (8) in its header. A removed method answers 404 with no result.
    test('the sale reward route still answers the product\'s request', async ({ request }) => {
        const seen = [];
        const { SaleReward, store } = loadSaleReward({
            account: null,
            fetchWithTimeout: async (url, opts) => {
                const res = await request.get(url, { headers: opts.headers });
                const body = await res.body();
                seen.push({ url, status: res.status(), eresult: res.headers()['x-eresult'] });
                return claimedResponse(body, { status: res.status(), eresult: res.headers()['x-eresult'] });
            },
        });
        await SaleReward.check();

        const asked = seen.find(r => r.url.startsWith(ENDPOINT));
        expect(asked, 'the reward check no longer asks GetClaimedSaleRewards: update this guard').toBeTruthy();
        expect(asked.status, 'the route is gone: every check reads unknown and lets runs through').toBe(200);
        expect(asked.eresult, 'no Steam result for a signed-out request: the route changed').toBe('8');
        expect(store[SaleReward.CACHE_KEY].status).toBe('unknown');
    });
});
