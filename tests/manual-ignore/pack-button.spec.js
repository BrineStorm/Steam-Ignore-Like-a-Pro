const { test, expect, AUTH_FILE } = require('../_fixtures.js');
const fs = require('fs');
const { clearExtensionStorage, getExtensionStorage } = require('../_extension.js');
const { interceptIgnoreApi, routeUserdata } = require('../_steam-routes.js');
const { menuUnderButton } = require('../curator/_helpers.js');

// The "Add to ignore queue" button on a DLC's store page and on a bundle's
// (src/manual-ignore/pack-button.js), on LIVE pages. A pick stages one job and
// the drainer runs it, so every ignore POST is route-faked (interceptIgnoreApi)
// and the extension's userdata read is stubbed (routeUserdata): no real game is
// ignored, and the stub decides which game reads as Played Elsewhere.

const GAME = '227300';                  // Euro Truck Simulator 2, sold in every region
const DLC = '227310';                   // its Going East!
const BUNDLE = '58355';                 // Euro Truck Simulator 2: Premium Edition
const BTN = '#ilap-curator-enqueue';
const MENU = '.ilap-curator-menu.open';

async function readQueue(context) {
    const res = await getExtensionStorage(context, 'ilap_curator_queue');
    return Array.isArray(res.ilap_curator_queue) ? res.ilap_curator_queue : [];
}

// Steam answers a busy test run with a passing 5xx now and then.
async function open(page, path) {
    for (let attempt = 0; ; attempt++) {
        const resp = await page.goto(path);
        if (!resp || resp.status() < 500 || attempt >= 2) break;
        await page.waitForTimeout(3000 * (attempt + 1));
    }
    await page.locator(BTN).waitFor({ timeout: 20000 });
}

// Opens the menu and, with `value`, picks that row. A page still loading
// scrolls and shuts the menu now and then, so both go again until they hold.
// The button is centred first and the scroll let go by: a click that has to
// scroll the page fires that scroll after the menu opens, and it shuts the menu.
async function pickRow(page, rows, value) {
    await expect(async () => {
        if (!(await page.locator(MENU).count())) {
            await page.locator(BTN).evaluate((el) => new Promise((done) => {
                el.scrollIntoView({ block: 'center' });
                requestAnimationFrame(() => requestAnimationFrame(done));
            }));
            await page.locator(BTN).click();
        }
        await expect(page.locator(`${MENU} .ilap-curator-opt`)).toHaveCount(rows, { timeout: 1500 });
        if (value) await page.locator(`${MENU} [data-value="${value}"]`).click({ timeout: 1500 });
    }).toPass({ timeout: 30000 });
}

// The first queued job of `key`, read as soon as the pick stages it.
async function stagedJob(context, key) {
    let job = null;
    await expect.poll(async () => {
        job = (await readQueue(context)).find(j => j.curatorId === key) || job;
        return !!job;
    }, { timeout: 30000 }).toBe(true);
    return job;
}

test.beforeEach(async ({ context }) => {
    await clearExtensionStorage(context);
});

test.afterEach(async ({ context }) => {
    await clearExtensionStorage(context);
});

