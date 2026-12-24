const { test, expect } = require('../_fixtures.js');
const {
    getExtensionId,
    setExtensionStorage,
    getExtensionStorage,
    clearExtensionStorage,
    popupUrl,
} = require('../_extension.js');

// The holiday greeting (ui/snow.js): the first panel open from Jan 1 to
// Jan 4, and in zh/ko/vi from the Lunar New Year for two weeks, shows a happy
// new year in place of the name and turns the snow on unless it was turned
// off. The name, the greeting and a thanks roll as on a combination lock,
// twice round, and the greeting stays. Once a holiday. An install writes its
// time (migrate.js, absent from the --test build, so the tests seed it).

const SEEN = 'ilap_holiday_seen';
const SNOW = 'ilap_snow';

test.beforeEach(async ({ context }) => {
    await clearExtensionStorage(context);
    await setExtensionStorage(context, { ilap_surface_mode: 'popup' });
});

test.afterEach(async ({ context }) => {
    await clearExtensionStorage(context);
});

// Local time, as the panel reads the date.
async function openAt(page, context, when) {
    await page.clock.setFixedTime(new Date(when));
    await page.goto(popupUrl(await getExtensionId(context)));
    await expect(page.locator('#snow-btn')).toBeVisible();
}

const read = (context) => getExtensionStorage(context, [SEEN, SNOW]);
// The wheel's line in view.
const shown = (page) => page.locator('#ilap-greeting > .on');

