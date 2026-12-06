// Shared helpers for Manual Ignore (MI) E2E tests.
//
// IMPORTANT: a swipe no longer POSTs. It badges optimistically and enqueues a
// type:'mi' job that the CURATOR DRAINER sends through the IgnoreGate a few
// hundred ms later. Two consequences for every spec here:
//
//  1. the ignore endpoint must be intercepted at the NETWORK layer (the drainer
//     may even POST from another tab of the context — an isolated-world
//     window.ILAP stub could not see that, and route interception fulfills a
//     fake success so no request ever reaches Steam);
//  2. the drainer dedupes against dynamicstore/userdata before POSTing, so that
//     endpoint must be stubbed too — otherwise a swiped game that happens to be
//     among the real account's ~450 ignores is skipped and the spec waits for a
//     POST that will never come. `gotoWithStubs` installs both.
//
// Both stubs are shared with the curator suite (tests/_steam-routes.js).

const { popupUrl, getExtensionStorage } = require('../_extension.js');
const { interceptIgnoreApi, routeUserdata, routeLoginProbe } = require('../_steam-routes.js');
const { AUTH_FILE } = require('../_fixtures.js');
// Games with DLCs, which a red swipe sends along (src/dlc.js). pickRows leaves
// them, so a swipe here posts its game alone and the specs' call counts hold.
const HAS_DLC = new Set(Object.keys(require('../../data/dlc.json')));
const { tagUrl } = require('../_tags.js');   // random tag page per navigation

const SEL = {
    overlay: '.ilap-ignored-overlay',
    listBadge: '.ilap-ignored-overlay.ilap-list-badge',
    gridBadge: '.ilap-ignored-overlay.ilap-grid-badge',
    heroBadge: '.ilap-ignored-overlay.ilap-hero-badge',
    historyTrigger: '.history-trigger',
    historyList: '#history-list',
    lastGame: '#last-game',
};

// How long a deferred swipe may take to reach the POST: enqueue (storage RMW) →
// onChanged kick → the drainer's userdata read → an IgnoreGate slot (500-800 ms,
// serialized across appids) → POST. Comfortably over that, because a headed
// Firefox run under load is the slow case and a timeout here reads as a product
// bug rather than the harness being impatient.
//
// 25 s, not 15, as headroom rather than as a fix for anything observed: the
// gate's stop verdict can now cost a LIVE /account/ probe (gate.js →
// SteamAuth.hasLiveSession → steam-net.js) with the shared 10 s
// FETCH_TIMEOUT_MS deadline. On a page whose store header has not rendered
// readable-signed-in by the time the drain opens its pass, that probe plus the
// whole drain had to fit in 15 s — tight on arithmetic alone. No failure has
// been traced to it; the margin is for a slow connection or a loaded machine.
// Only failures pay for it: a poll that succeeds exits at its first satisfied
// check.
const DRAIN_TIMEOUT = 25000;

// Install both Steam stubs, navigate, and wait for the content script. Returns
// the live ignore-call array. Routes go up BEFORE the navigation so no gesture
// and no drain pass can slip past them.
async function gotoWithStubs(page, context, url) {
    const calls = await interceptIgnoreApi(context);
    await routeUserdata(context, []);   // nothing pre-ignored → the dedupe can never skip
    await page.goto(url);
    await waitForContentScript(page);
    return calls;
}

// The deferral job of a given type, or null. Negative tests assert on THIS
// rather than on "no POST arrived within X ms": the POST is now seconds behind
// the gesture, so a short wait proves nothing about a swipe that wrongly
// enqueued. 'mi' is the ignore direction, 'miundo' the solo rollback.
async function queueJob(context, type) {
    const { ilap_curator_queue: queue } = await getExtensionStorage(context, 'ilap_curator_queue');
    return (queue || []).find(j => j.type === type) || null;
}

async function miJob(context) { return queueJob(context, 'mi'); }
async function miUndoJob(context) { return queueJob(context, 'miundo'); }

