const { test, expect } = require('../_fixtures.js');
const {
    waitForContentScript, interceptIgnoreApi, routeUserdata, DRAIN_TIMEOUT,
    seedTagPage, scrollTagPage,
} = require('./_helpers');
const { clearExtensionStorage, setExtensionStorage } = require('../_extension.js');
const { tagUrl } = require('../_tags.js'); // random tag page per navigation

// The /tags/en/<Tag> sale page is NOT /tag/browse/. It stacks several DISTINCT
// capsule blocks, each with its own DOM shape and ContainerStrategyProvider path:
//   - hover strips    [data-key="hover div"] + CapsuleImageCtn → Direct Image (grid),
//                     each capsule ALSO spawns Steam's floating hover-preview popover
//   - bottom grid     .sale_item_browser                       → grid
// The top featured carousel (.contenthubmaincarousel → Wrapper/hero) randomises its
// game on every load AND auto-rotates, so the last test seeds every game behind its
// dots. Its Wrapper/hero path is also exercised by the homepage capsule tests in
// containers.spec.js.
//
// Why seed instead of swipe: every hover capsule opens a floating preview popover
// the instant the cursor reaches it, and that popover's backdrop (no /app/ link
// ancestor) sits under the mouse when the gesture starts — so a SYNTHETIC swipe
// lands on the popover, not the capsule, and fires nothing. The swipe→ignore path
// is covered on stable surfaces in swipe-gesture.spec.js; here we seed the session
// map (same mechanism persistence.spec.js relies on) and assert that the content
// script's render path resolves a container and badges each block.

// The boot-render tests below used to be Chromium-only: on Firefox they painted
// ZERO badges here while a LIVE ignore badged fine. Root cause was not the
// render path but the bootstrap — src/manual-ignore/main.js registered its
// window 'load' listener from a document_idle content script that Firefox can
// inject AFTER load has fired, so the module never started. Fixed with a
// readyState guard there; these tests now run on both browsers and guard the fix.

const BLOCKS = [
    { name: 'hover-capsule strip ([data-key="hover div"])', sel: 'div[data-key="hover div"]' },
    { name: 'bottom sale grid (sale_item_browser)', sel: '[class*="sale_item_browser"]' },
];

// seedTagPage / scrollTagPage live in _helpers.js: the master-toggle spec drives
// the very same page to assert that a disabled extension takes every badge back off.

test.beforeEach(async ({ context }) => {
    await clearExtensionStorage(context);
});

test.afterEach(async ({ context }) => {
    await clearExtensionStorage(context);
});

