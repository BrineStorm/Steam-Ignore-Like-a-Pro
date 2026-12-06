// Widget collapsed-launcher behaviour. Default state is collapsed: only the
// chevron tab shows; clicking it slides the launcher out. After a minute with
// the panel closed and no widget interaction the launcher stashes itself again.
// State lives in ilap_widget_expanded_ts (chrome.storage.local): 0/absent =
// collapsed, >0 = expanded with the value being the last-activity timestamp —
// so new tabs mount in the same state and open tabs follow via onChanged.
//
// Login-agnostic: nothing here opens the panel except the blocks-collapse test
// (the launcher is login-locked), and no ignore API is reachable.

const { test, expect, AUTH_FILE } = require('../_fixtures.js');
const { setExtensionStorage, getExtensionStorage } = require('../_extension.js');
const fs = require('fs');

const { searchUrl } = require('../_search.js'); // random search term per navigation
const KEY = 'ilap_widget_expanded_ts';
const INTRO_KEY = 'ilap_intro_glow';
const IDLE_MS = 60000;

// Retried. The suite is hover-driven and the chevron/launcher sit in the same
// top-right corner as Steam's own header: a late-arriving overlay under the
// cursor eats a mouseenter, and the hover-intent tooltip then never opens. Seen
// once on a full run (the collapsed-mount tooltip), green on every re-run in
// isolation. Costs a green run nothing; the Firefox project already retries too.
test.describe.configure({ retries: 2 });

