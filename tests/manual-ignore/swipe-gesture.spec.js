const { test, expect } = require('../_fixtures.js');
const path = require('path');
const {
    SEL,
    DRAIN_TIMEOUT,
    installContextMenuSpy,
    readContextMenuSpy,
    rightClickSwipe,
    rightClickZigzag,
    spyTrails,
    pickFirstRow,
    searchRow,
    gotoWithStubs,
    miJob,
    greyOut,
    pickSteamGreyedRow,
    interceptIgnoreApi,
    routeUserdata,
} = require('./_helpers');
const { clearExtensionStorage, setExtensionStorage, getExtensionStorage } = require('../_extension.js');
const { searchUrl } = require('../_search.js');

// Search results give us a stable list of rows — easiest surface to land a swipe
// on without fighting React layouts. Each row is itself the /app/ link. The term
// is randomized per navigation (see _search.js) — any of them returns game rows.

// Sets up the Steam route stubs, navigates, and returns the live calls array.
async function gotoSearch(page, context) {
    const calls = await gotoWithStubs(page, context, searchUrl());
    await installContextMenuSpy(page);
    return calls;
}

test.beforeEach(async ({ context }) => {
    await clearExtensionStorage(context);
});

test.afterEach(async ({ context }) => {
    await clearExtensionStorage(context);
});