// Count every contextmenu on the page and how many ended up cancelled, so tests
// can assert whether the extension took the native menu away. The spy captures
// on WINDOW: the content script's listeners capture on body and stop the event
// once they handle it, so a document listener in the bubble phase never sees a
// handled menu at all — it read fired=0 and asserted nothing. The verdict is read
// after the dispatch, once every listener has run; the canceled flag is shared
// across worlds, so the main world reads what the isolated world decided. Read it
// after a short wait, not in the same tick as the click. `atPress` counts menus that
// arrived with the right button still held (Linux and macOS order).
async function installContextMenuSpy(page) {
    await page.evaluate(() => {
        window.__ctxMenu = { fired: 0, prevented: 0, atPress: 0 };
        window.addEventListener('contextmenu', (e) => {
            window.__ctxMenu.fired += 1;
            if (e.buttons & 2) window.__ctxMenu.atPress += 1;
            setTimeout(() => { if (e.defaultPrevented) window.__ctxMenu.prevented += 1; });
        }, true);
    });
}

async function readContextMenuSpy(page) {
    return page.evaluate(() => window.__ctxMenu || { fired: 0, prevented: 0, atPress: 0 });
}

// Where a gesture presses: 30 px in from the target's top-left corner, so even a
// tall capsule stays in view after the travel, capped at half the box so a small
// tile is still pressed inside itself. Returns VIEWPORT coordinates, or null when
// the element does not own that point.
//
// Owning it does not follow from having a box. The storefront's special-offers
// carousel keeps four pages in the DOM at once and marks them
// `.home_special_offers_group` + focus / next / prev — and every page but the
// focused one computes `pointer-events: none` (measured on the live page). An
// anchor inside such a page keeps its full 341x341 rect, so Playwright's
// `:visible` accepts it, while elementFromPoint over that rect falls straight
// through to div.carousel_items. Manual Ignore builds its intent from the
// mousedown TARGET (EventParser.createIntent), so a press there produces nothing
// at all: no POST, no badge, no queued job — at the assertion indistinguishable
// from a broken product, which is exactly how it read when it hit (a 25 s poll
// for a POST that was never going to come).
//
// Re-checked rather than sampled once because the carousel advances on its own:
// the page under the pointer can gain or lose `focus` between the measurement
// and the press, so rightClickSwipe asks again immediately before pressing.
async function pressPoint(locator, attempts = 3) {
    for (let attempt = 0; attempt < attempts; attempt++) {
        await locator.scrollIntoViewIfNeeded();
        const box = await locator.boundingBox();
        if (!box) return null;
        const x = box.x + Math.min(box.width / 2, 30);
        const y = box.y + Math.min(box.height / 2, 30);
        const owned = await locator.evaluate((el, p) => {
            const hit = document.elementFromPoint(p.x, p.y);
            return !!hit && (el === hit || el.contains(hit));
        }, { x, y });
        if (owned) return { x, y };
        await locator.page().waitForTimeout(200);   // give an advancing carousel a beat
    }
    return null;
}

// Steam's own ignore state is known once its dynamicstore has loaded:
// `m_bLoadComplete` flips in the same tick the rows already on the page take
// their flags (sampled live at 40 ms: no row flagged before it, all of them
// flagged with it) — Steam's own ready bit, not a guessed pause.
async function waitForSteamIgnores(page) {
    await page.waitForFunction(() => window.GDynamicStore && window.GDynamicStore.m_bLoadComplete === true,
        null, { timeout: 15000 });
}

// Does the account already ignore this capsule's game? A spec must never pick
// one: its badge would land on a game Steam has already put away. The class
// covers the capsules Steam flags, the lookup the ones it renders unflagged.
async function isSteamIgnored(link, appid) {
    return link.evaluate((el, id) => !!el.closest('.ds_ignored')
        || !!(window.GDynamicStore && window.GDynamicStore.BIsAppIgnored
            && window.GDynamicStore.BIsAppIgnored(Number(id))), appid);
}

