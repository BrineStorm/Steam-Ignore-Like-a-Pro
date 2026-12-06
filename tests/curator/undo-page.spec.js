// SPDX-License-Identifier: GPL-3.0-or-later
const { test, expect } = require('../_fixtures.js');
const { clearExtensionStorage, getExtensionStorage, setExtensionStorage, getExtensionId, popupUrl } = require('../_extension.js');
const { interceptIgnoreApi, routeUserdata } = require('../_steam-routes.js');
const { logFromStorage } = require('../_ignore-log.js');

// The popup's undo button and droplist on Steam's ignored-products page
// (src/undo-page.js), on the LIVE page. The log is seeded with made-up appids,
// every rollback POST is route-faked and userdata is stubbed, so no real
// ignore is touched.

const HOST = '#ilap-undo-page';
const BTN = `${HOST} #undo-btn`;
const MENU = `${HOST} .undo-menu.open`;
const APPS = ['999999901', '999999902', '999999903'];   // oldest → newest

test.beforeEach(async ({ context }) => {
    await clearExtensionStorage(context);
});

test.afterEach(async ({ context }) => {
    await clearExtensionStorage(context);
});

test('sits in the list heading and un-ignores the last N', async ({ page, context }) => {
    await interceptIgnoreApi(context);
    await routeUserdata(context, APPS);
    const now = Date.now();
    await setExtensionStorage(context, {
        ilap_ignore_log: APPS.map((appid, i) => ({ appid, ts: now - (APPS.length - i) * 1000, source: 'mi' })),
    });

    await page.goto('/account/notinterested/');
    await page.locator(BTN).waitFor({ timeout: 20000 });
    const inHeading = await page.evaluate((id) => {
        const host = document.getElementById(id);
        const h2 = host && host.parentElement;
        let el = h2 && h2.nextElementSibling;
        while (el && !el.classList.contains('ignored_apps')) el = el.nextElementSibling;
        return !!(h2 && h2.tagName === 'H2' && el);
    }, HOST.slice(1));
    expect(inHeading).toBe(true);

    await expect(page.locator(BTN)).toBeEnabled();
    await page.locator(BTN).click();
    await expect(page.locator(MENU)).toBeVisible();
    // Games only: the Creators tab line never shows here.
    await expect(page.locator(`${HOST} #undo-tabs`)).toBeHidden();
    await expect(page.locator(`${HOST} #undo-count`)).toHaveAttribute('placeholder', String(APPS.length));

    await page.locator(`${HOST} #undo-count`).fill('2');
    await page.locator(`${HOST} #undo-go`).click();
    await expect(page.locator(MENU)).toHaveCount(0);
    await expect(page.locator('.ilap-toast')).toBeVisible();

    // The two newest roll back, the oldest stays.
    await expect.poll(async () => {
        const log = logFromStorage(await getExtensionStorage(context));
        return APPS.map(id => !!(log.find(e => e.appid === id) || {}).undoneAt);
    }, { timeout: 60000 }).toEqual([false, true, true]);
});

test('a rollback staged here leaves none to stage from the popup while it runs', async ({ page, context, browserName }) => {
    test.skip(browserName === 'firefox', 'Firefox blocks navigating a tab to the moz-extension popup page');
    // The rollback POSTs hang until released, so the page's job is still in the queue.
    let release;
    const held = new Promise((r) => { release = r; });
    await context.route('**/recommended/ignorerecommendation/**', async (route) => {
        await held;
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: 1 }) });
    });
    await routeUserdata(context, APPS);
    const now = Date.now();
    await setExtensionStorage(context, {
        ilap_ignore_log: APPS.map((appid, i) => ({ appid, ts: now - (APPS.length - i) * 1000, source: 'mi' })),
        // The panel in the popup window, where the undo button lives.
        ilap_surface_mode: 'popup',
    });
    const undoJobs = async () => ((await getExtensionStorage(context, 'ilap_curator_queue')).ilap_curator_queue || [])
        .filter(j => j.type === 'undo');

    await page.goto('/account/notinterested/');
    await page.locator(BTN).click();
    await page.locator(`${HOST} #undo-count`).fill('1');
    await page.locator(`${HOST} #undo-go`).click();
    await expect.poll(async () => (await undoJobs()).length).toBe(1);

    const popup = await context.newPage();
    await popup.goto(popupUrl(await getExtensionId(context)));
    await popup.locator('#undo-btn').click();
    await popup.locator('#undo-count').fill('2');
    await popup.locator('#undo-go').click();
    await expect(popup.locator('#undo-msg')).toHaveText('An undo job is already queued');
    const jobs = await undoJobs();
    expect(jobs).toHaveLength(1);
    expect(jobs[0].scope).toEqual({ n: 1 });

    release();
    await expect.poll(async () => (await undoJobs()).length, { timeout: 60000 }).toBe(0);
    await popup.close();
});
