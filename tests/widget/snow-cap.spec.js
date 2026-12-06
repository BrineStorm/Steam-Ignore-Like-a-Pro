// The launcher's snow cap (ui/snow.js, popup.css) shows only while the snow is
// on. Off by default, on and off again by the panel's snowflake, and by
// ilap_snow written elsewhere (the toolbar popup).

const { test, expect } = require('../_fixtures.js');
const { setExtensionStorage, getExtensionStorage } = require('../_extension.js');
const { searchUrl } = require('../_search.js'); // random search term per navigation

const SNOW_KEY = 'ilap_snow';
const STATE_KEY = 'ilap_widget_expanded_ts';

// Retried like the rest of the widget suite: hover-driven, and the widget shares
// the top-right corner with Steam's header (see collapse.spec.js).
test.describe.configure({ retries: 2 });

// The launcher's ::after: its content and background image.
const capOf = (page) => page.locator('.ilap-launcher').evaluate((el) => {
    const s = getComputedStyle(el, '::after');
    return { content: s.content, image: s.backgroundImage };
});
const hasCap = async (page) => {
    const cap = await capOf(page);
    return cap.content !== 'none' && cap.image.startsWith('url(');
};

test.describe('on-page widget — snow cap', () => {

    test('no cap while the snow is off, the snowflake puts it on and takes it off', async ({ context, page }) => {
        await page.goto(searchUrl());
        await setExtensionStorage(context, { [STATE_KEY]: Date.now() });
        await page.reload();
        await expect(page.locator('.ilap-launcher')).toBeVisible();
        expect((await getExtensionStorage(context, [SNOW_KEY]))[SNOW_KEY]).toBeUndefined();
        expect(await hasCap(page)).toBe(false);

        await page.locator('.ilap-launcher').click();
        await expect(page.locator('.ilap-panel')).toHaveClass(/open/);
        const flake = page.locator('.ilap-panel #snow-btn');
        await flake.click();
        await expect(flake).toHaveAttribute('aria-pressed', 'true');
        await expect.poll(() => hasCap(page)).toBe(true);

        await flake.click();
        await expect(flake).toHaveAttribute('aria-pressed', 'false');
        await expect.poll(() => hasCap(page)).toBe(false);
        expect((await getExtensionStorage(context, [SNOW_KEY]))[SNOW_KEY]).toBe(false);
    });

    test('the snow turned on and off elsewhere puts the cap on and off on an open page', async ({ context, page }) => {
        await page.goto(searchUrl());
        await setExtensionStorage(context, { [STATE_KEY]: Date.now() });
        await page.reload();
        await expect(page.locator('.ilap-launcher')).toBeVisible();

        await setExtensionStorage(context, { [SNOW_KEY]: true });
        await expect.poll(() => hasCap(page)).toBe(true);
        await setExtensionStorage(context, { [SNOW_KEY]: false });
        await expect.poll(() => hasCap(page)).toBe(false);
    });
});