// Like pickFirstRow, but for surfaces where the first match is not necessarily
// pressable: returns the first candidate that the account does not ignore yet
// and that owns its press point (see pressPoint), or null when none does.
async function pickSwipeable(page, selector, limit = 8) {
    await waitForSteamIgnores(page);
    const all = page.locator(selector);
    const count = Math.min(await all.count(), limit);
    for (let i = 0; i < count; i++) {
        const link = all.nth(i);
        const href = await link.getAttribute('href');
        const m = href && href.match(/\/app\/(\d+)/);
        if (!m || await isSteamIgnored(link, m[1])) continue;
        if (!(await pressPoint(link))) continue;
        return { link, appid: m[1], href };
    }
    return null;
}

// Synthesize a held right-click swipe over the given locator.
//   dx: horizontal distance in px (positive = right). Detector threshold is 40.
//   dy: vertical drift; default 0 keeps it a clean horizontal swipe.
// Uses Playwright's mouse API which fires real MouseEvent with button=2,
// which is what SwipeGestureDetector listens for in capture phase.
async function rightClickSwipe(page, locator, dx, dy = 0) {
    const start = await pressPoint(locator);
    if (!start) throw new Error(
        'rightClickSwipe: the target owns no press point — it is rendered but not '
        + 'hit-testable (a carousel page with pointer-events: none), so the press '
        + 'would miss it entirely and the gesture would produce nothing');
    const { x: startX, y: startY } = start;

    await page.mouse.move(startX, startY);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(startX + dx / 2, startY + dy / 2, { steps: 5 });
    await page.mouse.move(startX + dx, startY + dy, { steps: 5 });
    await page.mouse.up({ button: 'right' });
}

// Synthesize the solo un-ignore gesture: a held right-click that travels out
// and comes back — the X-axis trace a circle leaves, either direction (see
// ZigzagTracker in src/manual-ignore/gestures.js). One reversal, both legs `dx`
// long; the detector needs ≥30 px per leg and ≥12 px of counter-travel before a
// reversal counts, so the default clears both with room to spare.
//
// Anchored like rightClickSwipe, and it returns to the START x: that also keeps
// the release point inside the capsule, which matters because the gesture is
// resolved from its start element, not from where the button came up.
async function rightClickZigzag(page, locator, dx = 70) {
    await locator.scrollIntoViewIfNeeded();
    const box = await locator.boundingBox();
    if (!box) throw new Error('rightClickZigzag: target has no bounding box');

    const startX = box.x + Math.min(box.width / 2, 30);
    const startY = box.y + Math.min(box.height / 2, 30);

    await page.mouse.move(startX, startY);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(startX + dx, startY, { steps: 8 });   // leg 1
    await page.mouse.move(startX, startY, { steps: 8 });        // leg 2 (the reversal)
    await page.mouse.up({ button: 'right' });
}

// On /search/, each result row IS the /app/ link (<a class="search_result_row">),
// so there is no nested anchor to query. Pick the row element directly. The
// extension resolves these rows via its Fallback strategy → 'grid' badge.
const SEARCH_ROW = 'a.search_result_row[href*="/app/"]';

// The first `n` rows a spec may act on, distinct games in page order (see the
// comment inside for which ones are left out). Throws when fewer qualify.
async function pickRows(page, n, rowSelector = SEARCH_ROW, limit = 12) {
    const all = page.locator(rowSelector);
    await all.first().waitFor({ state: 'attached', timeout: 15000 });
    // Steam's dynamicstore lands after the rows do, and the account's "Hide
    // ignored items" preference then collapses every game it already ignores:
    // the row keeps its place in the DOM and takes `display: none` plus
    // `ds_ignored`. On the test account (~20k ignores) that is routinely the
    // first row or two, so `attached` alone hands back a row with a zero box —
    // the extension badges it happily and every gesture, click and screenshot
    // aimed at it misses. Wait for the flags, then take the first row the
    // account does not ignore at all — a row the preference leaves visible would
    // still take a badge for a game Steam has already put away.
    await waitForSteamIgnores(page);
    const count = Math.min(await all.count(), limit);
    const picked = [];
    for (let i = 0; i < count && picked.length < n; i++) {
        const link = all.nth(i);
        const href = await link.getAttribute('href');
        const m = href && href.match(/\/app\/(\d+)/);
        if (!m || HAS_DLC.has(m[1]) || picked.some(p => p.appid === m[1]) || await isSteamIgnored(link, m[1])) continue;
        if (!(await link.boundingBox())) continue;
        picked.push({ link, appid: m[1], href });
    }
    if (picked.length < n) {
        throw new Error(`pickRows: ${picked.length} of ${n} reachable rows in the first ${count} — the rest are already ignored, hidden, have DLCs, or have no /app/ link`);
    }
    return picked;
}