test.describe('Manual Ignore — swipe gesture', () => {

    test('Right-click + swipe RIGHT triggers default ignore (reason=0)', async ({ page, context }) => {
        const calls = await gotoSearch(page, context);

        const { link, appid } = await pickFirstRow(page);
        await rightClickSwipe(page, link, 60);

        await expect.poll(() => calls.length, { timeout: DRAIN_TIMEOUT }).toBe(1);
        expect(calls[0].appid).toBe(appid);
        expect(calls[0].reason).toBe(0);

        await expect(searchRow(page, appid).locator(SEL.overlay)).toBeVisible({ timeout: DRAIN_TIMEOUT });
    });

    test('Right-click + swipe LEFT triggers Already Played ignore (reason=2)', async ({ page, context }) => {
        const calls = await gotoSearch(page, context);

        const { link, appid } = await pickFirstRow(page);
        await rightClickSwipe(page, link, -60);

        await expect.poll(() => calls.length, { timeout: DRAIN_TIMEOUT }).toBe(1);
        expect(calls[0].appid).toBe(appid);
        expect(calls[0].reason).toBe(2);

        // reason=2 paints the badge background blue (#4072CB — see BadgeFactory).
        const badge = searchRow(page, appid).locator(SEL.overlay);
        await expect(badge).toBeVisible({ timeout: DRAIN_TIMEOUT });
        const bg = await badge.evaluate(el => el.style.backgroundColor);
        expect(bg.replace(/\s/g, '')).toBe('rgb(64,114,203)');
    });

    test('the badge names the ignore once, in words, on hover', async ({ page, context }) => {
        const calls = await gotoSearch(page, context);

        const { link, appid } = await pickFirstRow(page);
        await rightClickSwipe(page, link, 60);
        await expect.poll(() => calls.length, { timeout: DRAIN_TIMEOUT }).toBe(1);

        const row = searchRow(page, appid);
        const badge = row.locator(SEL.overlay);
        await expect(badge).toBeVisible({ timeout: DRAIN_TIMEOUT });
        // One tooltip, the floating one, in words. The badge has none of its own.
        await expect(badge).not.toHaveAttribute('data-ilap-tip');
        await expect(badge.locator('.ilap-tooltip')).toHaveCount(0);
        // The row cut off at the badge's top, as the box around a bundle's small
        // capsules cuts what rises over them, leaves the tooltip whole.
        await badge.evaluate((el) => {
            const row = el.closest('a');
            const cut = el.getBoundingClientRect().top - row.getBoundingClientRect().top;
            row.style.clipPath = `inset(${cut}px 0 0 0)`;
        });
        // The tooltip goes at a scroll, so the page first comes to rest with the
        // badge in view. Then the pointer comes onto it from off the row: the
        // swipe may have left it where the badge came up.
        await page.mouse.move(0, 0);
        await badge.scrollIntoViewIfNeeded();
        await expect.poll(async () => {
            const y = await page.evaluate(() => window.scrollY);
            await page.waitForTimeout(200);
            return y === await page.evaluate(() => window.scrollY);
        }).toBe(true);
        const at = await badge.boundingBox();
        await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
        const tip = page.locator('.ilap-tooltip-floating.show');
        await expect(tip).toHaveCount(1);
        await expect(tip).toHaveText('Ignore applied');
        await expect(tip).toBeVisible();
        // Out on <body>, above the badge, ending at its right edge.
        expect(await tip.evaluate(el => el.parentElement === document.body)).toBe(true);
        const [t, b] = await Promise.all([tip.boundingBox(), badge.boundingBox()]);
        expect(t.y + t.height).toBeLessThanOrEqual(b.y);
        expect(Math.abs(t.x + t.width - (b.x + b.width))).toBeLessThan(1);
    });

    test('Short swipe (< threshold) does NOT trigger ignore', async ({ page, context }) => {
        const calls = await gotoSearch(page, context);

        const { link } = await pickFirstRow(page);
        // 20px is well below the 40px threshold in SwipeGestureDetector.
        await rightClickSwipe(page, link, 20);
        // Give the enqueue a beat in case it would fire.
        await page.waitForTimeout(400);

        // The queue is the real evidence: the POST is seconds behind the
        // gesture now, so "no call yet" would also be true for a swipe that
        // wrongly enqueued and is merely still waiting for its gate slot.
        expect(await miJob(context)).toBeNull();
        expect(calls).toHaveLength(0);
        await expect(page.locator(SEL.overlay)).toHaveCount(0);
    });

    test('Master toggle OFF: swipe is fully inert', async ({ page, context }) => {
        await setExtensionStorage(context, { ilap_master_enabled: false });
        const calls = await gotoSearch(page, context);
        // ConfigService.listen() debounces via chrome.storage.onChanged on init —
        // give it a moment to ingest the pre-set value.
        await page.waitForTimeout(300);

        const { link } = await pickFirstRow(page);
        await rightClickSwipe(page, link, 60);
        await page.waitForTimeout(400);

        expect(await miJob(context)).toBeNull();
        expect(calls).toHaveLength(0);
        await expect(page.locator(SEL.overlay)).toHaveCount(0);
    });

    test('Default and platform swipes are isolated: when platform=off, left swipe is no-op', async ({ page, context }) => {
        // Default stays at swipeRight, platform explicitly disabled.
        await setExtensionStorage(context, {
            ilap_shortcut_key: 'swipeRight',
            ilap_platform_key: 'off',
        });
        const calls = await gotoSearch(page, context);
        await page.waitForTimeout(300);

        const { link, appid } = await pickFirstRow(page);

        // Left swipe matches neither default nor platform — must do nothing.
        await rightClickSwipe(page, link, -60);
        await page.waitForTimeout(400);
        expect(await miJob(context)).toBeNull();
        expect(calls).toHaveLength(0);

        // Right swipe still works as the default action.
        await rightClickSwipe(page, link, 60);
        await expect.poll(() => calls.length, { timeout: DRAIN_TIMEOUT }).toBe(1);
        expect(calls[0].appid).toBe(appid);
        expect(calls[0].reason).toBe(0);
    });

    test('Default-only mapping: when default=off, right swipe is no-op but platform left still works', async ({ page, context }) => {
        await setExtensionStorage(context, {
            ilap_shortcut_key: 'off',
            ilap_platform_key: 'swipeLeft',
        });
        const calls = await gotoSearch(page, context);
        await page.waitForTimeout(300);

        const { link, appid } = await pickFirstRow(page);

        await rightClickSwipe(page, link, 60);
        await page.waitForTimeout(400);
        expect(await miJob(context)).toBeNull();
        expect(calls).toHaveLength(0);

        await rightClickSwipe(page, link, -60);
        await expect.poll(() => calls.length, { timeout: DRAIN_TIMEOUT }).toBe(1);
        expect(calls[0].appid).toBe(appid);
        expect(calls[0].reason).toBe(2);
    });

    test('Successful gesture suppresses the native context menu', async ({ page, context }) => {
        // Both orderings end cancelled. Chromium fires the menu after mouse-up,
        // where the recognised gesture's latch swallows it; Playwright's Firefox
        // fires it at mouse-DOWN, the way Linux and macOS do, where the detector
        // cancels a menu that arrives on a capsule with the button still held.
        // On Linux Chromium fires it at mouse-down too (the WSL run), so there the
        // at-press branch is the one this test proves.
        await gotoSearch(page, context);

        const { link } = await pickFirstRow(page);
        await rightClickSwipe(page, link, 60);
        await page.waitForTimeout(200);

        const spy = await readContextMenuSpy(page);
        expect(spy.fired).toBeGreaterThan(0);
        expect(spy.prevented).toBe(spy.fired);
        if (process.platform === 'linux') expect(spy.atPress).toBe(spy.fired);
    });

    test('Dedup: second swipe on the same capsule does not fire another API call', async ({ page, context }) => {
        const calls = await gotoSearch(page, context);

        const { link, appid } = await pickFirstRow(page);
        await rightClickSwipe(page, link, 60);
        await expect.poll(() => calls.length, { timeout: DRAIN_TIMEOUT }).toBe(1);
        await rightClickSwipe(page, link, 60);
        await page.waitForTimeout(300);

        expect(calls).toHaveLength(1);
        expect(calls[0].appid).toBe(appid);
    });
});

