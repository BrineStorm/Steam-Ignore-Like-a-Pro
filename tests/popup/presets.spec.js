const fs = require('fs');
const path = require('path');
const { test, expect } = require('../_fixtures.js');
const { withDlcs } = require('../_dlc.js');
const {
    getExtensionId,
    setExtensionStorage,
    getExtensionStorage,
    clearExtensionStorage,
    popupUrl,
} = require('../_extension.js');

// The built-in ignore lists (ui/popup_presets.js): the lists button in the tab
// line's left corner, the drawer it opens (in the toolbar popup, which this
// spec drives, a band that drops down under the tab line and grows the window
// down, taking turns with the tabs; the widget's drawer beside the panel is in
// tests/widget/scrollbars.spec.js) and the jobs it stages. Driven through the popup window only. No Steam page is
// open and the test build's service worker is empty, so a staged job is never
// drained and nothing here ignores a real game.
//
// Expectations come from the shipped data/presets.json, so the spec holds for
// whatever lists a release ships.

const DATA = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'data', 'presets.json'), 'utf8'));
// The year list's order: the upcoming years soonest first, then 'tba', then
// the released years newest first, then the older ones together.
function rank(b) {
    const up = /^upcoming_(\d{4})/.exec(b);
    if (up) return [0, +up[1]];
    if (b === 'tba') return [1, 0];
    if (/^\d{4}$/.test(b)) return [2, -b];
    return [3, 0];
}
const BUCKETS = Object.keys(DATA.ai).sort((a, b) => rank(a)[0] - rank(b)[0] || rank(a)[1] - rank(b)[1]);
const FIRST = BUCKETS[0], SECOND = BUCKETS[1];
function label(b) {
    const up = /^upcoming_(.+)$/.exec(b), earlier = /^earlier_(.+)$/.exec(b);
    if (up) return 'Upcoming ' + up[1];
    if (earlier) return earlier[1] + ' and earlier';
    return b === 'tba' ? 'To be announced' : b;
}
function jobName(b) {
    const up = /^upcoming_(.+)$/.exec(b);
    if (up) return 'Upcoming AI games ' + up[1];
    return b === 'tba' ? 'AI games, date TBA' : 'AI games ' + label(b);
}
// The lists that ship whole, in the drawer's order (by English name), and their English names.
const FLAT_NAME = {
    denuvo: 'Denuvo DRM', eularetro: 'EULA can change at any time', vr: 'Every VR game',
    iap: 'In-App Purchases', eula: 'Invasive EULA terms', anticheat: 'Kernel access', bad: 'Known bad games',
    lesser: 'Lesser-known bad games', overpriced: 'Overpriced games',
};
const FLAT = Object.keys(FLAT_NAME).filter(k => Array.isArray(DATA[k]) && DATA[k].length > 0);
// The folders (data/presets.json folders), in the drawer's order (by English
// name) after the AI one, and the lists that stay single rows.
const FOLDER_NAME = { bad: 'Bad games', drm: 'DRM', eula: 'EULA' };
const FOLDERS = Object.keys(FOLDER_NAME).filter(f => DATA.folders && DATA.folders[f]);
const folderOf = (key) => key.startsWith('ai_') ? 'ai' : FOLDERS.find(f => DATA.folders[f].lists.includes(key));
const SINGLES = FLAT.filter(k => !folderOf(k));

const queuedJob = (key) => ({
    id: 'job_preset_' + key + '_1', type: 'preset', curatorId: 'preset_' + key, presetKey: key,
    appids: ['1'], total: 1, status: 'paused',
});

async function openPopup(page, context) {
    const extId = await getExtensionId(context);
    await page.goto(popupUrl(extId));
    await page.locator('#popup-root').waitFor({ timeout: 5000 });
}

// The lists drawer's block of rows (the queue's drawer has one too).
const INNER = '#lists-drawer .drawer-inner';

// Opens the drawer and waits out its slide: it clips while it moves.
async function openDrawer(page) {
    await page.locator('#lists-btn').click();
    await expect(page.locator('#lists-drawer')).toHaveClass(/open/);
    await expect(page.locator('#lists-drawer')).not.toHaveClass(/sliding/);
}

const folder = (page, f) => page.locator(`.folder[data-folder="${f}"]`);
const head = (page, f) => folder(page, f).locator(':scope > .folder-row');
const row = (page, key) => page.locator(`.list-row[data-key="${key}"]`);

// Opens folder `f` and waits out its unfolding: it clips while it moves.
async function openFolder(page, f) {
    if (await head(page, f).getAttribute('aria-expanded') !== 'true') await head(page, f).click();
    await expect(folder(page, f).locator(':scope > .fold')).toHaveClass(/open-done/);
}

// Shows a list's row: shuts the AI folder over the rest, and opens its folder.
async function showRow(page, key) {
    const f = folderOf(key);
    if (f !== 'ai' && await head(page, 'ai').getAttribute('aria-expanded') === 'true') await head(page, 'ai').click();
    if (f) await openFolder(page, f);
    await expect(row(page, key)).toBeVisible();
}

async function readQueue(context) {
    const res = await getExtensionStorage(context, 'ilap_curator_queue');
    return Array.isArray(res.ilap_curator_queue) ? res.ilap_curator_queue : [];
}

// A built-in list job's games, stored under their own key (Store.getList).
async function readList(context, job) {
    const key = 'ilap_curator_appids_' + job.id;
    return (await getExtensionStorage(context, key))[key];
}

test.beforeEach(async ({ context }) => {
    await clearExtensionStorage(context);
    await setExtensionStorage(context, { ilap_surface_mode: 'popup' });
});

test.afterEach(async ({ context }) => {
    await clearExtensionStorage(context);
});