async function pickFirstRow(page, rowSelector = SEARCH_ROW, limit = 12) {
    return (await pickRows(page, 1, rowSelector, limit))[0];
}

// A capsule Steam already greys out (`ds_ignored`) is on the account's list:
// a gesture there sets the ignore's reason and tints Steam's own IGNORED flag. The test
// account hides ignored games (Steam's rules collapse those rows: display none,
// height 0), so a live row is given the exact markup Steam puts on an ignored
// one and kept open, which is what Steam renders for an account that does not
// hide them (greyed to opacity .3, the flag on top).
async function greyOut(link) {
    await link.evaluate((el) => {
        el.classList.add('ds_flagged', 'ds_ignored');
        el.style.setProperty('display', 'block', 'important');
        el.style.setProperty('height', 'auto', 'important');
        const flag = document.createElement('div');
        flag.className = 'ds_flag ds_ignored_flag';
        flag.textContent = 'IGNORED';
        el.appendChild(flag);
    });
}

// A row Steam itself greys out: a game the account really ignores with reason 0
// (Default), found by searching its name. "Hide ignored items" is an ACCOUNT
// preference (the search sidebar's click POSTs /account/savesearchpreferences),
// so the click that shows the greyed rows is routed to a fake success: the page
// unhides them client-side and the account keeps its setting. Reads the live
// list with `?t=`, which the extension's userdata stub (`?_=`) lets through.
// Install the ignore and userdata stubs first: the extension is live on every
// page this walks.
const HIDE_IGNORED = '.tab_filter_control_row[data-value="hide_ignored"]';

async function pickSteamGreyedRow(page, context, tries = 6) {
    await context.route('**/account/savesearchpreferences*', (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: '{"success":1}' }));
    await page.goto('/about/');
    const ignored = await page.evaluate(async () =>
        (await (await fetch('/dynamicstore/userdata/?t=' + Date.now(), { credentials: 'include' })).json()).rgIgnoredApps || {});
    // Highest appids (the newest games) first: they are the likeliest to come up for their own name.
    // The newest ignores run in long stretches of DLCs and soundtracks, so one
    // GetItems read sorts out the games among the newest 200.
    const newest = Object.keys(ignored).filter(id => ignored[id] === 0).reverse().slice(0, 200);
    const games = await page.evaluate(async (ids) => {
        const input = { ids: ids.map(id => ({ appid: Number(id) })), context: { language: 'english', country_code: 'US' }, data_request: {} };
        const j = await (await fetch('https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=' + encodeURIComponent(JSON.stringify(input)))).json();
        const items = (j && j.response && j.response.store_items) || [];
        return items.filter(it => it.success === 1 && it.visible && it.type === 0 && it.name)
            .map(it => [String(it.appid), it.name]);
    }, newest);
    let tried = 0;
    for (const [appid, name] of games.slice(0, tries)) {
        tried++;
        await page.goto(`/search/?term=${encodeURIComponent(name)}`);
        await waitForContentScript(page);
        await waitForSteamIgnores(page);
        const toggle = page.locator(HIDE_IGNORED);
        if (/\bchecked\b/.test(await toggle.getAttribute('class'))) {
            await toggle.locator('.tab_filter_control').click();
            await page.waitForFunction((sel) => !document.querySelector(sel).classList.contains('checked'), HIDE_IGNORED);
        }
        const link = page.locator(`a.search_result_row[data-ds-appid="${appid}"]`).first();
        if (!(await link.count()) || !(await pressPoint(link))) continue;
        return { link, appid, flag: link.locator('.ds_ignored_flag') };
    }
    throw new Error(`pickSteamGreyedRow: none of ${tried} ignored games showed up greyed in a search for its name`);
}

