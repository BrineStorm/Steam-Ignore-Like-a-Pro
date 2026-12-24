const { test, expect } = require('../_fixtures.js');
const {
    getExtensionId,
    setExtensionStorage,
    getExtensionStorage,
    clearExtensionStorage,
    popupUrl,
} = require('../_extension.js');

// The dot on a menu an update brought something new into (src/news.js,
// ui/popup_news.js). migrate.js writes `{}` on an update (the --test build has
// no migration, so the tests seed it). Opening a menu writes it seen, and its
// dots stay up until it shuts.

const KEY = 'ilap_news_seen';

test.beforeEach(async ({ context }) => {
    await clearExtensionStorage(context);
    await setExtensionStorage(context, { ilap_surface_mode: 'popup' });
});

test.afterEach(async ({ context }) => {
    await clearExtensionStorage(context);
});

async function open(page, context) {
    await page.goto(popupUrl(await getExtensionId(context)));
}

test.describe('Popup — news dots', () => {

    test('nothing stored (a fresh install or the test build): no dots', async ({ page, context }) => {
        await open(page, context);
        await expect(page.locator('#tab-ai')).toBeVisible();
        await expect(page.locator('.tab.has-news')).toHaveCount(0);
    });

    test('the gear: lit after an update, its new rows too, gone once the settings shut', async ({ page, context }) => {
        await setExtensionStorage(context, { [KEY]: {} });
        await open(page, context);
        const gear = page.locator('#settings-btn');
        await expect(gear).toHaveClass(/\bhas-news\b/);
        await expect(page.locator('#tab-ai')).toHaveClass(/\bhas-news\b/);

        await gear.click();
        await expect(page.locator('#popup-root')).toHaveClass(/\bset-in\b/);
        for (const id of ['#trail-label', '#dlc-follow-label', '#set-tab-lang']) {
            await expect(page.locator(id)).toHaveClass(/\bnews\b/);
        }
        await expect.poll(async () => (await getExtensionStorage(context, [KEY]))[KEY]).toEqual({ gear: '1.4.1' });
        await expect(gear).toHaveClass(/\bhas-news\b/);

        await page.locator('#settings-back').click();
        await expect(gear).not.toHaveClass(/\bhas-news\b/);
        await expect(page.locator('#tab-ai')).toHaveClass(/\bhas-news\b/);
        // The rows keep theirs through the slide and lose them by the next open.
        await expect(page.locator('#popup-root')).not.toHaveClass(/\bset-on\b/);
        await gear.click();
        await expect(page.locator('#popup-root')).toHaveClass(/\bset-in\b/);
        await expect(page.locator('#trail-label')).not.toHaveClass(/\bnews\b/);
        await page.locator('#settings-back').click();

        // Seen for good: the next open shows none on the gear.
        await open(page, context);
        await expect(page.locator('#tab-ai')).toHaveClass(/\bhas-news\b/);
        await expect(gear).not.toHaveClass(/\bhas-news\b/);
    });

    test('the AI tab: its new rows lit while open, all gone once it shuts', async ({ page, context }) => {
        // The new row shows from High up.
        await setExtensionStorage(context, { [KEY]: { gear: '1.4.1' }, ilap_ai_level: 3 });
        await open(page, context);
        const tab = page.locator('#tab-ai');
        await expect(tab).toHaveClass(/\bhas-news\b/);
        await expect(page.locator('#settings-btn')).not.toHaveClass(/\bhas-news\b/);

        await tab.click();
        const pane = page.locator('#ai-tab-pane');
        await expect(pane.locator('.ai-check-name[data-box="removed"]')).toHaveClass([/\bnews\b/, /\bnews\b/]);
        await expect.poll(async () => (await getExtensionStorage(context, [KEY]))[KEY]).toEqual({ gear: '1.4.1', ai: '1.4.2' });

        await tab.click();
        await expect(tab).not.toHaveClass(/\bhas-news\b/);
        await tab.click();
        await expect(pane.locator('.ai-high .ai-check-name[data-box="removed"]')).toBeVisible();
        await expect(pane.locator('.news')).toHaveCount(0);
    });

    test('a row\'s dot never adds a line to it, in any language', async ({ page, context }) => {
        // It hangs past the line's end (popup.css .news::after): in ja and hu a
        // label that fills its line would push the dot to a line of its own.
        test.setTimeout(180 * 1000);
        await setExtensionStorage(context, { [KEY]: {}, ilap_ai_level: 3 });
        await open(page, context);
        const codes = await page.evaluate(() => window.ILAP.i18n.getLanguages().filter(l => l.translated).map(l => l.code));
        // Each lit row's height with its dot and without.
        const grown = () => page.evaluate(() => [...document.querySelectorAll('.news')]
            .filter(el => el.getClientRects().length)
            .map((el) => {
                const on = el.getBoundingClientRect().height;
                el.classList.remove('news');
                const off = el.getBoundingClientRect().height;
                el.classList.add('news');
                return on > off ? `${el.id || el.dataset.box}: ${off} → ${on}` : null;
            }).filter(Boolean));
        for (const code of codes) {
            await setExtensionStorage(context, { ilap_lang: code, [KEY]: {} });
            await page.reload();
            await expect(page.locator('html')).toHaveAttribute('lang', code);
            await page.locator('#settings-btn').click();
            await expect(page.locator('#popup-root')).toHaveClass(/\bset-in\b/);
            await expect(page.locator('#trail-label')).toHaveClass(/\bnews\b/);
            expect(await grown(), `settings rows (${code})`).toEqual([]);
            await page.locator('#settings-back').click();
            await expect(page.locator('#popup-root')).not.toHaveClass(/\bset-on\b/);
            await page.locator('#tab-ai').click();
            await expect(page.locator('#ai-tab-pane .ai-check-name[data-box="removed"]').first()).toHaveClass(/\bnews\b/);
            expect(await grown(), `AI tab rows (${code})`).toEqual([]);
        }
    });

    test('a menu seen up to an older release lights again', async ({ page, context }) => {
        await setExtensionStorage(context, { [KEY]: { gear: '1.4.0', ai: '1.4.2' } });
        await open(page, context);
        await expect(page.locator('#settings-btn')).toHaveClass(/\bhas-news\b/);
        await expect(page.locator('#tab-ai')).not.toHaveClass(/\bhas-news\b/);
    });

    test('the toolbar icon: a small round blue dot drawn into it while news waits, the plain icon once seen', async ({ page, context }) => {
        // The --test build has no background, so the popup page runs the file:
        // the same canvas and action API.
        await open(page, context);
        await page.evaluate(() => {
            window.__icons = [];
            const set = chrome.action.setIcon.bind(chrome.action);
            chrome.action.setIcon = (d) => {
                const img = d.imageData && d.imageData[16];
                const px = (x, y) => Array.from(img.data.slice((y * 16 + x) * 4, (y * 16 + x) * 4 + 4));
                window.__icons.push(img ? { sizes: Object.keys(d.imageData), dot: px(13, 13), off: px(9, 13) } : { path: true });
                return set(d);
            };
        });
        const last = () => page.evaluate(() => window.__icons[window.__icons.length - 1] || null);
        await setExtensionStorage(context, { [KEY]: {} });
        await page.addScriptTag({ url: '../src/news-badge.js' });
        await expect.poll(last).toEqual({ sizes: ['16', '32'], dot: [0x45, 0xa1, 0xfa, 255], off: expect.anything() });
        // Two thirds of the way in along the bottom, the icon shows through.
        expect((await last()).off).not.toEqual([0x45, 0xa1, 0xfa, 255]);
        await setExtensionStorage(context, { [KEY]: { gear: '99.0.0', ai: '99.0.0' } });
        await expect.poll(last).toEqual({ path: true });
    });
});
