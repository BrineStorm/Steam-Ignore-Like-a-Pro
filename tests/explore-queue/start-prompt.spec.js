// The Classic Discovery Queue's start prompt: the toast with Run and Disable,
// the mode badge on Bad Reviews by default, and Close hiding it with no
// intent stored. The one-time automation notice: the first Run asks, Cancel
// starts and stores nothing, Start sets the ACTIVE intent and
// ilap_automation_ack.

const { test, expect } = require('../_fixtures.js');
const { AUTH_FILE, SEL, openExploreQueue, readSession, interceptIgnoreApi } = require('./_helpers');
const { getExtensionStorage } = require('../_extension.js');

test.use({ storageState: AUTH_FILE });

test.describe('Explore Queue — start prompt', () => {

    test('Toast appears on first visit with Run / Disable buttons', async ({ page }) => {
        await openExploreQueue(page);

        const toast = page.locator(SEL.toast);
        await expect(toast).toBeVisible({ timeout: 15000 });
        await expect(toast).toContainText(/queue helper/i);

        await expect(page.locator(SEL.runBtn)).toBeVisible();
        await expect(page.locator(SEL.disableBtn)).toBeVisible();
    });

    test('Mode badge defaults to Bad Reviews', async ({ page }) => {
        await openExploreQueue(page);

        const badge = page.locator(SEL.modeBadge);
        await expect(badge).toBeVisible({ timeout: 15000 });
        await expect(badge).toContainText(/bad reviews/i);
    });

    test('Close (✕) hides toast without setting any intent', async ({ page }) => {
        await openExploreQueue(page);

        await expect(page.locator(SEL.toast)).toBeVisible({ timeout: 15000 });
        await page.locator(SEL.closeX).click();
        await expect(page.locator(SEL.toast)).toHaveCount(0);

        const session = await page.evaluate(() => ({
            active: sessionStorage.getItem('ilap_queue_active'),
        }));
        expect(session.active).toBeNull();
    });

    test('Disable and ✕ are named buttons a keyboard reaches, and Enter on ✕ closes the toast', async ({ page }) => {
        await openExploreQueue(page);
        await expect(page.locator(SEL.toast)).toBeVisible({ timeout: 15000 });
        for (const sel of [SEL.disableBtn, SEL.closeX]) {
            expect(await page.locator(sel).evaluate(el => el.tagName)).toBe('BUTTON');
        }
        await expect(page.locator(SEL.disableBtn)).toHaveAccessibleName(/disable/i);
        await expect(page.locator(SEL.closeX)).toHaveAccessibleName('Close');
        // From Disable, Tab goes on to ✕.
        await page.locator(SEL.disableBtn).focus();
        await page.keyboard.press('Tab');
        await expect(page.locator(SEL.closeX)).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(page.locator(SEL.toast)).toHaveCount(0);
    });

    // The one-time automation notice (src/queue-common/automation-notice.js): the first Run
    // asks, a Cancel starts nothing and asks again next time, Start runs and is
    // remembered. Every ignore is route-faked.
    test('First Run asks once: Cancel starts nothing, Start runs and is remembered', async ({ page, context }) => {
        const calls = await interceptIgnoreApi(context);
        await openExploreQueue(page);
        await expect(page.locator(SEL.runBtn)).toBeVisible({ timeout: 15000 });

        await page.locator(SEL.runBtn).click();
        const notice = page.locator(SEL.notice);
        await expect(notice).toBeVisible({ timeout: 5000 });
        await expect(notice).toContainText(/4\.C/);
        await expect(notice.locator('a[href*="subscriber_agreement"]')).toHaveCount(1);
        // Centred in the viewport, with our icon in it: it must not read as Steam's.
        const box = await notice.boundingBox();
        // The client box, not the window: a page scrollbar is outside what is centred.
        const vp = await page.evaluate(() => ({
            width: document.documentElement.clientWidth, height: document.documentElement.clientHeight,
        }));
        expect(Math.abs(box.x + box.width / 2 - vp.width / 2)).toBeLessThan(3);
        expect(Math.abs(box.y + box.height / 2 - vp.height / 2)).toBeLessThan(3);
        await expect(notice.locator('img[src*="icon48.png"]')).toBeVisible();

        await page.locator(SEL.noticeCancel).click();
        await expect(notice).toHaveCount(0);
        await expect(page.locator(SEL.runBtn)).toBeVisible();   // the prompt stays
        expect((await readSession(page)).ACTIVE).toBeNull();
        expect((await getExtensionStorage(context, 'ilap_automation_ack')).ilap_automation_ack).toBeUndefined();
        expect(calls).toHaveLength(0);

        await page.locator(SEL.runBtn).click();
        await expect(notice).toBeVisible({ timeout: 5000 });
        await page.locator(SEL.noticeGo).click();
        await expect(notice).toHaveCount(0);
        await expect.poll(async () => (await readSession(page)).ACTIVE).toBe('true');
        expect((await getExtensionStorage(context, 'ilap_automation_ack')).ilap_automation_ack).toBe(true);
    });
});