// Locator for the search row of a specific appid (used to scope badge asserts).
function searchRow(page, appid) {
    return page.locator(`a.search_result_row[href*="/app/${appid}/"]`).first();
}

// The /tags/ sale page renders its blocks lazily — walk down and back up so
// every stacked capsule block (hover strip, sale grid) has mounted.
async function scrollTagPage(page) {
    for (let i = 0; i < 5; i++) { await page.mouse.wheel(0, 1200); await page.waitForTimeout(500); }
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(800);
}

// Navigate to a random /tags/ page, harvest the appids on it, seed them into the
// session map, and reload so the content script boots with them and badges their
// capsules. Returns the seeded appid list.
//
// Seeding rather than swiping is deliberate: every hover capsule opens a floating
// preview the instant the cursor arrives, and that preview eats a synthetic
// gesture (see the note at the top of tag-page.spec.js). The session map IS the
// badge model, so restoring it is the same path a reload takes.
async function seedTagPage(page) {
    await page.goto(tagUrl());
    await waitForContentScript(page);
    await waitForSteamIgnores(page);
    await scrollTagPage(page);

    // Tag pages leave the account's ignored games out; filtered anyway, so a
    // page that starts showing them cannot get them badged a second time.
    const ids = await page.evaluate(() => {
        const s = new Set();
        const G = window.GDynamicStore;
        document.querySelectorAll('a[href*="/app/"]').forEach(a => {
            const m = a.getAttribute('href').match(/\/app\/(\d+)/);
            if (m && !(G && G.BIsAppIgnored && G.BIsAppIgnored(Number(m[1])))) s.add(m[1]);
        });
        return Array.from(s).slice(0, 80);
    });

    await page.addInitScript((arr) => {
        sessionStorage.setItem('ilap_session_map_v2', JSON.stringify(arr.map(i => [i, 0])));
    }, ids);
    await page.reload();
    await waitForContentScript(page);
    await scrollTagPage(page);
    return ids;
}

// World-independent readiness gate. Content scripts boot on the window 'load'
// event (src/manual-ignore/main.js) and then run an async config init before
// attaching gesture listeners. We can't observe the isolated-world window.ILAP
// from a main-world evaluate, so wait for load plus a short settle tick.
async function waitForContentScript(page) {
    await page.waitForLoadState('load');
    await page.waitForTimeout(800);
}

// Every gesture trail the page gets (shot.js GestureTrail): its kind, the
// path's first point and its end on the page, and when it came and went.
async function spyTrails(page) {
    await page.addInitScript(() => {
        window.__ilapTrails = [];
        new MutationObserver((muts) => {
            for (const m of muts) {
                for (const n of m.addedNodes) {
                    if (!n.classList || !n.classList.contains('ilap-gesture-trail')) continue;
                    n.__ilapTrail = {
                        kind: ['played', 'unignore'].find(k => n.classList.contains('ilap-gesture-trail-' + k)) || 'ignore',
                        form: n.dataset.form || null,
                        from: n.dataset.from.split(',').map(Number),
                        to: n.dataset.to.split(',').map(Number),
                        at: performance.now(), goneAt: null,
                    };
                    window.__ilapTrails.push(n.__ilapTrail);
                }
                for (const n of m.removedNodes) if (n.__ilapTrail) n.__ilapTrail.goneAt = performance.now();
            }
        }).observe(document, { childList: true, subtree: true });
    });
    return () => page.evaluate(() => window.__ilapTrails);
}

module.exports = {
    AUTH_FILE,
    SEL,
    DRAIN_TIMEOUT,
    popupUrl,
    interceptIgnoreApi,
    routeUserdata,
    routeLoginProbe,
    gotoWithStubs,
    queueJob,
    miJob,
    miUndoJob,
    installContextMenuSpy,
    readContextMenuSpy,
    rightClickSwipe,
    rightClickZigzag,
    spyTrails,
    scrollTagPage,
    seedTagPage,
    pickRows,
    pickFirstRow,
    greyOut,
    pickSteamGreyedRow,
    pickSwipeable,
    searchRow,
    SEARCH_ROW,
    waitForContentScript,
};