test.describe('Popup — built-in ignore lists drawer', () => {
    test.skip(BUCKETS.length < 2 || DATA.denuvo.length === 0 || !FOLDERS.includes('drm') || !FOLDERS.includes('eula'),
        'needs two AI years, a Denuvo list and the DRM and EULA folders in data/presets.json');

    test('the drawer drops down under the tab line and back, as wide as the panel and as tall as its rows', async ({ page, context }) => {
        await openPopup(page, context);
        const drawer = page.locator('#lists-drawer');
        await expect(drawer).toBeHidden();
        await expect(page.locator('#lists-btn')).toHaveAttribute('aria-expanded', 'false');

        // A click from page script is untrusted and opens nothing.
        await page.evaluate(() => document.getElementById('lists-btn').click());
        await page.waitForTimeout(400);
        await expect(drawer).not.toHaveClass(/open/);

        const glyph = page.locator('#lists-btn > svg:not(.lists-back)');
        const restX = (await glyph.boundingBox()).x;
        const width = await page.evaluate(() => document.documentElement.scrollWidth);
        await page.locator('#lists-btn').click();
        await expect(drawer).toHaveClass(/open/);
        await expect(page.locator('#lists-btn')).toHaveAttribute('aria-expanded', 'true');
        await expect(drawer).not.toHaveClass(/sliding/);
        const box = await drawer.boundingBox();
        const panel = await page.locator('#popup-root').boundingBox();
        const line = await page.locator('#tabline').boundingBox();
        // A band right under the line (the panel's foot with no tab open), as
        // wide as the panel; the window keeps its width and grows down by it.
        expect(Math.abs(box.y - (line.y + line.height))).toBeLessThan(1);
        expect(Math.abs(box.x - panel.x)).toBeLessThan(1);
        expect(Math.abs(box.width - panel.width)).toBeLessThan(1);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
        expect(await page.evaluate(() => document.body.scrollHeight)).toBeGreaterThan(Math.round(panel.height + 100));
        const inner = page.locator(INNER);
        expect(await inner.evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0);
        // The lists glyph moved over to the right and a mark pointing down
        // came out on its left.
        await expect(page.locator('#lists-btn .lists-back')).toHaveCSS('opacity', '1');
        expect(await page.locator('#lists-btn .lists-back').evaluate(el => getComputedStyle(el).transform))
            .toMatch(/^matrix\([^,]+, -1, 1, [^,]+, 0, 0\)$/);   // rotate(-90deg): pointing down
        await expect(glyph).toHaveCSS('opacity', '1');
        await expect.poll(async () => (await glyph.boundingBox()).x).toBeGreaterThan(restX + 4);

        await page.locator('#lists-btn').click();
        await expect(page.locator('#lists-btn')).toHaveAttribute('aria-expanded', 'false');
        await expect(drawer).toHaveClass(/sliding/);
        await expect(drawer).toBeHidden();
        expect(await drawer.evaluate(el => getComputedStyle(el).visibility)).toBe('hidden');
        await expect(page.locator('#lists-btn .lists-back')).toHaveCSS('opacity', '0');
        await expect.poll(async () => Math.round((await glyph.boundingBox()).x)).toBe(Math.round(restX));
    });

    test('the lists and the tabs take turns under the line: one shuts the other, and the gear shuts the lists', async ({ page, context }) => {
        await openPopup(page, context);
        await page.locator('#lists-btn').click();
        await expect(page.locator('#lists-drawer')).toHaveClass(/open/);
        await page.locator('#settings-btn').click();
        await expect(page.locator('#popup-root')).toHaveClass(/\bset-in\b/);
        await expect(page.locator('#lists-drawer')).not.toHaveClass(/open/);
        await page.locator('#settings-back').click();
        await expect(page.locator('#settings-layer')).toBeHidden();
        await expect(page.locator('#lists-drawer')).not.toHaveClass(/open/);

        await page.locator('#tab-ai').click();
        await expect(page.locator('#tab-ai')).toHaveAttribute('aria-selected', 'true');
        await page.locator('#lists-btn').click();
        await expect(page.locator('#lists-drawer')).toHaveClass(/open/);
        await expect(page.locator('#tab-ai')).toHaveAttribute('aria-selected', 'false');

        await page.locator('#tab-ai').click();
        await expect(page.locator('#tab-ai')).toHaveAttribute('aria-selected', 'true');
        await expect(page.locator('#lists-drawer')).not.toHaveClass(/open/);
        await expect(page.locator('#lists-btn')).toHaveAttribute('aria-expanded', 'false');
    });

    test('a switch between the lists and a tab is one move, as a switch between two tabs', async ({ page, context }) => {
        // Every frame of a switch: the window's height and the heights of the
        // lists' band and the tabs' panel. The one coming in takes over the
        // other's room at once and grows or shrinks from there, so the two
        // never share the room under the line (two of them moving at once
        // slide the line between them up and down, which jitters), and the
        // window only grows or only shrinks.
        const watch = () => page.evaluate(() => new Promise((resolve) => {
            const out = [];
            const h = (sel) => document.querySelector(sel).getBoundingClientRect().height;
            const t0 = performance.now();
            const tick = () => {
                out.push([document.body.scrollHeight, h('#lists-drawer'), h('#tab-panel')]);
                if (performance.now() - t0 < 700) requestAnimationFrame(tick); else resolve(out);
            };
            requestAnimationFrame(tick);
        }));
        const check = (frames, what) => {
            const shared = frames.filter(([, l, p]) => l > 0 && p > 0);
            expect(shared, `${what}: frames with both under the line`).toEqual([]);
            const steps = frames.slice(1).map((f, k) => f[0] - frames[k][0]).filter(d => d);
            expect(steps.every(d => d > 0) || steps.every(d => d < 0), `${what}: ${frames.map(f => f[0]).join(' ')}`).toBe(true);
        };
        await openPopup(page, context);
        await page.locator('#lists-btn').click();
        await expect(page.locator('#lists-drawer')).not.toHaveClass(/sliding/);

        const toAi = watch();
        await page.locator('#tab-ai').click();
        check(await toAi, 'lists to AI');
        await expect(page.locator('#lists-drawer')).not.toHaveClass(/open/);

        const toLists = watch();
        await page.locator('#lists-btn').click();
        check(await toLists, 'AI to lists');
        await expect(page.locator('#tab-ai')).toHaveAttribute('aria-selected', 'false');
    });

    test('the AI folder unfolds its years and folds the rows under it into one "…" row, and "…" shuts it', async ({ page, context }) => {
        await openPopup(page, context);
        await openDrawer(page);
        // Shut at first: the folders and the single lists, no "…".
        await expect(page.locator('.more-row')).toBeHidden();
        await expect(head(page, 'drm')).toBeVisible();
        await expect(row(page, 'ai_' + FIRST)).toBeHidden();

        await head(page, 'ai').click();
        await expect(head(page, 'ai')).toHaveAttribute('aria-expanded', 'true');
        await expect(page.locator('#ai-pane .list-row:not(.folder-row) .list-name')).toHaveText(BUCKETS.map(label));
        await expect(page.locator('.more-row')).toBeVisible();
        await expect(page.locator('.more-row')).toHaveAccessibleName('Show all lists');
        await expect(head(page, 'drm')).toBeHidden();
        for (const k of SINGLES) await expect(row(page, k)).toBeHidden();

        await page.locator('.more-row').click();
        await expect(head(page, 'ai')).toHaveAttribute('aria-expanded', 'false');
        await expect(page.locator('.more-row')).toBeHidden();
        await expect(row(page, 'ai_' + FIRST)).toBeHidden();
        await expect(head(page, 'drm')).toBeVisible();
        for (const k of SINGLES) await expect(row(page, k)).toBeVisible();
    });

    test('on the shortest panel with the AI folder open the block drops under the line and nothing scrolls', async ({ page, context }) => {
        // Already Played set to off drops its hint line: the panel is at its shortest.
        await setExtensionStorage(context, { ilap_platform_key: 'off' });
        await openPopup(page, context);
        await openDrawer(page);
        await openFolder(page, 'ai');
        const m = await page.evaluate((sel) => {
            const inner = document.querySelector(sel);
            const line = document.getElementById('tabline').getBoundingClientRect();
            const r = inner.getBoundingClientRect();
            const more = document.querySelector('.more-row').getBoundingClientRect();
            return {
                lineBottom: line.bottom, top: r.top, bottom: r.bottom, moreBottom: more.bottom,
                inner: inner.scrollHeight > inner.clientHeight,
                page: document.documentElement.scrollHeight > document.documentElement.clientHeight,
            };
        }, INNER);
        expect(m.top).toBeGreaterThanOrEqual(m.lineBottom - 0.5);
        expect(m.moreBottom).toBeLessThanOrEqual(m.bottom + 0.5);
        expect(m.inner, 'the block does not scroll').toBe(false);
        expect(m.page, 'the window itself never scrolls').toBe(false);
    });

    test('the drawer drops down and folds up over several frames, and the window never changes width', async ({ page, context }) => {
        // A toolbar popup window that grows sideways flashes as the browser
        // redraws it; growing down does not show.
        await openPopup(page, context);
        const watch = () => page.evaluate(() => new Promise((resolve) => {
            const d = document.getElementById('lists-drawer');
            const out = [];
            // From the drawer's first frame: it reads its rows before it moves,
            // which takes longer on a busy machine.
            let t0 = null;
            const t1 = performance.now();
            const tick = () => {
                const h = d.getBoundingClientRect().height;
                out.push({ h, page: document.documentElement.scrollWidth });
                if (t0 === null && (h > 0 || out.length > 1 && h !== out[0].h)) t0 = performance.now();
                const done = t0 !== null ? performance.now() - t0 >= 700 : performance.now() - t1 >= 5000;
                if (done) resolve(out); else requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
        }));
        const width = await page.evaluate(() => document.documentElement.scrollWidth);
        const opening = watch();
        await page.locator('#lists-btn').click();
        const open = await opening;
        const full = Math.max(...open.map(f => f.h));
        expect(full).toBeGreaterThan(150);
        expect(open.filter(f => f.h > 0 && f.h < full).length, 'the drawer drops over several frames').toBeGreaterThan(3);
        expect(open.every(f => f.page === width), 'the window keeps its width').toBe(true);

        const shutting = watch();
        await page.locator('#lists-btn').click();
        const shut = await shutting;
        expect(shut.filter(f => f.h > 0 && f.h < full).length, 'the drawer folds over several frames').toBeGreaterThan(3);
        expect(shut[shut.length - 1].h).toBe(0);
        expect(shut.every(f => f.page === width), 'the window keeps its width').toBe(true);
    });

    test('the drawer offers the AI folder, then the folders and the single lists, each with its game count', async ({ page, context }) => {
        await openPopup(page, context);
        await openDrawer(page);
        const lang = (n) => n.toLocaleString('en');
        await expect(page.locator('#lists-drawer .folder-row > .list-name, #lists-pane .rest-fold > .fold-in > .list-row > .list-name'))
            .toHaveText(['AI-generated games', ...FOLDERS.map(f => FOLDER_NAME[f]), ...SINGLES.map(k => FLAT_NAME[k])]);
        // A folder counts each game once, however many of its lists have it,
        // and has no + of its own.
        const aiGames = new Set(Object.values(DATA.ai).flat().map(Number));
        await expect(head(page, 'ai').locator('.list-count')).toHaveText(lang(aiGames.size));
        for (const f of FOLDERS) {
            const games = new Set(DATA.folders[f].lists.flatMap(k => DATA[k].map(Number)));
            expect(DATA.folders[f].n, `${f}: unique games`).toBe(games.size);
            await expect(head(page, f).locator('.list-count')).toHaveText(lang(games.size));
        }
        await expect(page.locator('.folder-row .list-add')).toHaveCount(0);
        for (const k of SINGLES) {
            await expect(row(page, k).locator('.list-count')).toHaveText(lang(DATA[k].length));
            await expect(row(page, k).locator('.list-add')).toBeEnabled();
        }
        // Each folder open: its lists, each with its count and its +.
        for (const f of FOLDERS) {
            await openFolder(page, f);
            const lists = DATA.folders[f].lists;
            await expect(folder(page, f).locator('.fold .list-name')).toHaveText(lists.map(k => FLAT_NAME[k]));
            for (const k of lists) {
                await expect(row(page, k).locator('.list-count')).toHaveText(lang(DATA[k].length));
                await expect(row(page, k).locator('.list-add')).toBeEnabled();
            }
        }
        await openFolder(page, 'ai');
        for (const b of BUCKETS) {
            await expect(row(page, 'ai_' + b).locator('.list-count')).toHaveText(lang(DATA.ai[b].length));
            await expect(row(page, 'ai_' + b).locator('.list-add')).toBeEnabled();
        }
    });

    test('+ queues a year as its own job; the drawer stays open and the row says it is queued', async ({ page, context }) => {
        await openPopup(page, context);
        await openDrawer(page);
        const bucket = SECOND;
        await showRow(page, 'ai_' + bucket);
        await row(page, 'ai_' + bucket).locator('.list-add').click();

        await expect.poll(async () => (await readQueue(context)).length).toBe(1);
        const [job] = await readQueue(context);
        expect(job).toMatchObject({
            type: 'preset', curatorId: 'preset_ai_' + bucket, presetKey: 'ai_' + bucket,
            presetRev: DATA.rev['ai_' + bucket], status: 'pending', total: withDlcs(DATA.ai[bucket]).length,
        });
        // Each game's DLCs follow it (src/dlc.js, on by default).
        expect(await readList(context, job)).toEqual(withDlcs(DATA.ai[bucket]));

        // The drawer stays open and the queue is not opened for it: the row
        // flies into the job count, which then counts it.
        await expect(page.locator('#lists-drawer')).toHaveClass(/open/);
        await expect(page.locator('#queue-btn')).toHaveAttribute('aria-expanded', 'false');
        await expect(page.locator('#queue-jobs-chip')).toHaveText('1');
        await expect(row(page, 'ai_' + bucket).locator('.list-state.is-queued')).toHaveAttribute('aria-label', 'In queue');
        await expect(row(page, 'ai_' + bucket).locator('.list-add')).toHaveCount(0);
        await page.locator('#queue-btn').click();
        await expect(page.locator('.queue-job-name')).toHaveText(jobName(bucket));
        await expect(page.locator('.queue-job-glyph')).toBeVisible();
    });

    test('the keyboard opens the drawer on the AI folder, opens it and adds a year; "…" shuts it, Escape the drawer', async ({ page, context }) => {
        await openPopup(page, context);
        await page.locator('#lists-btn').focus();
        await page.keyboard.press('Enter');
        await expect(page.locator('#lists-drawer')).toHaveClass(/open/);
        await expect(head(page, 'ai')).toBeFocused();

        await page.keyboard.press('Enter');
        await expect(head(page, 'ai')).toHaveAttribute('aria-expanded', 'true');
        // The row's ⟳ comes first, then its +.
        await page.keyboard.press('Tab');
        await expect(row(page, 'ai_' + FIRST).locator('.list-auto')).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(row(page, 'ai_' + FIRST).locator('.list-add')).toBeFocused();
        await page.keyboard.press('Enter');
        await expect.poll(async () => (await readQueue(context)).map(j => j.presetKey)).toEqual(['ai_' + FIRST]);

        // The "…" row shuts the AI folder and hands the focus to its row.
        await page.locator('.more-row').focus();
        await page.keyboard.press('Enter');
        await expect(head(page, 'ai')).toHaveAttribute('aria-expanded', 'false');
        await expect(head(page, 'ai')).toBeFocused();
        await expect(page.locator('.more-row')).toBeHidden();

        await page.keyboard.press('Escape');
        await expect(page.locator('#lists-drawer')).not.toHaveClass(/open/);
        await expect(page.locator('#lists-btn')).toBeFocused();
    });

    test('a triple click on + queues the list once', async ({ page, context }) => {
        // The + goes off while the list goes in, and the row says it is queued
        // once it is. A triple click and three quick separate presses each
        // land one job.
        await openPopup(page, context);
        await openDrawer(page);
        await showRow(page, 'denuvo');
        await row(page, 'denuvo').locator('.list-add').click({ clickCount: 3 });
        await expect.poll(async () => (await readQueue(context)).map(j => j.presetKey)).toEqual(['denuvo']);

        await showRow(page, SINGLES[0]);
        const add = row(page, SINGLES[0]).locator('.list-add');
        const box = await add.boundingBox();
        for (let i = 0; i < 3; i++) {
            await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
            await page.waitForTimeout(40);
        }
        await expect.poll(async () => (await readQueue(context)).map(j => j.presetKey)).toEqual(['denuvo', SINGLES[0]]);
        await page.waitForTimeout(800);
        expect((await readQueue(context)).map(j => j.presetKey)).toEqual(['denuvo', SINGLES[0]]);
        await expect(page.locator('#queue-jobs-chip')).toHaveText('2');
    });

    test('Enter held on + queues one list, its auto-repeat queues nothing', async ({ page, context }) => {
        await openPopup(page, context);
        await openDrawer(page);
        await showRow(page, 'denuvo');
        await row(page, 'denuvo').locator('.list-add').focus();
        for (let i = 0; i < 8; i++) { await page.keyboard.down('Enter'); await page.waitForTimeout(60); }
        await page.keyboard.up('Enter');
        await page.waitForTimeout(800);
        expect((await readQueue(context)).map(j => j.presetKey)).toEqual(['denuvo']);
    });

    test('Kernel access says what it covers in a tip over its name, also to the keyboard on its +', async ({ page, context }) => {
        await openPopup(page, context);
        await openDrawer(page);
        await showRow(page, 'anticheat');
        const tip = row(page, 'anticheat').locator('.list-tip');
        await expect(tip).toBeHidden();
        await row(page, 'anticheat').locator('.list-name').hover();
        await expect(tip).toBeVisible();
        await expect(tip).toHaveText('Kernel-level anti-cheat and EULAs that ask for kernel access.');
        await expect(row(page, 'anticheat').locator('.list-add')).toHaveAttribute('aria-describedby', 'list-tip-anticheat');
        // Inside the drawer: it opens no scrollbar and nothing cuts it.
        const inner = page.locator(INNER);
        const box = await tip.boundingBox();
        const frame = await inner.boundingBox();
        expect(box.x).toBeGreaterThanOrEqual(frame.x);
        expect(box.x + box.width).toBeLessThanOrEqual(frame.x + frame.width);
        expect(await inner.evaluate(el => el.scrollHeight <= el.clientHeight)).toBe(true);
        // The bad games lists have one too, the other lists none.
        await expect(page.locator('#lists-pane .list-tip')).toHaveCount(['anticheat', 'bad', 'lesser', 'overpriced'].filter(k => FLAT.includes(k)).length);
    });

    test('a cut EULA list name shows whole over itself on hover, inside the drawer', async ({ page, context }) => {
        await openPopup(page, context);
        await openDrawer(page);
        await showRow(page, 'eularetro');
        const name = row(page, 'eularetro').locator('.list-name');
        const full = row(page, 'eularetro').locator('.list-name-full');
        // Cut to the row's room, on one line.
        await name.evaluate(el => { el.style.maxWidth = '60px'; });
        expect(await name.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
        await expect(full).toBeHidden();
        await name.hover();
        await expect(full).toBeVisible();
        await expect(full).toHaveText('EULA can change at any time');
        const box = await full.boundingBox();
        const frame = await page.locator(INNER).boundingBox();
        expect(box.x + box.width).toBeLessThanOrEqual(frame.x + frame.width);
        await page.mouse.move(0, 0);
        await expect(full).toBeHidden();
    });

    test('each whole list queues as its own job under its name', async ({ page, context }) => {
        // Three jobs fill the queue.
        const queued = FLAT.slice(0, 3);
        await openPopup(page, context);
        await openDrawer(page);
        for (const key of queued) {
            await showRow(page, key);
            await row(page, key).locator('.list-add').click();
            await expect.poll(async () => (await readQueue(context)).map(j => j.presetKey)).toContain(key);
        }
        await expect.poll(async () => (await readQueue(context)).map(j => j.presetKey)).toEqual(queued);
        const jobs = await readQueue(context);
        for (const [i, key] of queued.entries()) {
            expect(jobs[i]).toMatchObject({ presetKey: key, presetRev: DATA.rev[key], total: withDlcs(DATA[key]).length });
            expect(await readList(context, jobs[i])).toEqual(withDlcs(DATA[key]));
        }
        await page.locator('#queue-btn').click();
        await expect(page.locator('.queue-job-name')).toHaveText(queued.map(k => FLAT_NAME[k]));
    });

    test('a list run to its end in this version says so, an updated one is offered again', async ({ page, context }) => {
        await setExtensionStorage(context, {
            ['ilap_preset_done_ai_' + FIRST]: DATA.rev['ai_' + FIRST],
            ilap_preset_done_denuvo: 'an older rev',
        });
        await openPopup(page, context);
        await openDrawer(page);

        // Denuvo was run at another rev: this build's list changed since.
        await showRow(page, 'denuvo');
        await expect(row(page, 'denuvo').locator('.list-add')).toBeEnabled();
        // The finished year shows its state in place of the +, the next one is on offer.
        await showRow(page, 'ai_' + FIRST);
        const done = row(page, 'ai_' + FIRST).locator('.list-state.is-done');
        // A green ✓ in the +'s width, named and with its tip.
        await expect(done).toHaveAccessibleName('Ignored');
        expect((await done.boundingBox()).width).toBe(26);
        await expect(done.locator('.list-done-tip')).toBeHidden();
        await done.focus();
        await expect(done.locator('.list-done-tip')).toBeVisible();
        await expect(done.locator('.list-done-tip')).toHaveText('Ignored');
        await expect(row(page, 'ai_' + SECOND).locator('.list-add')).toBeEnabled();
    });

    test('an Undo that takes a list\'s mark off offers the list again in an open drawer', async ({ page, context }) => {
        await setExtensionStorage(context, { ilap_preset_done_denuvo: DATA.rev.denuvo });
        await openPopup(page, context);
        await openDrawer(page);
        await showRow(page, 'denuvo');
        await expect(row(page, 'denuvo').locator('.list-state.is-done')).toHaveAccessibleName('Ignored');

        // What the drainer does on a rollback of one of its games (DoneMarks.unmarkPresets).
        await page.evaluate(() => new Promise(r => chrome.storage.local.remove('ilap_preset_done_denuvo', r)));
        await expect(row(page, 'denuvo').locator('.list-add')).toBeEnabled();
    });

    test('a list paused halfway and removed is offered again and queues afresh', async ({ page, context }) => {
        await openPopup(page, context);
        await openDrawer(page);
        await showRow(page, 'denuvo');
        await row(page, 'denuvo').locator('.list-add').click();
        await expect.poll(async () => (await readQueue(context)).length).toBe(1);
        const [first] = await readQueue(context);
        // Halfway through, as a drainer would have left it.
        await setExtensionStorage(context, { ['ilap_curator_cursor_' + first.id]: Math.floor(first.total / 2) });

        await page.locator('#queue-btn').click();
        await expect(page.locator('#queue-drawer')).not.toHaveClass(/sliding/);
        await page.locator('.queue-act[data-act="pause"]').click();
        await page.locator('.queue-act[data-act="remove"]').click();
        await page.locator('.queue-act[data-act="confirm"]').click();
        await expect.poll(async () => (await readQueue(context)).length).toBe(0);

        const keys = Object.keys(await getExtensionStorage(context, null));
        expect(keys.filter(k => k.startsWith('ilap_preset_done_'))).toEqual([]);

        // The queue rolls up off the lists, which stayed open under it.
        await page.locator('#queue-btn').click();
        await expect(page.locator('#queue-drawer')).toBeHidden();
        await expect(page.locator('#lists-drawer')).toHaveClass(/open/);
        const add = row(page, 'denuvo').locator('.list-add');
        await expect(add).toBeEnabled();
        await add.click();

        await expect.poll(async () => (await readQueue(context)).length).toBe(1);
        const [second] = await readQueue(context);
        expect(second.presetKey).toBe('denuvo');
        expect(second.id).not.toBe(first.id);
        expect(second.status).toBe('pending');
        const cursor = await getExtensionStorage(context, 'ilap_curator_cursor_' + second.id);
        expect(cursor['ilap_curator_cursor_' + second.id]).toBeUndefined();
    });

    test('a list already in the queue says so in place of the +', async ({ page, context }) => {
        await setExtensionStorage(context, { ilap_curator_queue: [queuedJob('denuvo')] });
        await openPopup(page, context);
        await openDrawer(page);
        await expect(row(page, 'denuvo')).toHaveClass(/is-queued/);
        await expect(row(page, 'denuvo').locator('.list-state.is-queued')).toHaveAttribute('aria-label', 'In queue');
        await expect(row(page, 'denuvo').locator('.list-add')).toHaveCount(0);
    });

    test('a queued list shows a ✓ in the +\'s place, drawn in once, and keeps its colour; a year shows it too', async ({ page, context }) => {
        await openPopup(page, context);
        await openDrawer(page);
        await showRow(page, 'denuvo');
        const add = row(page, 'denuvo').locator('.list-add');
        const slot = await add.boundingBox();
        await add.click();
        const mark = row(page, 'denuvo').locator('.list-state.is-queued');
        await expect(mark).toHaveAttribute('aria-label', 'In queue');
        await expect(mark).toHaveClass(/fresh/);
        expect(await mark.locator('path').evaluate(el => getComputedStyle(el).animationName)).toBe('ilap-check-draw');
        // Where the + was, as wide: the row keeps its layout.
        const box = await mark.boundingBox();
        expect(Math.abs((box.x + box.width) - (slot.x + slot.width))).toBeLessThan(1);
        expect(Math.abs(box.width - slot.width)).toBeLessThan(1);
        // Not run yet, so the name is not greyed as a finished list's is.
        expect(await row(page, 'denuvo').locator('.list-name').evaluate(el => getComputedStyle(el).color)).toBe('rgb(199, 213, 224)');

        // A redraw (an AI year queued elsewhere) keeps the ✓ still, and the year shows its own.
        await setExtensionStorage(context, { ilap_curator_queue: (await readQueue(context)).concat([queuedJob('ai_' + SECOND)]) });
        const year = row(page, 'ai_' + SECOND);
        await expect(year.locator('.list-state.is-queued')).toHaveAttribute('aria-label', 'In queue');
        await expect(year.locator('.list-state svg')).toHaveCount(1);
        await expect(year).not.toHaveClass(/is-done/);
        await expect(mark).not.toHaveClass(/fresh/);
    });

    test('an open drawer takes the + off a list queued elsewhere', async ({ page, context }) => {
        await openPopup(page, context);
        await openDrawer(page);
        await expect(row(page, 'denuvo').locator('.list-add')).toBeEnabled();

        // Another tab, or the curator page, queues the same list.
        await setExtensionStorage(context, { ilap_curator_queue: [queuedJob('denuvo')] });
        await expect(row(page, 'denuvo').locator('.list-state.is-queued')).toHaveAttribute('aria-label', 'In queue');
        await expect(row(page, 'ai_' + FIRST).locator('.list-add')).toBeEnabled();
    });

    test('a full queue takes no list and says so', async ({ page, context }) => {
        const jobs = [1, 2, 3].map(n => ({
            id: 'job_' + n, type: 'curator', curatorId: String(n), curatorName: 'C' + n,
            filter: 'not_recommended', appids: ['1'], total: 1, status: 'paused',
        }));
        await setExtensionStorage(context, { ilap_curator_queue: jobs });
        await openPopup(page, context);
        await openDrawer(page);
        await showRow(page, 'ai_' + FIRST);
        await row(page, 'ai_' + FIRST).locator('.list-add').click();

        await expect(page.locator('#ai-pane .list-msg')).toHaveText('Not added — the queue is full');
        expect((await readQueue(context)).map(j => j.id)).toEqual(['job_1', 'job_2', 'job_3']);
    });

    test('+ flies the row into the job count, which counts it once it lands', async ({ page, context }) => {
        await openPopup(page, context);
        await openDrawer(page);
        await showRow(page, 'denuvo');
        await row(page, 'denuvo').locator('.list-add').click();
        // In flight: a copy of the row, inert, while the count still says 0.
        const ghost = page.locator('.list-ghost');
        await expect(ghost).toHaveCount(1);
        await expect(ghost).toHaveText(/Denuvo/);
        await expect(page.locator('#queue-jobs-chip')).toHaveText('0');
        expect(await ghost.evaluate(el => el.inert && el.querySelectorAll('[data-key], [role], [id], [aria-label]').length === 0)).toBe(true);
        // Landed: the copy is gone and the count has the list.
        await expect(ghost).toHaveCount(0);
        await expect(page.locator('#queue-jobs-chip')).toHaveText('1');
        await expect(page.locator('#lists-drawer')).toHaveClass(/open/);
    });

    test('a folder unfolds and folds as it fades, out of reach once shut; one is open at a time and its caret turns', async ({ page, context }) => {
        await openPopup(page, context);
        await openDrawer(page);
        const fold = folder(page, 'drm').locator(':scope > .fold');
        const moves = await fold.evaluate(el => getComputedStyle(el).transitionProperty);
        expect(moves).toContain('grid-template-rows');
        expect(moves).toContain('opacity');
        await expect(fold).toHaveAttribute('inert', '');
        await expect(row(page, 'denuvo')).toBeHidden();

        const watch = page.evaluate(() => new Promise((resolve) => {
            const el = document.querySelector('.folder[data-folder="drm"] > .fold');
            const out = [];
            const t0 = performance.now();
            const tick = () => {
                out.push(el.getBoundingClientRect().height);
                if (performance.now() - t0 < 450) requestAnimationFrame(tick); else resolve(out);
            };
            requestAnimationFrame(tick);
        }));
        await head(page, 'drm').click();
        const heights = await watch;
        expect(new Set(heights.map(Math.round)).size, 'the folder unfolds over several frames').toBeGreaterThan(4);
        await expect(fold).toHaveClass(/open-done/);
        await expect(fold).not.toHaveAttribute('inert', '');
        await expect(row(page, 'denuvo')).toBeVisible();
        await expect(head(page, 'drm')).toHaveAttribute('aria-expanded', 'true');
        // rotate(90deg): the caret points down.
        await expect.poll(() => head(page, 'drm').locator('.caret').evaluate(el => getComputedStyle(el).transform))
            .toMatch(/^matrix\([^,]+, 1, -1, [^,]+, 0, 0\)$/);

        // Another folder shuts the open one.
        await head(page, 'eula').click();
        await expect(head(page, 'drm')).toHaveAttribute('aria-expanded', 'false');
        await expect(row(page, 'denuvo')).toBeHidden();
        await expect(row(page, 'eula')).toBeVisible();
        // A click on the open folder shuts it, and the drawer stays out.
        await head(page, 'eula').click();
        await expect(row(page, 'eula')).toBeHidden();
        await expect(page.locator('#lists-drawer')).toHaveClass(/open/);
    });

    test('the drawer opens on the folder left open last time', async ({ page, context }) => {
        await openPopup(page, context);
        await openDrawer(page);
        await openFolder(page, 'eula');
        await expect.poll(async () => (await getExtensionStorage(context, 'ilap_lists_folder')).ilap_lists_folder).toBe('eula');

        await page.reload();
        await page.locator('#popup-root').waitFor();
        await openDrawer(page);
        await expect(head(page, 'eula')).toHaveAttribute('aria-expanded', 'true');
        await expect(row(page, 'eula')).toBeVisible();
        // Shut, it stays shut.
        await head(page, 'eula').click();
        await expect.poll(async () => (await getExtensionStorage(context, 'ilap_lists_folder')).ilap_lists_folder).toBe('');
    });
});

// The blue dot (ListPanes _dot, DoneMarks.presetMarks): a list the user ran to
// its end at an older version of it than this build ships, so a run would
// ignore its new games. Its done mark keeps the rev it ran at. The list's dot
// stays until it runs again. The lists button's and each folder's go once
// they have been open, until another list, or a newer version of one, is
// updated (ilap_lists_seen_<scope>).
test.describe('Popup — built-in lists changed since they were run', () => {
    test.skip(BUCKETS.length < 2 || DATA.denuvo.length === 0 || !DATA.bad || !DATA.vr || !DATA.anticheat,
        'needs two AI years and the Denuvo, Kernel access, VR and Known bad lists in data/presets.json');

    const OLD = 'older00';
    const TIP = 'This list changed after you ran it. Run it again to ignore the new games.';
    const done = (key) => 'ilap_preset_done_' + key;
    const seen = (scope) => 'ilap_lists_seen_' + scope;
    const mark = (key) => key + '@' + DATA.rev[key];
    const dot = (page, key) => row(page, key).locator('.list-dot');
    const btnDot = (page) => page.locator('#lists-btn > .lists-dot');

    test('a list run at an older version has a dot by its name, and so have its folder and the "…" row', async ({ page, context }) => {
        await setExtensionStorage(context, {
            [done('denuvo')]: OLD,
            // An AI list's keep tags are cut off before the compare.
            [done('ai_' + SECOND)]: OLD + '+t',
            [done('vr')]: DATA.rev.vr,
            // A list this build no longer ships.
            [done('ai_1999')]: OLD,
        });
        await openPopup(page, context);
        await openDrawer(page);

        // Shut, a folder shows the dot of a list in it. Its dot is a picture:
        // the folder's row is the button.
        await expect(head(page, 'drm').locator('.list-dot')).toBeVisible();
        await expect(head(page, 'drm').locator('.list-dot')).toHaveAttribute('aria-hidden', 'true');
        await expect(head(page, 'ai').locator('.list-dot')).toBeVisible();
        for (const f of FOLDERS.filter(f => f !== 'drm')) await expect(head(page, f).locator('.list-dot')).toHaveCount(0);

        // The AI folder open: the year with a dot, and the "…" row with the dot of the folder under it.
        await openFolder(page, 'ai');
        await expect(dot(page, 'ai_' + SECOND)).toBeVisible();
        await expect(page.locator('#ai-pane .list-row:not(.folder-row) > .list-dot')).toHaveCount(1);
        await expect(page.locator('.more-row .list-dot')).toBeVisible();

        // A list's dot is a picture out of the tab order, its tip the + button's description.
        await showRow(page, 'denuvo');
        await expect(dot(page, 'denuvo')).toBeVisible();
        expect(await dot(page, 'denuvo').evaluate(el => el.tagName)).toBe('SPAN');
        await expect(row(page, 'denuvo').locator('.list-add')).toBeEnabled();
        await expect(row(page, 'denuvo').locator('.list-add')).toHaveAccessibleDescription(TIP);
        // Right after the name, where the row's gap would be.
        const name = await row(page, 'denuvo').locator('.list-name').boundingBox();
        const box = await dot(page, 'denuvo').boundingBox();
        expect(Math.abs(box.x - (name.x + name.width))).toBeLessThanOrEqual(1);
        // Done at this version: no dot. Only Denuvo has one among the whole lists.
        await expect(row(page, 'vr')).toHaveClass(/is-done/);
        await expect(page.locator('#lists-pane .list-row:not(.folder-row):not(.more-row) > .list-dot')).toHaveCount(1);
    });

    test('the dot grows in as it fades in, once, and stays put through a redraw', async ({ page, context }) => {
        await setExtensionStorage(context, { [done('denuvo')]: OLD });
        await openPopup(page, context);
        await openDrawer(page);
        const inner = dot(page, 'denuvo').locator('.list-dot-in');
        expect(await inner.evaluate(el => getComputedStyle(el).animationName)).toBe('ilap-dot-in');
        // A redraw (another list queued elsewhere) keeps the dot as it is.
        await setExtensionStorage(context, { ilap_curator_queue: [queuedJob('vr')] });
        await expect(row(page, 'vr').locator('.list-state.is-queued')).toHaveAttribute('aria-label', 'In queue');
        await expect(dot(page, 'denuvo')).toHaveClass(/kept/);
        expect(await inner.evaluate(el => getComputedStyle(el).animationName)).toBe('none');
    });

    test('its tip shows on hover and in the + button\'s keyboard focus, inside the drawer, over or under the row', async ({ page, context }) => {
        await setExtensionStorage(context, {
            [done('ai_' + FIRST)]: OLD, [done('denuvo')]: OLD, [done('anticheat')]: OLD, [done('vr')]: OLD,
        });
        await openPopup(page, context);
        await openDrawer(page);
        const inside = async (tip, key) => {
            await expect(tip).toBeVisible();
            await expect.poll(() => tip.evaluate(el => getComputedStyle(el).opacity)).toBe('1');
            const frame = await page.locator(INNER).boundingBox();
            const b = await tip.boundingBox();
            expect(b.x).toBeGreaterThanOrEqual(frame.x);
            expect(b.x + b.width).toBeLessThanOrEqual(frame.x + frame.width);
            expect(b.y).toBeGreaterThanOrEqual(frame.y);
            expect(b.y + b.height).toBeLessThanOrEqual(frame.y + frame.height);
            return { tip: b, row: await row(page, key).boundingBox() };
        };
        const dotTip = (key) => dot(page, key).locator('.list-dot-tip');
        await expect(dotTip('vr')).toBeHidden();
        // The top year's tip drops under it, a row low in the block has it over it.
        await openFolder(page, 'ai');
        await dot(page, 'ai_' + FIRST).hover();
        await expect(dotTip('ai_' + FIRST)).toHaveText(TIP);
        const top = await inside(dotTip('ai_' + FIRST), 'ai_' + FIRST);
        expect(top.tip.y).toBeGreaterThanOrEqual(top.row.y + top.row.height - 1);
        await showRow(page, 'vr');
        await dot(page, 'vr').hover();
        const low = await inside(dotTip('vr'), 'vr');
        expect(low.tip.y + low.tip.height).toBeLessThanOrEqual(low.row.y + 1);
        expect(await page.locator(INNER).evaluate(el => el.scrollHeight <= el.clientHeight)).toBe(true);
        await page.mouse.move(0, 0);

        // The keyboard: the dot is no tab stop. Tabs from the folder's row go
        // past the ⟳ to the +, which shows the tip.
        await openFolder(page, 'drm');
        await head(page, 'drm').focus();
        await page.keyboard.press('Tab');
        await page.keyboard.press('Tab');
        await expect(row(page, 'denuvo').locator('.list-add')).toBeFocused();
        await inside(dotTip('denuvo'), 'denuvo');
        // Kernel access has a tip of its own: it shows over the row, the dot's under it.
        await page.keyboard.press('Tab');
        await page.keyboard.press('Tab');
        await expect(row(page, 'anticheat').locator('.list-add')).toBeFocused();
        await expect(row(page, 'anticheat').locator('.list-add')).toHaveAttribute('aria-describedby', 'list-tip-anticheat list-dot-tip-anticheat');
        const own = await inside(row(page, 'anticheat').locator('.list-tip'), 'anticheat');
        const under = await inside(dotTip('anticheat'), 'anticheat');
        expect(own.tip.y + own.tip.height).toBeLessThanOrEqual(own.row.y + 1);
        expect(under.tip.y).toBeGreaterThanOrEqual(under.row.y + under.row.height - 1);
    });

    test('a click on the dot or its row leaves it: it stays until the list runs again', async ({ page, context }) => {
        await setExtensionStorage(context, { [done('denuvo')]: OLD });
        await openPopup(page, context);
        await openDrawer(page);
        await showRow(page, 'denuvo');
        await dot(page, 'denuvo').click();
        await row(page, 'denuvo').locator('.list-name').click();
        await expect(dot(page, 'denuvo')).not.toHaveClass(/leaving/);
        await expect(dot(page, 'denuvo')).toBeVisible();

        await page.reload();
        await page.locator('#popup-root').waitFor();
        await openDrawer(page);
        await showRow(page, 'denuvo');
        await expect(dot(page, 'denuvo')).toBeVisible();
    });

    test('a folder\'s dot stays while it is open and goes as it shuts, until another list in it changes', async ({ page, context }) => {
        await setExtensionStorage(context, { [done('ai_' + FIRST)]: OLD });
        await openPopup(page, context);
        await openDrawer(page);
        const aiDot = head(page, 'ai').locator('.list-dot');
        await expect(aiDot).toBeVisible();
        await openFolder(page, 'ai');
        await expect(aiDot).toBeVisible();
        await expect.poll(async () => (await getExtensionStorage(context, seen('ai')))[seen('ai')]).toEqual([mark('ai_' + FIRST)]);

        // Shut, it folds away. The year keeps its own.
        await head(page, 'ai').click();
        await expect(aiDot).toHaveClass(/leaving/);
        await expect(aiDot).toHaveCount(0);
        await expect(dot(page, 'ai_' + FIRST)).toHaveCount(1);

        // Still gone on the next open, until another year changes.
        await page.reload();
        await page.locator('#popup-root').waitFor();
        await openDrawer(page);
        await expect(head(page, 'ai').locator('.list-dot')).toHaveCount(0);
        await setExtensionStorage(context, { [done('ai_' + SECOND)]: OLD });
        await expect(head(page, 'ai').locator('.list-dot')).toBeVisible();
    });

    test('a folder open as the drawer opens counts as seen, its dot gone as the drawer shuts', async ({ page, context }) => {
        await setExtensionStorage(context, { [done('denuvo')]: OLD, ilap_lists_folder: 'drm' });
        await openPopup(page, context);
        await openDrawer(page);
        await expect(head(page, 'drm')).toHaveAttribute('aria-expanded', 'true');
        await expect(head(page, 'drm').locator('.list-dot')).toBeVisible();
        await expect.poll(async () => (await getExtensionStorage(context, seen('drm')))[seen('drm')]).toEqual([mark('denuvo')]);
        await page.locator('#lists-btn').click();
        await expect(page.locator('#lists-drawer')).not.toHaveClass(/open/);
        await openDrawer(page);
        await expect(head(page, 'drm').locator('.list-dot')).toHaveCount(0);
        await expect(dot(page, 'denuvo')).toBeVisible();
    });

    test('the lists button has a dot while a list changed since the drawer was last open, gone as it shuts', async ({ page, context }) => {
        await setExtensionStorage(context, { [done('denuvo')]: OLD });
        await openPopup(page, context);
        await expect(page.locator('#lists-btn')).toHaveClass(/has-dot/);
        await expect(btnDot(page)).toBeVisible();
        // The glyph's top right corner.
        const glyph = await page.locator('#lists-btn > svg:not(.lists-back)').boundingBox();
        const b = await btnDot(page).boundingBox();
        expect(Math.abs((b.x + b.width / 2) - (glyph.x + glyph.width))).toBeLessThanOrEqual(2);
        expect(Math.abs((b.y + b.height / 2) - glyph.y)).toBeLessThanOrEqual(3);

        // Open, it stays. Shut, it shrinks out.
        await openDrawer(page);
        await expect(page.locator('#lists-btn')).toHaveClass(/has-dot/);
        await expect.poll(async () => (await getExtensionStorage(context, seen('tab')))[seen('tab')]).toEqual([mark('denuvo')]);
        await page.locator('#lists-btn').click();
        await expect(page.locator('#lists-btn')).not.toHaveClass(/has-dot/);
        await expect(btnDot(page)).toBeHidden();

        // Gone on the next popup, until another list changes, the drawer shut.
        await page.reload();
        await page.locator('#popup-root').waitFor();
        await expect(btnDot(page)).toBeHidden();
        await setExtensionStorage(context, { [done('vr')]: OLD });
        await expect(page.locator('#lists-btn')).toHaveClass(/has-dot/);
        await expect(btnDot(page)).toBeVisible();
        // Queued, the list has no dot to show.
        await setExtensionStorage(context, { ilap_curator_queue: [queuedJob('vr')] });
        await expect(page.locator('#lists-btn')).not.toHaveClass(/has-dot/);
    });

    test('+ takes the dot with it into the queue, and a run at this version brings none back', async ({ page, context }) => {
        await setExtensionStorage(context, { [done('denuvo')]: OLD });
        await openPopup(page, context);
        await openDrawer(page);
        await showRow(page, 'denuvo');
        await row(page, 'denuvo').locator('.list-add').click();
        await expect(row(page, 'denuvo').locator('.list-state.is-queued')).toHaveAttribute('aria-label', 'In queue');
        await expect(dot(page, 'denuvo')).toHaveCount(0);

        // The drainer ran it to its end at this version.
        await setExtensionStorage(context, { ilap_curator_queue: [], [done('denuvo')]: DATA.rev.denuvo });
        await expect(row(page, 'denuvo').locator('.list-state.is-done')).toHaveAccessibleName('Ignored');
        await expect(dot(page, 'denuvo')).toHaveCount(0);
    });

    test('a keep box changed since a run, or an Undo that took the mark off, brings no dot', async ({ page, context }) => {
        await setExtensionStorage(context, {
            // Run with the translation box ticked, the box now clear: offered again, no dot.
            [done('ai_' + FIRST)]: DATA.rev['ai_' + FIRST] + '+t',
            [done('denuvo')]: OLD,
        });
        await openPopup(page, context);
        await openDrawer(page);
        await expect(row(page, 'ai_' + FIRST).locator('.list-add')).toBeEnabled();
        await expect(dot(page, 'ai_' + FIRST)).toHaveCount(0);
        await showRow(page, 'denuvo');
        await expect(dot(page, 'denuvo')).toBeVisible();

        // A rollback of one of its games takes the done mark off (DoneMarks.unmarkPresets).
        await page.evaluate((k) => new Promise(r => chrome.storage.local.remove(k, r)), done('denuvo'));
        await expect(dot(page, 'denuvo')).toHaveCount(0);
        await expect(row(page, 'denuvo').locator('.list-add')).toBeEnabled();
    });

    test('reduced motion: the dots only fade', async ({ page, context }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await setExtensionStorage(context, { [done('denuvo')]: OLD });
        await openPopup(page, context);
        await expect(btnDot(page)).toBeVisible();
        expect(await btnDot(page).evaluate(el => getComputedStyle(el).transitionProperty)).not.toContain('transform');
        await openDrawer(page);
        await showRow(page, 'denuvo');
        expect(await dot(page, 'denuvo').locator('.list-dot-in').evaluate(el => getComputedStyle(el).animationName)).toBe('ilap-dot-fade');
        await row(page, 'denuvo').locator('.list-add').click();
        await expect(dot(page, 'denuvo')).toHaveCount(0);
    });
});

// The ⟳ on a list's row (ilap_preset_auto_<key>, src/preset-run.js feedAuto).
test.describe('Popup — a built-in list\'s auto-update', () => {
    test.skip(!DATA.vr || !DATA.denuvo.length, 'needs the VR and Denuvo lists in data/presets.json');

    const AUTO = (key) => 'ilap_preset_auto_' + key;
    const auto = (page, key) => row(page, key).locator('.list-auto');
    const tip = (page, key) => row(page, key).locator('.list-auto-tip');

    test('on a list never run, ⟳ queues it as + does and stays on, a second press turns it off', async ({ page, context }) => {
        await openPopup(page, context);
        await openDrawer(page);
        await showRow(page, 'vr');
        await expect(auto(page, 'vr')).toHaveAttribute('aria-pressed', 'false');
        await expect(auto(page, 'vr')).toHaveAccessibleName(/^Auto-update: /);
        await auto(page, 'vr').click();
        await expect.poll(async () => (await readQueue(context)).map(j => j.presetKey)).toEqual(['vr']);
        expect((await getExtensionStorage(context, AUTO('vr')))[AUTO('vr')]).toBe(true);
        await expect(auto(page, 'vr')).toHaveAttribute('aria-pressed', 'true');
        await expect(auto(page, 'vr')).toHaveAccessibleDescription('Auto-update is on. Click to turn it off.');
        // On, it stays in sight with the pointer away.
        await page.mouse.move(0, 0);
        await expect.poll(() => auto(page, 'vr').evaluate(el => getComputedStyle(el).opacity)).toBe('1');

        await auto(page, 'vr').click();
        await expect.poll(async () => (await getExtensionStorage(context, AUTO('vr')))[AUTO('vr')]).toBeUndefined();
        await expect(auto(page, 'vr')).toHaveAttribute('aria-pressed', 'false');
        // The queued run stays.
        expect((await readQueue(context)).map(j => j.presetKey)).toEqual(['vr']);
    });

    test('the keyboard reaches ⟳, its focus shows the tip, Enter turns it on for a list already run', async ({ page, context }) => {
        await setExtensionStorage(context, { ilap_preset_done_denuvo: DATA.rev.denuvo });
        await openPopup(page, context);
        await openDrawer(page);
        await showRow(page, 'denuvo');
        await row(page, 'denuvo').focus();
        await page.keyboard.press('Tab');
        await expect(auto(page, 'denuvo')).toBeFocused();
        await expect(tip(page, 'denuvo')).toBeVisible();
        await expect.poll(() => tip(page, 'denuvo').evaluate(el => getComputedStyle(el).opacity)).toBe('1');
        await page.keyboard.press('Enter');
        await expect.poll(async () => (await getExtensionStorage(context, AUTO('denuvo')))[AUTO('denuvo')]).toBe(true);
        await expect(auto(page, 'denuvo')).toBeFocused();
        await expect(auto(page, 'denuvo')).toHaveAttribute('aria-pressed', 'true');
        // Run at this version, it waits for an update that changes it.
        expect(await readQueue(context)).toEqual([]);
    });

    test('a list run at an older version with ⟳ on waits for an idle queue, lighting only its own row', async ({ page, context }) => {
        await setExtensionStorage(context, {
            ilap_preset_done_denuvo: 'older00', [AUTO('denuvo')]: true, ilap_curator_queue: [queuedJob('vr')],
        });
        await openPopup(page, context);
        await openDrawer(page);
        await expect(head(page, 'drm').locator('.list-dot')).toHaveCount(0);
        await expect(page.locator('#lists-btn')).not.toHaveClass(/has-dot/);
        await showRow(page, 'denuvo');
        await expect(row(page, 'denuvo').locator('.list-dot')).toBeVisible();
        expect((await readQueue(context)).map(j => j.presetKey)).toEqual(['vr']);
        // The queue empties: the popup queues the list.
        await setExtensionStorage(context, { ilap_curator_queue: [] });
        await page.reload();
        await expect.poll(async () => (await readQueue(context)).map(j => j.presetKey)).toEqual(['denuvo']);
    });
});
