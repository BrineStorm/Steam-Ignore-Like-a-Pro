// The launcher's icon fills it up to its outline, with no seam between them.

const { test, expect } = require('../_fixtures.js');
const { setExtensionStorage } = require('../_extension.js');
const { searchUrl } = require('../_search.js'); // random search term per navigation

const STATE_KEY = 'ilap_widget_expanded_ts';

test.describe.configure({ retries: 2 });

test('the launcher icon reaches its outline on every side', async ({ context, page }) => {
    await page.goto(searchUrl());
    await setExtensionStorage(context, { [STATE_KEY]: Date.now() });
    await page.reload();
    const launcher = page.locator('.ilap-launcher');
    await expect(launcher).toBeVisible();
    const gaps = await launcher.evaluate((el) => {
        const b = el.getBoundingClientRect();
        const i = el.querySelector('img').getBoundingClientRect();
        const s = getComputedStyle(el);
        const w = (side) => parseFloat(s[`border${side}Width`]);
        return [i.left - b.left - w('Left'), b.right - i.right - w('Right'),
            i.top - b.top - w('Top'), b.bottom - i.bottom - w('Bottom')].map(g => Math.round(g * 100) / 100 + 0);   // + 0 turns Firefox's -0 into 0
    });
    expect(gaps).toEqual([0, 0, 0, 0]);
});