test.describe('Page button — a DLC\'s store page', () => {

    test('sits after "BUNDLE (?)" in the first bundle\'s title and drops three rows', async ({ page, context }) => {
        await interceptIgnoreApi(context);
        await open(page, `/app/${DLC}/`);
        const order = await page.evaluate(() => {
            const title = document.querySelector('.game_area_purchase_game_wrapper[data-ds-bundleid] h2.title');
            const ctl = title && title.querySelector('.ilap-pack-ctl');
            const label = title && title.querySelector('.bundle_label');
            if (!ctl || !label) return 'missing';
            return (label.compareDocumentPosition(ctl) & Node.DOCUMENT_POSITION_FOLLOWING) ? 'label-first' : 'button-first';
        });
        expect(order).toBe('label-first');
        // A late scroll can still shut the menu: open it again and look again.
        await expect(async () => {
            await pickRow(page, 3);
            for (const v of ['dlc', 'dlc_keep_played', 'dlc_game']) {
                await expect(page.locator(`${MENU} [data-value="${v}"]`)).toBeVisible({ timeout: 1500 });
            }
            expect(await menuUnderButton(page)).toEqual({ below: true, right: true, twoLines: true });
        }).toPass({ timeout: 30000 });
    });

    test('"All DLC" queues every DLC of the game and turns a Played Elsewhere one red', async ({ page, context }) => {
        const calls = await interceptIgnoreApi(context);
        await routeUserdata(context, [DLC], 2);
        await open(page, `/app/${DLC}/`);
        await pickRow(page, 3, 'dlc');

        const job = await stagedJob(context, 'dlcs_' + GAME);
        expect(job).toMatchObject({ type: 'bundle', pick: 'dlc', noFollow: true });
        expect(job.appids).toContain(DLC);
        expect(job.appids.length).toBeGreaterThan(1);
        expect(job.appids).not.toContain(GAME);
        expect(job.meta[DLC]).toMatchObject({ reason: 0, recolor: true });
        await expect(page.locator('.ilap-toast')).toBeVisible();

        await expect.poll(() => calls.find(c => c.appid === DLC) || null, { timeout: 60000 })
            .toMatchObject({ reason: 0, remove: false });

        // Open again, the menu marks the pick and locks the other rows.
        await page.locator(BTN).click();
        const states = await page.evaluate(() => Array.from(
            document.querySelectorAll('.ilap-curator-menu .ilap-curator-opt'),
            r => r.dataset.value + ':' + (r.classList.contains('active') ? 'queued' : r.classList.contains('locked') ? 'locked' : '')));
        if ((await readQueue(context)).length) {
            expect(states).toEqual(['dlc:queued', 'dlc_keep_played:locked', 'dlc_game:locked']);
        }
    });

    test('"All DLC except Already Played" leaves a Played Elsewhere one as it is', async ({ page, context }) => {
        const calls = await interceptIgnoreApi(context);
        await routeUserdata(context, [DLC], 2);
        await open(page, `/app/${DLC}/`);
        await pickRow(page, 3, 'dlc_keep_played');

        const job = await stagedJob(context, 'dlcs_' + GAME);
        expect(job.pick).toBe('dlc_keep_played');
        expect(job.meta[DLC].recolor).toBeUndefined();
        // The rest of the job goes out, the Played Elsewhere DLC does not. It is
        // the job's first, so the first few after it going out means it was passed.
        expect(job.appids[0]).toBe(DLC);
        const others = job.appids.slice(1, 4);
        await expect.poll(() => others.every(a => calls.some(c => c.appid === a)), { timeout: 60000 }).toBe(true);
        expect(calls.some(c => c.appid === DLC)).toBe(false);
    });

    test('"All DLC + game" puts the game first', async ({ page, context }) => {
        await interceptIgnoreApi(context);
        await routeUserdata(context, []);
        await open(page, `/app/${DLC}/`);
        await pickRow(page, 3, 'dlc_game');
        const job = await stagedJob(context, 'dlcs_' + GAME);
        expect(job.appids[0]).toBe(GAME);
        expect(job.appids).toContain(DLC);
    });

    test('a game\'s own page has no button', async ({ page, context }) => {
        await interceptIgnoreApi(context);
        await page.goto(`/app/${GAME}/`);
        await page.locator('.apphub_OtherSiteInfo').waitFor();
        await page.waitForTimeout(1500);
        await expect(page.locator(BTN)).toHaveCount(0);
    });
});

test.describe('Page button — a bundle\'s store page', () => {

    test('drops two rows and "Whole bundle" queues the bundle under its name', async ({ page, context }) => {
        await interceptIgnoreApi(context);
        await routeUserdata(context, []);
        await open(page, `/bundle/${BUNDLE}/`);
        // At the right of the heading over the bundle's games.
        await expect(page.locator(`h2.ilap-pack-head ${BTN}`)).toHaveCount(1);
        // A late scroll can still shut the menu: open it again and look again.
        await expect(async () => {
            await pickRow(page, 2);
            expect(await menuUnderButton(page)).toEqual({ below: true, right: true, twoLines: true });
        }).toPass({ timeout: 30000 });
        await pickRow(page, 2, 'bundle');
        const job = await stagedJob(context, 'bundle_' + BUNDLE);
        expect(job).toMatchObject({ type: 'bundle', pick: 'bundle' });
        expect(job.noFollow).toBeUndefined();
        expect(job.curatorName).toMatch(/Euro Truck Simulator 2/);
        expect(job.appids.length).toBeGreaterThan(1);
    });

    test('the card of a queued job has a running dashed line, and a click on it opens the queue in the widget', async ({ page, context }) => {
        test.skip(!fs.existsSync(AUTH_FILE), 'no saved Steam session — run: npm run test:auth'); // the widget is login-gated
        await interceptIgnoreApi(context);
        await routeUserdata(context, []);
        await open(page, `/bundle/${BUNDLE}/`);
        await pickRow(page, 2, 'bundle');
        const card = page.locator('.ilap-toast.queued');
        await expect(card).toBeVisible();
        await expect(card.locator('svg.ilap-ants rect')).toHaveCount(1);
        await expect(card.locator('.ilap-toast-hint')).toBeVisible();
        await expect(page.locator('.ilap-launcher')).not.toHaveClass(/locked/);
        await card.click();
        await expect(card).toHaveCount(0);
        await expect(page.locator('.ilap-panel')).toHaveClass(/open/);
        await expect(page.locator('#queue-drawer')).toHaveClass(/open/);
    });

    test('a package\'s page (/sub/) has no button: one goes there to buy', async ({ page, context }) => {
        await interceptIgnoreApi(context);
        await page.goto('/sub/19007/');
        await page.locator('.package_landing_page_item_list').waitFor();
        await page.waitForTimeout(1500);
        await expect(page.locator(BTN)).toHaveCount(0);
    });
});
