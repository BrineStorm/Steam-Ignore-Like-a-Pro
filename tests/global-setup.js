// Runs once before the suite: snapshot the account's currently-ignored appids so
// globalTeardown can un-ignore exactly the games the tests add (see _cleanup.js).
// Also turns the account's "Hide ignored items" back on when something switched
// it off.

const fs = require('fs');
const path = require('path');
const { chromium } = require('@playwright/test');
const { SNAPSHOT_FILE, AUTH_FILE, newContext, fetchIgnored } = require('./_cleanup.js');

module.exports = async () => {
    await snapshotIgnored();
    await hideIgnoredItems();
};

// The row pickers count on Steam collapsing the account's ignored games on
// /search/. With the preference off they sit greyed at the top, push the live
// rows down, and a long swipe from one of those runs out of the window. The
// sidebar toggle saves it to the account, so it is switched back the same way.
const HIDE_IGNORED = '.tab_filter_control_row[data-value="hide_ignored"]';

async function hideIgnoredItems() {
    if (!fs.existsSync(AUTH_FILE)) return;
    let browser;
    try {
        browser = await chromium.launch();
        const page = await (await browser.newContext({ storageState: AUTH_FILE })).newPage();
        const isOn = async () => {
            await page.goto('https://store.steampowered.com/search/?term=survival');
            const row = page.locator(HIDE_IGNORED);
            await row.waitFor({ timeout: 20000 });
            return /\bchecked\b/.test(await row.getAttribute('class'));
        };
        if (await isOn()) return;
        const saved = page.waitForResponse(r => r.url().includes('/account/savesearchpreferences'), { timeout: 15000 });
        await page.locator(HIDE_IGNORED + ' .tab_filter_control').click();
        await saved;
        if (!(await isOn())) throw new Error('still off after the toggle');
        console.log('[search-pref] setup: "Hide ignored items" was off on the account → switched back on.');
    } catch (e) {
        console.warn(`[search-pref] setup: could not check "Hide ignored items" (${e.message}).`);
    } finally {
        if (browser) await browser.close();
    }
}

async function snapshotIgnored() {
    // On a fresh machine (a CI runner) the state dir does not exist yet, and the
    // no-op marker below is written from a catch block — an ENOENT there would
    // escape the handler and fail the whole run before a single test starts.
    fs.mkdirSync(path.dirname(SNAPSHOT_FILE), { recursive: true });

    let ctx;
    try {
        ctx = await newContext();
        const snap = await fetchIgnored(ctx);
        if (!snap || snap.ownedCount === 0) {
            // Not logged in (anonymous userdata) — write a no-op marker so teardown
            // skips rather than diffing against an empty "before" set.
            fs.writeFileSync(SNAPSHOT_FILE, JSON.stringify({ ok: false, ts: Date.now() }));
            console.warn('[cleanup] setup: not logged in or userdata empty — cleanup disabled for this run.');
            return;
        }
        fs.writeFileSync(SNAPSHOT_FILE, JSON.stringify({ ok: true, ids: snap.ids, ts: Date.now() }));
        console.log(`[cleanup] setup: snapshot of ${snap.ids.length} ignored apps saved.`);
    } catch (e) {
        fs.writeFileSync(SNAPSHOT_FILE, JSON.stringify({ ok: false, ts: Date.now() }));
        console.warn(`[cleanup] setup failed (${e.message}) — cleanup disabled for this run.`);
    } finally {
        if (ctx) await ctx.dispose();
    }
}
