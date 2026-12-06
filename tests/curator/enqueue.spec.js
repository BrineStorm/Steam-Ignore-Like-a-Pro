const { test, expect } = require('../_fixtures.js');
const {
    setExtensionStorage,
    getExtensionStorage,
    clearExtensionStorage,
} = require('../_extension.js');
const { interceptIgnoreApi, menuUnderButton } = require('./_helpers.js');

// Phase-2 curator "Add to ignore queue" button (src/curator/main.js), driven on
// a LIVE curator page. Curator pages are public; picking a filter stages a job
// into chrome.storage.local and kicks off enumeration (read-only ajax). The
// drainer then runs — so we intercept the ignore endpoint (interceptIgnoreApi):
// no real game is ever ignored. Covers injection + logo, the drop-out filter
// menu, staging a job, the already-added state (the barber outline, the
// underlined and locked rows, the marks of the job that runs), the other review
// type added as a job of its own, and the 3-job cap restriction.

// Known public anti-AI curators. Steam redirects the
// bare /curator/<id>/ to the full slug URL; curatorId() matches either form.
const CURATOR_ID = '45186708';          // "No AI"
const CURATOR_PATH = `/curator/${CURATOR_ID}/`;
const BTN = '#ilap-curator-enqueue';

// A seeded job stands in for one the user already staged, purely to put the
// button in its Added state — but it has to have REAL work to survive: the
// drainer collects a zero-appid pending job as an unfinished completion the
// moment it runs (CuratorQueueDrainer._collectDrained), which would yank the
// button back to the add-variant mid-test. So the list is:
//  - synthetic (9_000_001+, no such app), so the drain-time userdata dedupe
//    reads the real account's ignores and can never skip these — a skipped
//    appid advances the cursor with no POST, i.e. with no pacing at all;
//  - long enough that the gate's 0.65 s pace (src/gate.js MIN_GAP) cannot walk
//    it to the end inside the 75 s per-test limit, whatever a spec does.
// Every POST is route-faked by interceptIgnoreApi, so none of it reaches Steam.
const FAKE_APPIDS = Array.from({ length: 150 }, (_, i) => String(9000001 + i));

function makeJob(curatorId, filter = 'not_recommended') {
    return {
        id: 'job_' + curatorId + '_' + filter + '_' + Date.now(),
        curatorId: String(curatorId),
        curatorName: 'Curator ' + curatorId,
        curatorUrl: 'https://store.steampowered.com/curator/' + curatorId + '/',
        filter,
        appids: FAKE_APPIDS.slice(),
        cursor: 0,
        total: FAKE_APPIDS.length,
        status: 'pending',
        addedAt: Date.now(),
    };
}

async function readQueue(context) {
    const res = await getExtensionStorage(context, 'ilap_curator_queue');
    return Array.isArray(res.ilap_curator_queue) ? res.ilap_curator_queue : [];
}

// Steam intermittently answers this public page with a transient 5xx under
// bursty test traffic (verified: reproduced during back-to-back
// full-spec runs, then 200s anonymously via curl minutes later — a server-side
// throttle, NOT an account signal; all test ignores are route-intercepted and
// never reach Steam). Retry with a backoff so a one-off 500 doesn't fail a spec.
async function gotoCurator(page) {
    for (let attempt = 0; ; attempt++) {
        const resp = await page.goto(CURATOR_PATH);
        if (!resp || resp.status() < 500 || attempt >= 2) return;
        await page.waitForTimeout(3000 * (attempt + 1));
    }
}

async function openCurator(page) {
    await gotoCurator(page);
    // The button injects on load or once the curator chrome renders (MutationObserver
    // up to 10s in src/curator/main.js) — give it room.
    await page.locator(BTN).waitFor({ timeout: 20000 });
}

test.beforeEach(async ({ context, page }) => {
    await clearExtensionStorage(context);
    // The staged job auto-enumerates and the drainer starts — keep every ignore
    // faked so no real game is ignored.
    await interceptIgnoreApi(context);
});

test.afterEach(async ({ context }) => {
    await clearExtensionStorage(context);
});

