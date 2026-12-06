// SPDX-License-Identifier: GPL-3.0-or-later
//
// The widget tells the page when its panel is gone (`ilap-panel-closed`, fired
// by src/widget/main.js once the fade ends). Manual-ignore rescans on it, so
// High shoots a capsule the panel covered (the listener
// side is in manual-ignore/ai-browse.spec.js). Under reduced motion the fade
// lasts .01 ms, and the event must still come.

const { test, expect, AUTH_FILE } = require('../_fixtures.js');
const fs = require('fs');

const { searchUrl } = require('../_search.js'); // random search term per navigation

test.describe.configure({ retries: 2 }); // hover/corner-driven, like the rest of the widget suite

test.describe('widget panel closed event', () => {

    test.beforeEach(async ({ page }) => {
        test.skip(!fs.existsSync(AUTH_FILE), 'no saved Steam session — run: npm run test:auth'); // panel is login-gated
        await page.setViewportSize({ width: 1366, height: 768 });
    });

    for (const reducedMotion of ['no-preference', 'reduce']) {
        test(`a closed panel fires ilap-panel-closed once, motion ${reducedMotion}`, async ({ page }) => {
            await page.emulateMedia({ reducedMotion });
            await page.goto(searchUrl());
            await page.evaluate(() => {
                window.__panelClosed = 0;
                document.addEventListener('ilap-panel-closed', () => { window.__panelClosed++; });
            });
            await page.locator('.ilap-chevron').click();
            await expect(page.locator('.ilap-launcher')).not.toHaveClass(/stashed/);
            await page.locator('.ilap-launcher').click();
            await expect(page.locator('.ilap-panel')).toHaveClass(/open/);
            expect(await page.evaluate(() => window.__panelClosed), 'opening fires nothing').toBe(0);

            await page.mouse.click(10, 400);
            await expect(page.locator('.ilap-panel')).toBeHidden();
            await expect.poll(() => page.evaluate(() => window.__panelClosed)).toBe(1);
        });
    }
});