test.describe('Manual Ignore — the gesture trail', () => {
    // The trail is on unless its switch is off.
    test.beforeEach(async ({ context }) => {
        await setExtensionStorage(context, { ilap_gesture_trail: true });
    });

    test('no trail with the switch off', async ({ page, context }) => {
        await setExtensionStorage(context, { ilap_gesture_trail: false });
        const trails = await spyTrails(page);
        const calls = await gotoSearch(page, context);
        const { link } = await pickFirstRow(page);
        await rightClickSwipe(page, link, 80);
        await expect.poll(async () => (await miJob(context)) !== null || calls.length > 0).toBe(true);
        await page.waitForTimeout(500);
        expect(await trails()).toEqual([]);
    });

    test('a swipe right leaves a red trail from press to release, which goes within a second', async ({ page, context }) => {
        const trails = await spyTrails(page);
        await gotoSearch(page, context);
        const { link } = await pickFirstRow(page);
        await rightClickSwipe(page, link, 80);

        await expect.poll(async () => (await trails()).length).toBe(1);
        const [t] = await trails();
        expect(t.kind).toBe('ignore');
        // From the press to the release, on the page.
        expect(Math.round(t.to[0] - t.from[0])).toBe(80);
        expect(Math.abs(t.to[1] - t.from[1])).toBeLessThan(1);
        await expect.poll(async () => (await trails())[0].goneAt !== null, { timeout: 3000 }).toBe(true);
        const [done] = await trails();
        expect(done.goneAt - done.at).toBeLessThan(1500);
        await expect(page.locator('.ilap-gesture-trail')).toHaveCount(0);
    });

    test('a swipe that leaves the capsule is cut at its edge, at the angle it was made', async ({ page, context }) => {
        const trails = await spyTrails(page);
        await gotoSearch(page, context);
        const { link } = await pickFirstRow(page);
        // Centred, so a row further down still has the swipe's release inside the window.
        await link.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        const box = await link.boundingBox();
        const y0 = await page.evaluate(() => window.scrollY);
        await rightClickSwipe(page, link, 90, 300);

        await expect.poll(async () => (await trails()).length).toBe(1);
        const [t] = await trails();
        expect(t.to[1]).toBeCloseTo(box.y + y0 + box.height, 0);
        expect((t.to[1] - t.from[1]) / (t.to[0] - t.from[0])).toBeCloseTo(300 / 90, 1);
    });

    test('a gesture let go after Steam dropped its hover preview draws on the capsule under it', async ({ page }) => {
        // Steam removes the preview, links and all, once the pointer leaves it.
        // The trail module alone, on a page of two capsules and a preview of the first.
        await page.setContent(`<body style="margin:0">
            <a href="https://store.steampowered.com/app/111/X/" style="position:absolute;left:40px;top:40px;width:420px;height:220px"></a>
            <a href="https://store.steampowered.com/app/222/Y/" style="position:absolute;left:520px;top:40px;width:420px;height:220px"></a></body>`);
        await page.addStyleTag({ path: path.join(__dirname, '..', '..', 'styles', 'styles.css') });
        await page.addScriptTag({ path: path.join(__dirname, '..', '..', 'src', 'manual-ignore', 'shot.js') });
        const drawn = await page.evaluate(() => {
            const T = new window.ILAP.ManualIgnore.GestureTrail({ enabled: () => true, reduceMotion: () => false });
            const gone = () => {
                const a = document.body.appendChild(document.createElement('div')).appendChild(document.createElement('a'));
                a.href = 'https://store.steampowered.com/app/111/X/?snr=hover';
                a.parentElement.remove();
                return a;
            };
            // Left first, then far off to the right and down.
            let a = gone();
            T.draw([[200, 120], [150, 100], [120, 150], [700, 500], [900, 520]], 'unignore', T.at(a, a, [200, 120]));
            a = gone();
            T.draw([[200, 120], [600, 200], [1200, 600]], 'ignore', T.at(a, a, [200, 120]));
            return [...document.querySelectorAll('.ilap-gesture-trail')].map(n => ({
                form: n.dataset.form, from: n.dataset.from.split(',').map(Number), to: n.dataset.to.split(',').map(Number),
            }));
        });
        // The un-ignore: the half ellipse from twelve o'clock down to six on the
        // first capsule, its flat side midway between where the hand began
        // and where it left the capsule, bulging left the way the path bulged.
        const [arc, bar] = drawn;
        expect(arc.form).toBe('arc');
        expect(arc.from[0]).toBe(arc.to[0]);
        expect(arc.from[0]).toBeCloseTo(160, 0);
        expect(arc.from[1] + arc.to[1]).toBeCloseTo(250, 0);
        expect(arc.from[1]).toBeLessThan(arc.to[1]);
        // The ignore stops at that capsule's edge.
        expect(bar.to[0]).toBeLessThanOrEqual(460);
    });

    test('an arc from six o\'clock over nine to twelve draws the left half, one over three the right', async ({ page }) => {
        await page.setContent(`<body style="margin:0">
            <a id="c" href="https://store.steampowered.com/app/111/X/" style="position:absolute;left:40px;top:40px;width:420px;height:220px"></a></body>`);
        await page.addStyleTag({ path: path.join(__dirname, '..', '..', 'styles', 'styles.css') });
        await page.addScriptTag({ path: path.join(__dirname, '..', '..', 'src', 'manual-ignore', 'shot.js') });
        const drawn = await page.evaluate(() => {
            const T = new window.ILAP.ManualIgnore.GestureTrail({ enabled: () => true, reduceMotion: () => false });
            const c = document.getElementById('c');
            // Pressed at (250, 220), round over to 9 or 3 o'clock, let go past twelve.
            const arc = (dir) => Array.from({ length: 41 }, (_, i) => {
                const phi = Math.PI * (1 + 1.15 * i / 40);
                return [250 + dir * 50 * Math.sin(phi), 170 - 50 * Math.cos(phi)];
            });
            T.draw(arc(1), 'unignore', T.at(c, c, [250, 220]));
            T.draw(arc(-1), 'unignore', T.at(c, c, [250, 220]));
            return [...document.querySelectorAll('.ilap-gesture-trail svg')].map(svg => {
                const r = svg.getBoundingClientRect(), n = svg.closest('.ilap-gesture-trail');
                return { from: n.dataset.from.split(',').map(Number), to: n.dataset.to.split(',').map(Number), left: r.left, right: r.right };
            });
        });
        const [cw, ccw] = drawn;
        // Both start at six o'clock, the way the hand went, their flat side by the press.
        for (const t of drawn) {
            expect(t.from[1]).toBeGreaterThan(t.to[1]);
            expect(Math.abs(t.from[0] - 250)).toBeLessThan(20);
        }
        expect((cw.left + cw.right) / 2).toBeLessThan(cw.from[0] - 20);
        expect((ccw.left + ccw.right) / 2).toBeGreaterThan(ccw.from[0] + 20);
    });

    test('a gesture begun on the title strip of a hover preview draws over the whole preview', async ({ page }) => {
        // Steam's preview splits its game between the video and thin links under it.
        await page.setContent(`<body style="margin:0"><div popover="manual" style="margin:0;padding:0;border:0;inset:0;width:100vw;height:100vh;background:none">
            <a id="v" href="https://store.steampowered.com/app/111/X/" style="position:absolute;left:40px;top:40px;width:420px;height:220px"></a>
            <a id="t" href="https://store.steampowered.com/app/111/X/?snr=t" style="position:absolute;left:40px;top:270px;width:420px;height:20px"></a></div></body>`);
        await page.addStyleTag({ path: path.join(__dirname, '..', '..', 'styles', 'styles.css') });
        await page.addScriptTag({ path: path.join(__dirname, '..', '..', 'src', 'manual-ignore', 'shot.js') });
        const drawn = await page.evaluate(() => {
            document.querySelector('[popover]').showPopover();
            const T = new window.ILAP.ManualIgnore.GestureTrail({ enabled: () => true, reduceMotion: () => false });
            const t = document.getElementById('t');
            T.draw([[100, 280], [180, 282], [110, 284]], 'unignore', T.at(t, t, [100, 280]));
            T.draw([[100, 280], [300, 285], [900, 290]], 'ignore', T.at(t, t, [100, 280]));
            return [...document.querySelectorAll('.ilap-gesture-trail')].map(n => ({
                form: n.dataset.form, from: n.dataset.from.split(',').map(Number), to: n.dataset.to.split(',').map(Number),
            }));
        });
        const [arc, bar] = drawn;
        // The arc has the room of the video and the strip, 40 to 290, in place of a flat ">" on the strip.
        expect(arc.form).toBe('arc');
        expect(arc.to[1]).toBeLessThanOrEqual(290);
        expect(arc.to[1] - arc.from[1]).toBeCloseTo(72, 0);
        // The bar starts where the hand did and stops at the preview's edge.
        expect(bar.from).toEqual([100, 280]);
        expect(bar.to[0]).toBeGreaterThan(440);
        expect(bar.to[0]).toBeLessThanOrEqual(460);
    });

    test('a swipe left leaves a blue one', async ({ page, context }) => {
        const trails = await spyTrails(page);
        await gotoSearch(page, context);
        const { link } = await pickFirstRow(page);
        await rightClickSwipe(page, link, -80);
        await expect.poll(async () => (await trails()).map(t => t.kind)).toEqual(['played']);
    });

    test('no trail for an un-ignore that does not take, a swipe too short, or with reduced motion', async ({ page, context }) => {
        const trails = await spyTrails(page);
        await gotoSearch(page, context);
        const { link } = await pickFirstRow(page);
        await rightClickZigzag(page, link);
        await rightClickSwipe(page, link, 20);
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await rightClickSwipe(page, link, 80);
        await page.waitForTimeout(500);
        expect(await trails()).toEqual([]);
    });
});