test.describe('on-page widget — collapse to chevron', () => {

    test('fresh storage: mounts collapsed — chevron shown, launcher stashed', async ({ page }) => {
        await page.goto(searchUrl());

        await expect(page.locator('.ilap-chevron')).toHaveClass(/shown/);
        await expect(page.locator('.ilap-launcher')).toHaveClass(/stashed/);
        // The "expand" hint is our own tooltip box (not a native browser title),
        // revealed ~1 s after hovering the chevron. Text goes through t() —
        // English on the default locale.
        const tip = page.locator('.ilap-chevron-tip');
        await expect(tip).toContainText('Expand the icon');
        await page.locator('.ilap-chevron').hover();
        await expect(tip).toHaveClass(/shown/, { timeout: 3000 });
    });

    test('new-install glow: gold bursts on the chevron until the first click retires it for good', async ({ context, page }) => {
        test.setTimeout(150000); // rides out a full burst→rest→next-burst cycle (~80 s)

        // migrate.js arms INTRO_KEY on a fresh install (the --test build swaps the
        // migration out, so seed the key the way the real install path writes it).
        await setExtensionStorage(context, { [INTRO_KEY]: true });
        await page.goto(searchUrl());

        // The gold burst runs 10 s (well past the welcome-back highlight's 3 s
        // gold phase), then rests on the steady blue rim until the next cycle.
        const chevron = page.locator('.ilap-chevron');
        await expect(chevron).toHaveClass(/restored/);
        await expect(chevron).toHaveClass(/gold/);
        await page.waitForTimeout(3500);
        await expect(chevron).toHaveClass(/gold/);
        await expect(chevron).not.toHaveClass(/gold/, { timeout: 12000 });
        await expect(chevron).toHaveClass(/restored/); // the rim stays between bursts

        // …and the cycle repeats: the next burst arrives on the minute mark and
        // ends on its own too (the interval + nested burst timer both work).
        await expect(chevron).toHaveClass(/gold/, { timeout: 65000 });
        await expect(chevron).not.toHaveClass(/gold/, { timeout: 12000 });
        await expect(chevron).toHaveClass(/restored/);

        // First click: launcher slides out, glow retired and persisted off.
        await chevron.click();
        await expect(page.locator('.ilap-launcher')).not.toHaveClass(/stashed/);
        await expect(chevron).not.toHaveClass(/restored|gold/);
        const data = await getExtensionStorage(context, [INTRO_KEY]);
        expect(data[INTRO_KEY]).toBe(false);

        // Retired for good: a later collapsed mount shows a plain chevron.
        await setExtensionStorage(context, { [KEY]: 0 }); // stash again (as idle would)
        await page.goto(searchUrl());
        await expect(page.locator('.ilap-chevron')).toHaveClass(/shown/);
        await expect(page.locator('.ilap-chevron')).not.toHaveClass(/restored|gold/);
    });

    test('news dot: on the chevron while a menu inside has news, gone once all are seen', async ({ context, page }) => {
        // migrate.js writes {} on an update (the --test build has no migration).
        await setExtensionStorage(context, { ilap_news_seen: {} });
        await page.goto(searchUrl());
        const chevron = page.locator('.ilap-chevron');
        await expect(chevron).toHaveClass(/\bnews\b/);
        await expect(page.locator('.ilap-chevron .ilap-news-dot')).toHaveCSS('opacity', '1');
        await setExtensionStorage(context, { ilap_news_seen: { gear: '1.4.1', ai: '1.4.1' } });
        await expect(chevron).not.toHaveClass(/\bnews\b/);
    });

    test('chevron click slides the launcher out and persists the state', async ({ context, page }) => {
        await page.goto(searchUrl());

        await page.locator('.ilap-chevron').click();
        await expect(page.locator('.ilap-launcher')).not.toHaveClass(/stashed/);
        await expect(page.locator('.ilap-chevron')).not.toHaveClass(/shown/);

        const data = await getExtensionStorage(context, [KEY]);
        expect(data[KEY]).toBeGreaterThan(0);
    });

    test('state is shared: a second tab mounts expanded, and both collapse together', async ({ context, page }) => {
        await page.goto(searchUrl());
        await page.locator('.ilap-chevron').click();
        await expect(page.locator('.ilap-launcher')).not.toHaveClass(/stashed/);

        // New tab inherits the expanded state at mount.
        const page2 = await context.newPage();
        await page2.goto(searchUrl());
        await expect(page2.locator('.ilap-launcher')).not.toHaveClass(/stashed/);
        await expect(page2.locator('.ilap-chevron')).not.toHaveClass(/shown/);

        // A collapse written to storage (as an idle tab would) reaches both live.
        await setExtensionStorage(context, { [KEY]: 0 });
        await expect(page.locator('.ilap-launcher')).toHaveClass(/stashed/);
        await expect(page2.locator('.ilap-launcher')).toHaveClass(/stashed/);
        await expect(page2.locator('.ilap-chevron')).toHaveClass(/shown/);

        await page2.close();
    });

    test('idle timeout stashes the launcher and writes 0', async ({ context, page }) => {
        // Seed an almost-expired activity timestamp so the minute elapses ~8 s
        // after seeding (page load eats a few seconds before the widget mounts).
        await setExtensionStorage(context, { [KEY]: Date.now() - (IDLE_MS - 8000) });
        await page.goto(searchUrl());

        await expect(page.locator('.ilap-launcher')).not.toHaveClass(/stashed/);
        await expect(page.locator('.ilap-launcher')).toHaveClass(/stashed/, { timeout: 15000 });
        await expect(page.locator('.ilap-chevron')).toHaveClass(/shown/);

        const data = await getExtensionStorage(context, [KEY]);
        expect(data[KEY]).toBe(0);
    });

    test('on a short screen the open panel caps to the viewport and scrolls, and so does the settings screen', async ({ page }) => {
        test.skip(!fs.existsSync(AUTH_FILE), 'no saved Steam session — run: npm run test:auth'); // panel is login-gated

        // The toolbar popup scrolls via the browser; the shadow panel must cap
        // itself (max-height + overflow-y) or its lower part is unreachable on
        // short screens.
        await page.setViewportSize({ width: 1024, height: 500 });
        await page.goto(searchUrl());
        await page.locator('.ilap-chevron').click();
        await page.locator('.ilap-launcher').click();
        await expect(page.locator('.ilap-panel')).toHaveClass(/open/);

        // Grow the content: open the AI tab.
        await page.locator('.ilap-panel #tab-ai').click();

        const root = page.locator('.ilap-panel #popup-root');
        // Polled, not sampled once: the tab expands over an animation, and
        // for the first ~50 ms scrollHeight still equals clientHeight (measured:
        // 314/314 at the click, 475/393 once settled). A single read right after
        // the click lands inside that window whenever the machine is loaded —
        // green in isolation, red on a full run, and about the harness rather
        // than the cap.
        await expect.poll(
            () => root.evaluate((el) => el.scrollHeight > el.clientHeight),
            { timeout: 5000 }
        ).toBe(true);
        // …and having overflowed, the panel still caps itself to the viewport
        // instead of running off the bottom.
        const box = await root.boundingBox();
        expect(box.y + box.height).toBeLessThanOrEqual(500);

        // The settings screen keeps the cap, and its rows under it are
        // reached by a scroll.
        await page.locator('.ilap-panel #settings-btn').click();
        await expect(root).toHaveClass(/\bset-in\b/);
        await expect.poll(() => root.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
        const set = await root.boundingBox();
        expect(set.y + set.height).toBeLessThanOrEqual(500);
        expect(await root.evaluate((el) => getComputedStyle(el).overflowY)).toBe('auto');
    });

    test('a dropdown left open when a page click closes the panel is shut on the next open', async ({ page }) => {
        test.skip(!fs.existsSync(AUTH_FILE), 'no saved Steam session — run: npm run test:auth'); // panel is login-gated

        await page.goto(searchUrl());
        await page.locator('.ilap-chevron').click();
        await page.locator('.ilap-launcher').click();
        const panel = page.locator('.ilap-panel');
        await expect(panel).toHaveClass(/open/);

        // Settings → the Default Ignore binding menu.
        await panel.locator('#settings-btn').click();
        await expect(panel.locator('#popup-root')).toHaveClass(/\bset-in\b/);
        await panel.locator('#default-key-display').click();
        const menu = panel.locator('#default-key-display ~ .select-menu');
        await expect(menu).toHaveClass(/open/);

        // A click on the page closes the panel; the shadow root never sees it.
        await page.mouse.click(10, 400);
        await expect(panel).not.toHaveClass(/open/);

        await page.locator('.ilap-launcher').click();
        await expect(panel).toHaveClass(/open/);
        await expect(panel.locator('#default-key-display')).toBeVisible(); // the settings screen keeps its place
        await expect(menu).not.toHaveClass(/open/);
    });

    test('a page click fades the panel out before it goes, and a reopen in the fade brings it back', async ({ page }) => {
        test.skip(!fs.existsSync(AUTH_FILE), 'no saved Steam session — run: npm run test:auth'); // panel is login-gated

        await page.goto(searchUrl());
        await page.locator('.ilap-chevron').click();
        await page.locator('.ilap-launcher').click();
        const panel = page.locator('.ilap-panel');
        await expect(panel).toHaveClass(/open/);
        const look = () => panel.evaluate(el => {
            const cs = getComputedStyle(el);
            return { display: cs.display, opacity: cs.opacity, events: cs.pointerEvents, fade: cs.transitionDuration };
        });

        // In the fade: still drawn, going to 0 over .2 s, clicks pass to the page.
        await page.mouse.click(10, 400);
        await expect(panel).not.toHaveClass(/open/);
        await expect(panel).toHaveClass(/closing/);
        const { opacity, ...fading } = await look();
        expect(fading).toEqual({ display: 'block', events: 'none', fade: '0.2s' });
        // Then gone.
        await expect(panel).not.toHaveClass(/closing/);
        expect((await look()).display).toBe('none');

        // A reopen in the fade drops it and the panel ends whole.
        await page.locator('.ilap-launcher').click();
        await expect(panel).toHaveClass(/open/);
        const icon = await page.locator('.ilap-launcher').boundingBox();
        await page.mouse.click(10, 400);
        await page.mouse.click(icon.x + icon.width / 2, icon.y + icon.height / 2);
        await expect(panel).toHaveClass(/open/);
        await expect(panel).not.toHaveClass(/closing/);
        await expect.poll(async () => (await look()).opacity).toBe('1');
        expect((await look()).events).toBe('auto');
    });

    test('an open panel counts as activity — idle timer bumps instead of collapsing', async ({ context, page }) => {
        test.skip(!fs.existsSync(AUTH_FILE), 'no saved Steam session — run: npm run test:auth'); // panel is login-gated

        await page.goto(searchUrl());
        await page.locator('.ilap-chevron').click();
        await page.locator('.ilap-launcher').click();
        await expect(page.locator('.ilap-panel')).toHaveClass(/open/);

        // Age the shared timestamp to the brink; the tab's timer must find the
        // open panel and re-bump rather than stash the widget mid-use.
        const seeded = Date.now() - (IDLE_MS - 1000);
        await setExtensionStorage(context, { [KEY]: seeded });
        await page.waitForTimeout(3000);

        await expect(page.locator('.ilap-launcher')).not.toHaveClass(/stashed/);
        await expect(page.locator('.ilap-panel')).toHaveClass(/open/);
        const data = await getExtensionStorage(context, [KEY]);
        expect(data[KEY]).toBeGreaterThan(seeded);
    });
});