test.describe('Curator — enqueue button', () => {

    test('Injects the enqueue button (with ILAP logo) before the Options gear', async ({ page }) => {
        await openCurator(page);

        const btn = page.locator(BTN);
        await expect(btn).toBeVisible();
        await expect(btn.locator('.ilap-cur-logo')).toBeVisible();

        // The control wrapper must come before the first <a> (the Options gear) in
        // the curator report nav.
        const order = await page.evaluate(() => {
            const report = document.querySelector('.nav_right_side > .curator_report');
            const ctl = report.querySelector('.ilap-curator-ctl');
            const gear = report.querySelector('a');
            if (!ctl || !gear) return 'missing';
            return (ctl.compareDocumentPosition(gear) & Node.DOCUMENT_POSITION_FOLLOWING) ? 'ctl-first' : 'gear-first';
        });
        expect(order).toBe('ctl-first');
    });

    test('Clicking the button drops its own filter menu with all three options', async ({ page }) => {
        await openCurator(page);

        await page.locator(BTN).click();

        const menu = page.locator('.ilap-curator-menu.open');
        await expect(menu).toBeVisible();
        await expect(menu.locator('.ilap-curator-opt')).toHaveCount(3);
        await expect(menu.locator('[data-value="not_recommended"]')).toBeVisible();
        await expect(menu.locator('[data-value="informational"]')).toBeVisible();
        await expect(menu.locator('[data-value="all_but_recommended"]')).toBeVisible();
    });

    test('The menu works from the keyboard: Enter opens it onto its first row, arrows walk, Escape gives the focus back, Enter picks', async ({ page, context }) => {
        await openCurator(page);
        const btn = page.locator(BTN);
        await expect(btn).toHaveAttribute('aria-haspopup', 'menu');
        await btn.focus();
        await page.keyboard.press('Enter');
        const menu = page.locator('.ilap-curator-menu.open');
        await expect(menu).toHaveAttribute('role', 'menu');
        await expect(btn).toHaveAttribute('aria-expanded', 'true');
        const rows = menu.locator('.ilap-curator-opt');
        await expect(rows.first()).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await expect(rows.nth(1)).toBeFocused();
        await page.keyboard.press('ArrowUp');
        await page.keyboard.press('ArrowUp');
        await expect(rows.last()).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(page.locator('.ilap-curator-menu.open')).toHaveCount(0);
        await expect(btn).toBeFocused();
        await expect(btn).toHaveAttribute('aria-expanded', 'false');

        // ArrowDown opens it too, and Enter on a row stages its filter.
        await page.keyboard.press('ArrowDown');
        await expect(rows.first()).toBeFocused();
        await page.keyboard.press('End');
        const value = await page.evaluate(() => document.activeElement.getAttribute('data-value'));
        await page.keyboard.press('Enter');
        await expect.poll(async () => (await readQueue(context)).map(j => j.filter)).toEqual([value]);
        await expect(btn).toBeFocused();
    });

    test('Picking a filter stages a job into ilap_curator_queue and shows a toast', async ({ page, context }) => {
        await openCurator(page);

        await page.locator(BTN).click();
        // all_but_recommended, NOT not_recommended: a job that resolves to ZERO
        // appids is legitimately removed as already-finished by the drainer,
        // which empties the queue mid-poll. This curator flipped its marking
        // style to informational-only (0 not_recommended rows at the time of writing),
        // and the broad filter stays valid whichever negative style it uses.
        await page.locator('.ilap-curator-menu.open [data-value="all_but_recommended"]').click();
        // The logo turns into a check for a moment (1.6 s from the pick, which
        // the curator's read below can outlast), then the barber outline stays.
        await expect(page.locator(BTN)).toHaveClass(/ilap-done/);

        await expect.poll(async () => await readQueue(context)).toHaveLength(1);
        const [job] = await readQueue(context);
        expect(job.curatorId).toBe(CURATOR_ID);
        expect(job.filter).toBe('all_but_recommended');
        // Staged as 'enumerating', then resolved → leaves the transient state.
        await expect.poll(async () => (await readQueue(context))[0].status)
            .not.toBe('enumerating');

        await expect(page.locator('.ilap-toast')).toContainText(/added to queue/i);
        await expect(page.locator(BTN)).not.toHaveClass(/ilap-done/, { timeout: 5000 });
        await expect(page.locator(BTN)).toHaveClass(/ilap-queued/);
        // The menu that faded out with the pick was not redrawn. Opened again, it
        // is drawn from the queue as it is.
        await page.locator(BTN).click();
        await expect(page.locator('.ilap-curator-menu.open [data-value="all_but_recommended"]')).toHaveClass(/active/);
    });

    // The button's marks: its name, and the barber outline of a queued job.
    const marksOf = (page) => page.evaluate((btn) => {
        const b = document.querySelector(btn);
        const ring = b.querySelector('.ilap-cur-barber');
        const barber = getComputedStyle(ring);
        const stripes = getComputedStyle(ring, '::before');
        return {
            queued: b.classList.contains('ilap-queued'), running: b.classList.contains('ilap-running'),
            stripes: stripes.backgroundImage.includes('gradient') && barber.opacity === '1',
            title: b.getAttribute('title'), label: b.getAttribute('aria-label'),
        };
    }, BTN);
    // Each row's state in the open menu: 'queued' (underlined), 'locked', or '',
    // and '+line' for the barber underline under it.
    const rowStates = (page) => page.evaluate(() => {
        const out = {};
        for (const r of document.querySelectorAll('.ilap-curator-menu .ilap-curator-opt')) {
            const state = r.classList.contains('active') ? 'queued' : r.classList.contains('locked') ? 'locked' : '';
            out[r.dataset.value] = state + (getComputedStyle(r, '::after').backgroundImage.includes('gradient') ? '+line' : '');
        }
        return out;
    });

    test('An already-queued curator is named "Added", wears the barber outline, and underlines its row', async ({ page, context }) => {
        await setExtensionStorage(context, { ilap_curator_queue: [makeJob(CURATOR_ID, 'informational')] });
        await openCurator(page);

        await expect(page.locator(BTN)).toHaveAttribute('aria-label', /added to ignore queue/i);
        await expect.poll(() => marksOf(page)).toMatchObject({ queued: true, stripes: true });
        expect((await marksOf(page)).title, 'its name shows in our tooltip').toBeNull();

        // The queued filter is underlined and has its cross. The other type and
        // "All except Recommended" can still be picked.
        await page.locator(BTN).click();
        expect(await rowStates(page)).toEqual({
            not_recommended: '', informational: 'queued+line', all_but_recommended: ''
        });
        await expect(page.locator('.ilap-curator-menu.open [data-act="remove"]')).toHaveCount(1);
        // Pause lives in the queue applet only.
        await expect(page.locator('.ilap-curator-menu.open [data-act="pause"]')).toHaveCount(0);
    });

    test('The cross on a queued row removes that job and frees what it locked; the menu stays open', async ({ page, context }) => {
        const nr = makeJob(CURATOR_ID, 'not_recommended');
        const inf = makeJob(CURATOR_ID, 'informational');
        await setExtensionStorage(context, { ilap_curator_queue: [nr, inf] });
        await openCurator(page);

        await page.locator(BTN).click();
        await page.locator('.ilap-curator-menu.open [data-value="not_recommended"] [data-act="remove"]').click();

        await expect.poll(async () => (await readQueue(context)).map(j => j.id)).toEqual([inf.id]);
        await expect(page.locator('.ilap-curator-menu.open')).toBeVisible();
        await expect.poll(() => rowStates(page)).toEqual({
            not_recommended: '', informational: 'queued+line', all_but_recommended: ''
        });
        expect((await marksOf(page)).queued).toBe(true);
    });

    test('"All except Recommended" with one type queued adds the other type as a job of its own', async ({ page, context }) => {
        const first = makeJob(CURATOR_ID, 'not_recommended');
        await setExtensionStorage(context, { ilap_curator_queue: [first] });
        await openCurator(page);

        await page.locator(BTN).click();
        await page.locator('.ilap-curator-menu.open [data-value="all_but_recommended"]').click();

        // The first job is left as it was; the Informational half waits behind it.
        await expect.poll(async () => (await readQueue(context)).length).toBe(2);
        const queue = await readQueue(context);
        expect(queue[0]).toMatchObject({ id: first.id, filter: 'not_recommended' });
        expect(queue[1]).toMatchObject({ curatorId: CURATOR_ID, filter: 'informational' });
        await expect(page.locator('.ilap-toast')).toContainText(/added to queue/i);

        // Both types queued: everything is in the queue.
        await expect.poll(async () => (await marksOf(page)).queued).toBe(true);
        await page.locator(BTN).click();
        expect(await rowStates(page)).toEqual({
            not_recommended: 'queued+line', informational: 'queued+line', all_but_recommended: 'locked'
        });
    });

    test('A job of both locks the two others: a click on one changes nothing and keeps the menu open', async ({ page, context }) => {
        await setExtensionStorage(context, { ilap_curator_queue: [makeJob(CURATOR_ID, 'all_but_recommended')] });
        await openCurator(page);
        await expect.poll(async () => (await marksOf(page)).queued).toBe(true);

        await page.locator(BTN).click();
        expect(await rowStates(page)).toEqual({
            not_recommended: 'locked', informational: 'locked', all_but_recommended: 'queued+line'
        });
        // force: the locked row is aria-disabled, which Playwright will not click; a mouse still can.
        await page.locator('.ilap-curator-menu.open [data-value="informational"]').click({ force: true });
        await expect(page.locator('.ilap-curator-menu.open')).toBeVisible();
        expect(await readQueue(context)).toHaveLength(1);
    });

    test('A job removed or finished elsewhere: the outline and the locks follow the queue', async ({ page, context }) => {
        const nr = makeJob(CURATOR_ID, 'not_recommended');
        const inf = makeJob(CURATOR_ID, 'informational');
        await setExtensionStorage(context, { ilap_curator_queue: [nr, inf] });
        await openCurator(page);
        await expect.poll(async () => (await marksOf(page)).queued).toBe(true);

        // The menu stays open through it: another window's write redraws it in place.
        await page.locator(BTN).click();

        // Not Recommended leaves the queue: "All except Recommended" is free again.
        await setExtensionStorage(context, { ilap_curator_queue: [inf] });
        await expect.poll(() => rowStates(page)).toEqual({
            not_recommended: '', informational: 'queued+line', all_but_recommended: ''
        });

        // And the last one: the button is back to Add, with its plain outline.
        await setExtensionStorage(context, { ilap_curator_queue: [] });
        await expect(page.locator(BTN)).toHaveAttribute('aria-label', /add to ignore queue/i);
        await expect.poll(() => marksOf(page)).toMatchObject({ queued: false, running: false, stripes: false });
        await expect(page.locator('.ilap-curator-menu.open .ilap-curator-opt.active')).toHaveCount(0);
    });

    test('The job that runs now moves the outline and its row\'s underline; a paused one stops them', async ({ page, context }) => {
        const job = makeJob(CURATOR_ID, 'informational');
        // Another owner's live lease on this curator: the job "runs", and the
        // drainer of this test cannot take it over.
        const lock = { owner: 'other-window', jobId: job.id, expiresAt: Date.now() + 120000 };
        await setExtensionStorage(context, { ilap_curator_queue: [job], ['ilap_curator_lock_' + CURATOR_ID]: lock });
        await openCurator(page);
        await expect.poll(() => marksOf(page)).toMatchObject({ queued: true, running: true });
        await page.locator(BTN).click();
        const row = page.locator('.ilap-curator-menu.open [data-value="informational"]');
        await expect(row).toHaveClass(/running/);
        expect(await row.evaluate(r => getComputedStyle(r, '::after').animationName)).toBe('ilap-cur-barber');

        await setExtensionStorage(context, { ilap_curator_queue: [Object.assign({}, job, { status: 'paused' })] });
        await expect.poll(() => marksOf(page)).toMatchObject({ queued: true, running: false });
        await expect(row).not.toHaveClass(/running/);
    });

    test('The icon keeps its size from Add to Added, and its menu opens to the left under it', async ({ page, context }) => {
        await openCurator(page);
        await page.evaluate(() => document.fonts.ready);
        const size = async () => {
            const b = await page.locator(BTN).boundingBox();
            return [Math.round(b.width), Math.round(b.height)];
        };
        expect(await size()).toEqual([20, 20]);
        await page.locator(BTN).click();
        await page.locator('.ilap-curator-menu.open').waitFor();
        expect(await menuUnderButton(page)).toEqual({ below: true, right: true, twoLines: true });
        await page.mouse.click(5, 300);
        await expect(page.locator('.ilap-curator-menu.open')).toHaveCount(0);

        await setExtensionStorage(context, { ilap_curator_queue: [makeJob(CURATOR_ID, 'all_but_recommended')] });
        await expect(page.locator(BTN)).toHaveAttribute('aria-label', /added to ignore queue/i);
        expect(await size()).toEqual([20, 20]);

        // With a queued row, its cross in it, the menu still sits the same way.
        await page.locator(BTN).click();
        await page.locator('.ilap-curator-menu.open').waitFor();
        expect(await menuUnderButton(page)).toEqual({ below: true, right: true, twoLines: true });
    });

    test('Cross-window sync: an OPEN droplist redraws live when the queue changes elsewhere', async ({ page, context }) => {
        await openCurator(page);

        // Open the menu with nothing queued: three free filters.
        await page.locator(BTN).click();
        const menu = page.locator('.ilap-curator-menu.open');
        await expect(menu.locator('.ilap-curator-opt')).toHaveCount(3);
        await expect(menu.locator('.ilap-curator-opt.active')).toHaveCount(0);

        // Another window stages a job of both for this curator: the OPEN menu
        // re-renders in place, its row queued and the two others locked.
        await setExtensionStorage(context, { ilap_curator_queue: [makeJob(CURATOR_ID, 'all_but_recommended')] });
        await expect(menu.locator('.ilap-curator-opt.active')).toHaveAttribute('data-value', 'all_but_recommended');
        await expect(menu.locator('.ilap-curator-opt.locked')).toHaveCount(2);

        // And the job removed elsewhere: the same open menu frees every row.
        await setExtensionStorage(context, { ilap_curator_queue: [] });
        await expect(menu.locator('.ilap-curator-opt.active, .ilap-curator-opt.locked')).toHaveCount(0);
    });

    test('3-job cap: a 4th curator is refused with a "queue full" toast', async ({ page, context }) => {
        // Fill the queue with three OTHER curators.
        await setExtensionStorage(context, {
            ilap_curator_queue: [makeJob('111'), makeJob('222'), makeJob('333')],
        });
        await openCurator(page);

        await page.locator(BTN).click();
        await page.locator('.ilap-curator-menu.open [data-value="not_recommended"]').click();

        // Nothing was added: still three jobs, none for this curator.
        await expect(page.locator('.ilap-toast')).toContainText(/queue is full/i);
        const queue = await readQueue(context);
        expect(queue).toHaveLength(3);
        expect(queue.some(j => j.curatorId === CURATOR_ID)).toBe(false);
    });

    test('Popup surface mode: the button works the same — staging is not surface-gated anymore', async ({ page, context }) => {
        await setExtensionStorage(context, { ilap_surface_mode: 'popup' });
        await openCurator(page);

        // Since the SW drain landed, the queue is stageable and manageable from
        // either surface — popup mode no longer greys the button out.
        const btn = page.locator(BTN);
        await expect(btn).toBeVisible();
        await expect(btn).toBeEnabled();

        await btn.click();
        await expect(page.locator('.ilap-curator-menu.open')).toBeVisible();
        // Same broad-filter choice as the staging test above (a zero-appid
        // resolve would legitimately drop the job as already-finished).
        await page.locator('.ilap-curator-menu.open [data-value="all_but_recommended"]').click();

        await expect.poll(async () => await readQueue(context)).toHaveLength(1);
        const [job] = await readQueue(context);
        expect(job.curatorId).toBe(CURATOR_ID);

        // A live flip back to widget mode changes nothing about the button.
        await setExtensionStorage(context, { ilap_surface_mode: 'widget' });
        await page.waitForTimeout(300);
        await expect(btn).toBeEnabled();
    });

    test('Hovering the button shows its name in our tooltip under it, gone as the menu opens', async ({ page }) => {
        await openCurator(page);
        const btn = page.locator(BTN), tip = page.locator('.ilap-cur-tip');
        await btn.hover();
        await expect(tip).toHaveClass(/shown/);
        await expect(tip).toHaveText('Add to ignore queue');
        const b = await btn.boundingBox(), r = await tip.boundingBox();
        expect(r.y).toBeGreaterThan(b.y + b.height);
        await btn.click();
        await expect(tip).not.toHaveClass(/shown/);
    });

    test('Live language switch renames the injected button in place', async ({ page, context }) => {
        // The i18n onLangChange subscriber (audit altitude finding):
        // a live ilap_lang change must redraw the content-script UI's names,
        // not just the popup's.
        await openCurator(page);
        const btn = page.locator(BTN);
        await expect(btn).toHaveAttribute('aria-label', 'Add to ignore queue');

        await setExtensionStorage(context, { ilap_lang: 'ru' });
        await expect(btn).toHaveAttribute('aria-label', 'Добавить в очередь скрытия');

        // And back — the subscriber keeps firing, not a one-shot.
        await setExtensionStorage(context, { ilap_lang: 'en' });
        await expect(btn).toHaveAttribute('aria-label', 'Add to ignore queue');
    });

    test('Master OFF: the button is not injected; flipping it live removes and restores it', async ({ page, context }) => {
        // A disabled extension leaves no control of its own on a Steam page. What
        // is already STAGED is a different question and stays put — the toggle
        // stops new work, it does not throw the queue away.
        await setExtensionStorage(context, { ilap_master_enabled: false, ilap_curator_queue: [makeJob(CURATOR_ID)] });
        await gotoCurator(page);
        await page.locator('#global_action_menu').waitFor({ timeout: 20000 });
        await page.waitForTimeout(2500);
        await expect(page.locator(BTN)).toHaveCount(0);
        // The seeded job is untouched by the flip.
        await expect.poll(async () => (await readQueue(context)).length).toBe(1);

        // Live re-enable puts the control back without a reload…
        await setExtensionStorage(context, { ilap_master_enabled: true });
        await expect(page.locator(BTN)).toBeVisible({ timeout: 20000 });
        // …in its Added state, i.e. the storage sync of the fresh injection works.
        await expect(page.locator(BTN)).toHaveAttribute('aria-label', 'Added to ignore queue');

        // …and turning it off again takes the button AND its <body>-level menu.
        await expect(page.locator('#ilap-curator-style')).toHaveCount(1);
        await setExtensionStorage(context, { ilap_master_enabled: false });
        await expect(page.locator(BTN)).toHaveCount(0, { timeout: 5000 });
        await expect(page.locator('.ilap-curator-menu')).toHaveCount(0);
        // Nothing of the button outlives the switch, its stylesheet included.
        await expect(page.locator('#ilap-curator-style')).toHaveCount(0);
        await expect.poll(async () => (await readQueue(context)).length).toBe(1);
    });

    test('Logged out: the button is not injected at all', async ({ page, context }) => {
        await context.clearCookies();
        await gotoCurator(page); // same transient-5xx retry as openCurator

        // Curator pages are public, so the page itself renders; boot() must bail
        // on the login gate before ever reaching tryInject. Injection is
        // synchronous once the curator chrome exists, so a short settle after
        // the header is enough to prove the button never appears.
        await page.locator('#global_action_menu').waitFor({ timeout: 20000 });
        await page.waitForTimeout(2500);
        await expect(page.locator(BTN)).toHaveCount(0);
    });
});