// A right swipe on a greyed row whose reason Steam already has (0). The gesture
// reads userdata before it decides, so that read is the sign it has decided.
async function swipeWithSteamsReason(page, link) {
    const read = page.waitForRequest(/\/dynamicstore\/userdata\//, { timeout: 5000 });
    await rightClickSwipe(page, link, 60);
    await read;
    await page.waitForTimeout(400);
}

test.describe('Manual Ignore — a capsule Steam already greys out', () => {
    // The game is on the account's list: the extension's userdata read says so
    // too, with reason 0 (Default). A gesture with another reason changes it
    // and tints Steam's own IGNORED flag in its colour instead of painting a
    // badge; one with the reason Steam has changes nothing and shows nothing.
    async function greyedRow(page, context) {
        const calls = await gotoSearch(page, context);
        const { link, appid } = await pickFirstRow(page);
        await greyOut(link);
        await routeUserdata(context, [appid], 0);
        const flag = link.locator('.ds_ignored_flag');
        expect((await flag.boundingBox()).width).toBeGreaterThan(0);
        return { calls, link, appid, flag };
    }

    test('swipe RIGHT with the reason Steam has: nothing queued, sent or shown', async ({ page, context }) => {
        const { calls, link, appid } = await greyedRow(page, context);

        await swipeWithSteamsReason(page, link);
        expect(await miJob(context)).toBeNull();
        expect(calls).toHaveLength(0);
        await expect(link).not.toHaveClass(/ilap-steam-tint/);
        await expect(searchRow(page, appid).locator(SEL.overlay)).toHaveCount(0);
    });

    test('swipe LEFT changes the reason: one POST with reason 2, flag blue, not counted', async ({ page, context }) => {
        const { calls, link, appid, flag } = await greyedRow(page, context);

        await rightClickSwipe(page, link, -60);
        await expect(link).toHaveClass(/ilap-steam-tint-played/, { timeout: 5000 });
        // Polled: Steam's flag transitions its background.
        await expect.poll(() => flag.evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgb(64, 114, 203)');
        await expect(searchRow(page, appid).locator(SEL.overlay)).toHaveCount(0);

        await expect.poll(() => calls.length, { timeout: DRAIN_TIMEOUT }).toBe(1);
        expect(calls[0]).toMatchObject({ appid, reason: 2, remove: false });
        // In Last Ignored, but out of the total and out of Undo.
        await expect.poll(async () => (await getExtensionStorage(context, 'ilap_last_ignored_name'))
            .ilap_last_ignored_name, { timeout: 5000 }).toBeTruthy();
        const after = await getExtensionStorage(context, ['ilap_ignored_count', 'ilap_ignore_log_c0']);
        expect(after.ilap_ignored_count).toBeUndefined();
        expect(after.ilap_ignore_log_c0).toBeUndefined();
    });
});

test.describe('Manual Ignore — a capsule greyed by Steam itself', () => {
    // Same two cases on Steam's own markup: a game the account really ignores,
    // shown greyed with "Hide ignored items" off. The extension's userdata read
    // is stubbed to the reason Steam has, and the POST never leaves the browser.
    async function steamGreyedRow(page, context) {
        const calls = await interceptIgnoreApi(context);
        const row = await pickSteamGreyedRow(page, context);
        await routeUserdata(context, [row.appid], 0);
        await expect(row.link).toHaveClass(/\bds_ignored\b/);
        expect((await row.flag.boundingBox()).width).toBeGreaterThan(0);
        return { calls, ...row };
    }

    test('swipe RIGHT with the reason Steam has: nothing queued, sent or shown', async ({ page, context }) => {
        const { calls, link, appid, flag } = await steamGreyedRow(page, context);

        await swipeWithSteamsReason(page, link);
        expect(await miJob(context)).toBeNull();
        expect(calls).toHaveLength(0);
        await expect(link).not.toHaveClass(/ilap-steam-tint/);
        await expect(searchRow(page, appid).locator(SEL.overlay)).toHaveCount(0);
        // Nothing to explain: the flag stays Steam's, greyed, with no tooltip.
        await flag.hover();
        await page.waitForTimeout(2000);   // past the tooltip's 1.5 s dwell
        await expect(link).toHaveCSS('opacity', '0.3');
        await expect(page.locator('.ilap-tooltip-floating.show')).toHaveCount(0);
    });

    test('swipe LEFT changes the reason: one POST with reason 2, flag blue', async ({ page, context }) => {
        const { calls, link, appid, flag } = await steamGreyedRow(page, context);

        await rightClickSwipe(page, link, -60);
        await expect(link).toHaveClass(/ilap-steam-tint-played/, { timeout: 5000 });
        await expect.poll(() => flag.evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgb(64, 114, 203)');
        await expect(searchRow(page, appid).locator(SEL.overlay)).toHaveCount(0);

        // Hovered, the flag surfaces from Steam's grey and explains itself.
        await flag.hover();
        await expect(link).toHaveCSS('opacity', '1');
        const tip = page.locator('.ilap-tooltip-floating.show');
        await expect(tip).toBeVisible({ timeout: 5000 });
        await expect(tip).toContainText('Already Played');
        await page.mouse.move(0, 0);
        await expect(tip).toHaveCount(0);

        await expect.poll(() => calls.length, { timeout: DRAIN_TIMEOUT }).toBe(1);
        expect(calls[0]).toMatchObject({ appid, reason: 2, remove: false });

        // Blue again on the flag this tab made blue: nothing queued or sent.
        await expect.poll(() => miJob(context), { timeout: DRAIN_TIMEOUT }).toBeNull();
        await rightClickSwipe(page, link, -60);
        await page.waitForTimeout(400);
        expect(await miJob(context)).toBeNull();
        expect(calls).toHaveLength(1);
        await expect(link).toHaveClass(/ilap-steam-tint-played/);
    });
});