test.describe('Popup — holiday greeting', () => {

    test('Jan 3: the greeting in place of the name, the snow on, once', async ({ page, context }) => {
        await openAt(page, context, '2027-01-03T12:00:00');
        await expect(shown(page)).toHaveText('Happy New Year!');
        await expect(page.locator('#ilap-title')).toBeHidden();
        // The master switch keeps the extension's name.
        await expect(page.getByRole('checkbox', { name: 'Steam Ignore Like a Pro' })).toHaveCount(1);
        await expect(page.locator('#snow-btn')).toHaveAttribute('aria-pressed', 'true');
        await expect.poll(() => read(context)).toEqual({ [SEEN]: 'ny-2027', [SNOW]: true });

        await openAt(page, context, '2027-01-04T12:00:00');
        await expect(page.locator('#ilap-title')).toBeVisible();
        await expect(page.locator('#ilap-greeting')).toHaveCount(0);
    });

    test('late on Jan 4: still greeted', async ({ page, context }) => {
        await openAt(page, context, '2027-01-04T23:30:00');
        await expect(shown(page)).toHaveText('Happy New Year!');
    });

    test('the snow turned off stays off', async ({ page, context }) => {
        await setExtensionStorage(context, { [SNOW]: false });
        await openAt(page, context, '2027-01-01T00:30:00');
        await expect(shown(page)).toHaveText('Happy New Year!');
        await expect.poll(() => read(context)).toEqual({ [SEEN]: 'ny-2027', [SNOW]: false });
        await expect(page.locator('#snow-btn')).toHaveAttribute('aria-pressed', 'false');
    });

    test('installed during the holiday: marked, not greeted', async ({ page, context }) => {
        await setExtensionStorage(context, { [SEEN]: new Date('2027-01-02T10:00:00').getTime() });
        await openAt(page, context, '2027-01-03T12:00:00');
        await expect.poll(async () => (await read(context))[SEEN]).toBe('ny-2027');
        await expect(page.locator('#ilap-greeting')).toHaveCount(0);
        expect((await read(context))[SNOW]).toBeUndefined();
    });

    test('installed before the holiday: greeted', async ({ page, context }) => {
        await setExtensionStorage(context, { [SEEN]: new Date('2026-12-20T10:00:00').getTime() });
        await openAt(page, context, '2027-01-03T12:00:00');
        await expect(shown(page)).toHaveText('Happy New Year!');
    });

    test('Jan 5 and Dec 31: no greeting, nothing written', async ({ page, context }) => {
        for (const when of ['2027-01-05T00:30:00', '2026-12-31T23:30:00']) {
            await openAt(page, context, when);
            await expect(page.locator('#ilap-title')).toBeVisible();
            await expect(page.locator('#ilap-greeting')).toHaveCount(0);
        }
        expect(await read(context)).toEqual({});
    });

    test('the Lunar New Year: greeted in Korean, an English panel is not', async ({ page, context }) => {
        await openAt(page, context, '2027-02-08T12:00:00');
        await expect(page.locator('#ilap-greeting')).toHaveCount(0);
        expect(await read(context)).toEqual({});

        await setExtensionStorage(context, { ilap_lang: 'ko', [SEEN]: 'ny-2027' });
        await openAt(page, context, '2027-02-08T12:00:00');
        await expect(shown(page)).toHaveText('새해 복 많이 받으세요!');
        await expect.poll(async () => (await read(context))[SEEN]).toBe('lunar-2027');
    });

    test('the wheel: the name, then the greeting, the thanks, twice round, then the greeting stays', async ({ page, context }) => {
        const t0 = new Date('2027-01-03T12:00:00');
        await page.clock.install({ time: t0.getTime() - 5000 });
        await page.clock.pauseAt(t0);
        await page.goto(popupUrl(await getExtensionId(context)));
        const reel = page.locator('#ilap-greeting');
        await expect(shown(page)).toHaveText('Steam Ignore Like a Pro');
        const order = [];
        for (const ms of [500, 3000, 3000, 3000, 3000, 3000, 3000, 30000]) {
            await page.clock.runFor(ms);
            order.push(await shown(page).textContent());
        }
        expect(order).toEqual(['Happy New Year!', 'Thanks for sticking with us!', 'Steam Ignore Like a Pro',
            'Happy New Year!', 'Thanks for sticking with us!', 'Steam Ignore Like a Pro',
            'Happy New Year!', 'Happy New Year!']);
        // Only the line in view is read out.
        await expect(reel.locator('[aria-hidden="false"]')).toHaveText('Happy New Year!');
        await expect(reel.locator('[aria-hidden="true"]')).toHaveCount(2);
    });

    // Every line in every language fits the header and keeps its height (no
    // jump), a long one in a smaller font or on two lines.
    test('every language: every line fits, the header keeps its height', async ({ context }) => {
        test.setTimeout(120000);
        const id = await getExtensionId(context);
        const langs = await (async () => {
            const page = await context.newPage();
            await page.goto(popupUrl(id));
            const codes = await page.evaluate(() => Object.keys(window.ILAP.i18n.DICT));
            await page.close();
            return codes;
        })();
        const bad = [];
        const sizes = [];
        for (const lang of langs) {
            await clearExtensionStorage(context);
            await setExtensionStorage(context, { ilap_surface_mode: 'popup', ilap_lang: lang });
            const page = await context.newPage();
            await page.clock.setFixedTime(new Date('2027-01-03T12:00:00'));
            await page.goto(popupUrl(id));
            await expect(page.locator('#ilap-greeting > :nth-child(3)')).toHaveText(await page.evaluate(
                (l) => window.ILAP.i18n.DICT[l].holiday_thanks, lang));
            const r = await page.evaluate(() => {
                const head = document.querySelector('h3');
                const reel = document.getElementById('ilap-greeting');
                const right = head.querySelector('.switch').getBoundingClientRect().left;
                const left = reel.getBoundingClientRect().left;
                const lines = [...reel.children].map((l) => ({
                    over: left + l.scrollWidth > right || l.scrollHeight > reel.clientHeight,
                    px: getComputedStyle(l).fontSize + (getComputedStyle(l).whiteSpace === 'normal' ? ' wrapped' : ''),
                }));
                const withWheel = head.getBoundingClientRect().height;
                reel.hidden = true;
                document.getElementById('ilap-title').hidden = false;
                return { lines, withWheel, withName: head.getBoundingClientRect().height };
            });
            r.lines.forEach((l, i) => { if (l.over) bad.push(`${lang} line ${i} ${l.px}`); });
            if (r.withWheel !== r.withName) bad.push(`${lang} ${r.withWheel} vs ${r.withName}`);
            sizes.push(`${lang}: ${r.lines.map((l) => l.px).join(', ')}`);
            await page.close();
        }
        console.log(sizes.join('\n'));
        expect(bad).toEqual([]);
    });

    // As in the widget, whose panel has no width until it opens: the greeting
    // goes into a hidden header and is fitted once the header shows.
    test('a header hidden at first: the longest greeting is fitted once it shows', async ({ page, context }) => {
        await setExtensionStorage(context, { ilap_lang: 'ja' });
        // Before the popup's own DOMContentLoaded handler, whose storage read
        // puts the greeting in.
        await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
            const hide = document.createElement('style');
            hide.id = 'test-hide';
            hide.textContent = 'h3 { display: none !important; }';
            document.head.append(hide);
        }));
        await page.clock.setFixedTime(new Date('2027-01-03T12:00:00'));
        await page.goto(popupUrl(await getExtensionId(context)));
        const greeting = page.locator('#ilap-greeting > :nth-child(2)');
        await expect(greeting).toHaveText('あけましておめでとうございます！');
        await page.evaluate(() => document.getElementById('test-hide').remove());
        // Polled: the fit runs from a ResizeObserver, on the frame after the header shows.
        const px = () => greeting.evaluate((g) => parseFloat(getComputedStyle(g).fontSize));
        await expect.poll(px).toBeLessThan(15);
        expect(await px()).toBeGreaterThanOrEqual(11);
        expect(await page.locator('h3').evaluate((h) => h.scrollWidth <= h.clientWidth)).toBe(true);
    });
});