test.describe('Manual Ignore — /tags/<Tag> page blocks', () => {

    for (const block of BLOCKS) {
        test(`Badge resolves and renders in: ${block.name}`, async ({ page }) => {
            const seeded = await seedTagPage(page);

            const probe = page.locator(`${block.sel} a[href*="/app/"]`).first();
            try {
                await probe.waitFor({ state: 'attached', timeout: 15000 });
            } catch {
                test.skip(true, `${block.sel} did not render on the tag page; Steam surface changed.`);
                return;
            }

            // A seeded capsule inside THIS block must have a badge — proves the
            // strategy resolved a container here (didn't return null / escape).
            // Steam reshuffles some sections per load, so distinguish:
            //   badged          → resolved + rendered (pass)
            //   seeded-no-badge → a seeded capsule rendered but got NO badge (real bug)
            //   none-seeded     → this block currently shows no seeded game (skip)
            let status = 'none-seeded';
            try {
                await expect.poll(async () => {
                    status = await page.evaluate(({ sel, ids }) => {
                        let sawSeeded = false;
                        for (const cap of document.querySelectorAll(`${sel} a[href*="/app/"]`)) {
                            const m = cap.getAttribute('href').match(/\/app\/(\d+)/);
                            if (!m || !ids.includes(m[1])) continue;
                            sawSeeded = true;
                            if (document.querySelector(`${sel} .ilap-ignored-overlay[data-ilap-appid="${m[1]}"]`)) {
                                return 'badged';
                            }
                        }
                        return sawSeeded ? 'seeded-no-badge' : 'none-seeded';
                    }, { sel: block.sel, ids: seeded });
                    return status;
                }, { timeout: 8000 }).toBe('badged');
            } catch { /* settled on a non-'badged' status; branch below */ }

            if (status === 'badged') return;
            if (status === 'none-seeded') {
                test.skip(true, `${block.name}: no seeded game currently rendered here (Steam reshuffled the block).`);
                return;
            }
            expect(status, `${block.name}: a seeded capsule rendered but received no IGNORED badge`).toBe('badged');
        });
    }

    test('Hover-preview popover earns its OWN badge (regression)', async ({ page }) => {
        const seeded = await seedTagPage(page);

        const hd = page.locator('div[data-key="hover div"]').first();
        try {
            await hd.waitFor({ state: 'attached', timeout: 15000 });
        } catch {
            test.skip(true, 'No hover capsules rendered; Steam surface changed.');
            return;
        }
        await hd.scrollIntoViewIfNeeded();
        await page.waitForTimeout(500);

        // Pick a seeded hover capsule that's on-screen so the preview can open.
        // Tag it, so the assertion below can tell the capsule's own subtree apart
        // from the floating preview — see the disjointness rule there.
        const pick = await page.evaluate((ids) => {
            for (const h of document.querySelectorAll('div[data-key="hover div"]')) {
                const a = h.querySelector('a[href*="/app/"]');
                const m = a && a.getAttribute('href').match(/\/app\/(\d+)/);
                if (!m || !ids.includes(m[1])) continue;
                const r = h.getBoundingClientRect();
                if (r.width > 50 && r.height > 50 && r.top > 60 && r.bottom < 800) {
                    h.dataset.ilapTestPick = '1';
                    return { appid: m[1], x: r.x + r.width / 2, y: r.y + r.height / 2 };
                }
            }
            return null;
        }, seeded);
        if (!pick) {
            test.skip(true, 'No on-screen seeded hover capsule; cannot open preview.');
            return;
        }

        // The capsule itself is already badged (seeded). Open Steam's floating
        // hover-preview by moving onto the capsule (away first so enter fires).
        await page.mouse.move(pick.x - 30, pick.y - 30);
        await page.mouse.move(pick.x, pick.y, { steps: 14 });
        await page.waitForTimeout(600);

        // The popover is a floating element (inline z-index + left + top) holding
        // the app link. It must have its OWN badge for this appid; before the fix
        // it was deduped against the capsule and stayed bare.
        //
        // Two independent ways to find that float, because either marker can be
        // absent — and BOTH must land on the preview, never on the capsule:
        //   PRIMARY  — walk up from the preview's <video>. When Steam mounts a
        //              trailer this is the least ambiguous marker there is.
        //   FALLBACK — scan floats directly, for the apps Steam previews as static
        //              screenshots with no <video> in the DOM at all. The primary
        //              walk reports "never opened" for those, which is how a popover
        //              that was open AND correctly badged still failed this test.
        //
        // The fallback must not weaken the claim: /tags/ capsules are virtualized
        // and inline-positioned too, so a float that WRAPS the hovered capsule
        // (tagged above) would have the capsule's own badge and pass with a bare
        // popover — those are excluded. A float nested INSIDE the capsule is not:
        // that is exactly where Steam mounts the preview (verified — excluding it
        // made this assertion report "never opened" on a badged, open popover).
        // Atomicity comes from counting badges INSIDE the float only, so the
        // capsule's own badge, which lives outside it, can never satisfy this.
        // Returns badge count if the popover is open, -1 if it never opened.
        await expect.poll(async () => page.evaluate((id) => {
            const capsule = document.querySelector('[data-ilap-test-pick="1"]');
            const isFloat = (el) => {
                const st = el.getAttribute('style') || '';
                return st.includes('z-index') && st.includes('left') && st.includes('top');
            };
            const isPreview = (el) => isFloat(el)
                && !!el.querySelector(`a[href*="/app/${id}"]`)
                && !(capsule && el.contains(capsule));   // the capsule/its row, not the preview
            const badges = (el) =>
                el.querySelectorAll(`.ilap-ignored-overlay[data-ilap-appid="${id}"]`).length;

            for (const v of document.querySelectorAll('video')) {
                let p = v.parentElement;
                for (let i = 0; i < 15 && p && p !== document.body; i++) {
                    if (isPreview(p)) return badges(p);
                    p = p.parentElement;
                }
            }
            for (const p of document.querySelectorAll('[style*="z-index"]')) {
                if (isPreview(p)) return badges(p);
            }
            return -1;
        }, pick.appid), {
            timeout: 10000,
            message: 'hover-preview popover should show the IGNORED badge for the ignored game',
        }).toBeGreaterThan(0);
    });

    test('Cover-art blur applies to the image element itself when enabled', async ({ page, context }) => {
        // Opt-in blur lives on the media element (filter: blur), NOT an overlay on
        // its parent — so it tracks the art's exact box even where a capsule image
        // overflows onto a neighbouring trailer video.
        // Seed + badge FIRST, then flip the mask on. Toggling the key after the
        // badges exist drives the live syncMasks() path (storage onChange → re-apply
        // blur to every badged appid), which is deterministic. Relying on the mask
        // being read at boot-time render instead races the badge render on this heavy
        // page — sometimes maskConfig.isEnabled() is still false when badges paint,
        // so no blur is applied and the assertion flaked.
        const seeded = await seedTagPage(page);
        await setExtensionStorage(context, { ilap_mask_enabled: true });

        // The SAME appid can be badged in several blocks; only some of those
        // containers hold the real cover art. Scan EVERY badge for an id (not just
        // the first in document order), else a badge in an art-less block masks the
        // blurred one elsewhere and the assertion flakes. Distinguish:
        //   blurred → at least one badged capsule has a winning blur (pass)
        //   no-blur → a seeded capsule is badged but none have blur (real bug)
        //   none    → no seeded capsule rendered a badge (Steam reshuffled → skip)
        let status = 'none';
        try {
            await expect.poll(async () => {
                status = await page.evaluate((ids) => {
                    let sawBadge = false;
                    for (const id of ids) {
                        for (const badge of document.querySelectorAll(`.ilap-ignored-overlay[data-ilap-appid="${id}"]`)) {
                            if (!badge.parentElement) continue;
                            sawBadge = true;
                            // The blur rides the real cover art (img/video), picked by
                            // pickArts — not necessarily the first media node. Assert SOME
                            // media in the target has it, is NOT the badge's own tooltip
                            // icon, AND that the blur actually wins in the computed style
                            // (Steam puts filter: brightness(1) on some capsules at equal
                            // specificity → needs !important, else the blur silently cancels).
                            const blurred = badge.parentElement.querySelector('img.ilap-ignored-blur, video.ilap-ignored-blur');
                            if (blurred && !blurred.closest('.ilap-ignored-overlay')
                                && getComputedStyle(blurred).filter.includes('blur')) return 'blurred';
                        }
                    }
                    return sawBadge ? 'no-blur' : 'none';
                }, seeded);
                return status;
            }, { timeout: 15000 }).toBe('blurred');
        } catch { /* settled on a non-'blurred' status; branch below */ }

        if (status === 'blurred') return;
        if (status === 'none') {
            test.skip(true, 'No seeded capsule rendered a badge (Steam reshuffled the blocks); cannot assert blur.');
            return;
        }
        expect(status, 'a seeded badged capsule should have a winning blur filter on its art').toBe('blurred');
    });

    test('Persistent capsule badge survives the hover-preview popover (regression)', async ({ page, context }) => {
        // The hover popover and the list capsule are the SAME game. A badge on the
        // transient popover must NOT dedup the persistent capsule — otherwise the
        // capsule loses its badge the moment the cursor leaves and Steam destroys
        // the popover (the "Top Demos" bug). Drive the ignore with Ctrl+Click: it is
        // a single deterministic click, unlike a swipe the popover would intercept.
        await setExtensionStorage(context, { ilap_shortcut_key: 'ctrlKey' });
        const calls = await interceptIgnoreApi(context);
        // Without this the drainer's dedupe can skip the picked capsule (it is a
        // real, possibly already-ignored game) and the poll below would
        // self-skip the whole regression test on a harness artifact.
        await routeUserdata(context, []);
        await page.goto(tagUrl());
        await waitForContentScript(page);
        // Steam renders the strips lazily and reflows above them as they load:
        // without this pass the strips may not exist yet, or scroll away under
        // scrollIntoViewIfNeeded (seen: every capsule above the fold, no art).
        await scrollTagPage(page);

        const hd = page.locator('div[data-key="hover div"]').first();
        try {
            await hd.waitFor({ state: 'attached', timeout: 20000 });
        } catch {
            test.skip(true, 'No hover capsules rendered; Steam surface changed.');
            return;
        }
        await hd.scrollIntoViewIfNeeded();
        await page.waitForTimeout(500);

        const pick = await page.evaluate(() => {
            for (const h of document.querySelectorAll('div[data-key="hover div"]')) {
                const a = h.querySelector('a[href*="/app/"]');
                const m = a && a.getAttribute('href').match(/\/app\/(\d+)/);
                const img = a && a.querySelector('img');
                if (!m || !img) continue;
                const r = img.getBoundingClientRect();
                if (r.width > 50 && r.height > 50 && r.top > 60 && r.bottom < 800) {
                    return { appid: m[1], x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
                }
            }
            return null;
        });
        if (!pick) {
            test.skip(true, 'No on-screen hover capsule to ignore.');
            return;
        }

        // Hover to open Steam's preview popover, then Ctrl+Click to ignore.
        await page.mouse.move(pick.x - 25, pick.y - 25);
        await page.mouse.move(pick.x, pick.y, { steps: 10 });
        await page.waitForTimeout(1200);
        await page.keyboard.down('Control');
        await page.mouse.click(pick.x, pick.y);
        await page.keyboard.up('Control');

        try {
            await expect.poll(() => calls.length, { timeout: DRAIN_TIMEOUT }).toBeGreaterThan(0);
        } catch {
            test.skip(true, 'Ctrl+Click landed no ignore (popover intercepted); cannot exercise.');
            return;
        }

        // Leave the capsule so the popover is destroyed.
        await page.mouse.move(5, 5);
        await page.waitForTimeout(1200);

        // A persistent (non-popover, visible) badge must remain on the list capsule.
        await expect.poll(async () => page.evaluate((id) => {
            for (const b of document.querySelectorAll(`.ilap-ignored-overlay[data-ilap-appid="${id}"]`)) {
                const host = b.parentElement;
                if (!host) continue;
                let inPopover = false, p = host;
                for (let i = 0; i < 12 && p && p !== document.body; i++) {
                    const st = p.getAttribute('style') || '';
                    if (st.includes('z-index') && st.includes('left') && st.includes('top')) { inPopover = true; break; }
                    p = p.parentElement;
                }
                if (!inPopover && host.offsetParent !== null && host.clientWidth > 0) return true;
            }
            return false;
        }, pick.appid), {
            timeout: 6000,
            message: 'capsule should keep its IGNORED badge after the hover popover closes',
        }).toBe(true);
    });

    // The top carousel shows one game at a time, a random one first on each
    // load, with its trailer left of its capsule. Every game behind its dots is
    // seeded, and a dot brings one back after the reload. The trailer
    // stands outside the capsule's link: it is blurred with the capsule and
    // takes no badge. Its hidden 0x0 twin link resolves to the capsule too, so
    // nothing marks the whole carousel.
    test('Top carousel: the badge goes on the capsule only, the blur on the capsule and its trailer', async ({ page }) => {
        await page.goto(tagUrl());
        await waitForContentScript(page);
        const carousel = page.locator('.contenthubmaincarousel .VideoRow .AppVideoCtn');
        try {
            await carousel.waitFor({ state: 'visible', timeout: 15000 });
        } catch {
            test.skip(true, 'No top carousel with a trailer on this tag page; Steam surface changed.');
            return;
        }
        const shown = () => page.evaluate(() => {
            const c = document.querySelector('.contenthubmaincarousel');
            const a = c && [...c.querySelectorAll('a[href*="/app/"]')].find(x => x.getBoundingClientRect().width > 100);
            return a ? /\/app\/(\d+)/.exec(a.getAttribute('href'))[1] : null;
        });
        // The dots, small leaves in a row under the carousel, may sit below the
        // window, so each is clicked from the page.
        const dot = (k) => page.evaluate((k) => {
            const c = document.querySelector('.contenthubmaincarousel');
            const dots = [...c.querySelectorAll('div, button')].filter(d => {
                const r = d.getBoundingClientRect();
                return !d.children.length && r.width > 4 && r.width < 40 && r.height > 2 && r.height < 14;
            });
            if (k < dots.length) dots[k].click();
            return dots.length;
        }, k);
        const ids = new Set([await shown()]);
        const count = await dot(Infinity);
        for (let k = 0; k < count; k++) {
            await dot(k);
            await page.waitForTimeout(700);
            ids.add(await shown());
        }
        ids.delete(null);
        await page.addInitScript((arr) => {
            sessionStorage.setItem('ilap_session_map_v2', JSON.stringify(arr.map(i => [i, 0])));
        }, [...ids]);
        await page.reload();
        await waitForContentScript(page);

        let state = null, next = 0;
        await expect.poll(async () => {
            state = await page.evaluate((seeded) => {
                const c = document.querySelector('.contenthubmaincarousel');
                const a = c && [...c.querySelectorAll('a[href*="/app/"]')].find(x => x.getBoundingClientRect().width > 100);
                const trailer = c && c.querySelector('.VideoRow .AppVideoCtn');
                if (!a || !trailer) return null;
                const id = /\/app\/(\d+)/.exec(a.getAttribute('href'))[1];
                const blurred = trailer.querySelector(`.ilap-ignored-blur[data-ilap-blur="${id}"]`);
                return {
                    seeded: seeded.includes(id),
                    capsuleBadge: !!a.querySelector(`.ilap-ignored-overlay[data-ilap-appid="${id}"]`),
                    capsuleBlur: !!a.querySelector('img.ilap-ignored-blur'),
                    trailerBlur: !!blurred && getComputedStyle(blurred).filter.includes('blur')
                        && !!blurred.querySelector('video'),
                    trailerBadges: trailer.querySelectorAll('.ilap-ignored-overlay').length,
                    carouselMarked: c.classList.contains('ilap-ignored-blur') || !!c.querySelector(':scope > .ilap-ignored-overlay'),
                };
            }, [...ids]);
            // A reload may open on a game the dots did not reach: the next dot
            // brings a seeded one.
            if (state && !state.seeded) await dot(next++ % count);
            return !!state && state.seeded && state.capsuleBadge && state.capsuleBlur && state.trailerBlur;
        }, { timeout: 30000, message: 'the carousel game shown should be badged and blurred' }).toBe(true);
        expect(state.trailerBadges, 'the trailer takes no badge').toBe(0);
        expect(state.carouselMarked, 'the hidden twin link leaves the carousel itself alone').toBe(false);
    });
});
