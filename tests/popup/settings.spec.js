const { test, expect } = require('../_fixtures.js');
const {
    getExtensionId,
    setExtensionStorage,
    getExtensionStorage,
    clearExtensionStorage,
    popupUrl,
} = require('../_extension.js');

// The gear slides the settings screen in (ui/popup_tabs.js SettingsView),
// every section open. Settings render as it comes in.
async function openSettings(page, context) {
    const extId = await getExtensionId(context);
    await page.goto(popupUrl(extId));
    await page.locator('#settings-btn').click();
    await expect(page.locator('#popup-root')).toHaveClass(/\bset-in\b/);
}

// Every frame for `ms` from now, and on until the slide has settled (a busy
// machine starts the click late): the panel's height and clip, where the
// screen and the panel's own content stand, and the screen's opacity.
const sampleSlide = (page, ms = 700) => page.evaluate((ms) => new Promise((resolve) => {
    const panel = document.getElementById('popup-root');
    const layer = document.getElementById('settings-layer');
    const main = document.getElementById('ui-wrapper');
    const out = [];
    const state = () => `${panel.classList.contains('set-in')} ${layer.hidden}`;
    const from = state();
    const t0 = performance.now();
    const tick = () => {
        const p = panel.getBoundingClientRect();
        out.push({
            h: p.height, clip: getComputedStyle(panel).overflow, left: p.left, w: p.width,
            layer: layer.hidden ? null : layer.getBoundingClientRect().left - p.left,
            main: getComputedStyle(main).display === 'none' ? null : main.getBoundingClientRect().left - p.left,
            fade: layer.hidden ? null : parseFloat(getComputedStyle(layer).opacity),
        });
        const took = performance.now() - t0;
        const settled = panel.classList.contains('set-in') || layer.hidden;
        const done = settled && state() !== from;
        if (took < ms || (!done && took < 10000)) requestAnimationFrame(tick); else resolve(out);
    };
    requestAnimationFrame(tick);
}), ms);

test.beforeEach(async ({ context }) => {
    await clearExtensionStorage(context);
    // popup.html renders the full UI only in popup surface mode (widget mode
    // shows the signpost stub — covered by surface-stub.spec.js).
    await setExtensionStorage(context, { ilap_surface_mode: 'popup' });
});

test.afterEach(async ({ context }) => {
    await clearExtensionStorage(context);
});

test.describe('Popup — settings tab', () => {

    test('Queue master toggle: defaults ON, click writes ilap_q_master=false', async ({ page, context }) => {
        await openSettings(page, context);

        const qMaster = page.locator('#q-master');
        await expect(qMaster).toBeChecked();

        // The checkbox is visually collapsed; click the visible .slider surface.
        await page.locator('#q-master + .slider').click();
        await page.waitForTimeout(300);

        const stored = await getExtensionStorage(context, 'ilap_q_master');
        expect(stored.ilap_q_master).toBe(false);
        await expect(page.locator('#q-sub-settings')).toHaveClass(/dimmed/);
    });

    test('Blur ignored covers: ON with nothing stored, and OFF is what gets written', async ({ page, context }) => {
        // The default flipped with the feature: an absent key now means ON, in the
        // panel and in the content script alike. Only an explicit false turns it
        // off, so the value written by the first click is the one that matters.
        await openSettings(page, context);

        const mask = page.locator('#mask-toggle');
        await expect(mask).toBeChecked();

        await page.locator('#mask-toggle + .slider').click();
        await page.waitForTimeout(300);

        const stored = await getExtensionStorage(context, 'ilap_mask_enabled');
        expect(stored.ilap_mask_enabled).toBe(false);
    });

    test('Show gesture trail: ON with nothing stored, OFF and back written on clicks', async ({ page, context }) => {
        await openSettings(page, context);
        const box = page.locator('#trail-toggle');
        await expect(box).toBeChecked();
        await page.locator('#trail-toggle + .slider').click();
        await expect.poll(async () => (await getExtensionStorage(context, 'ilap_gesture_trail')).ilap_gesture_trail).toBe(false);
        await page.locator('#trail-toggle + .slider').click();
        await expect.poll(async () => (await getExtensionStorage(context, 'ilap_gesture_trail')).ilap_gesture_trail).toBe(true);
    });

    test('DLCs follow their game: ON with nothing stored, OFF and back written on clicks', async ({ page, context }) => {
        await openSettings(page, context);
        const box = page.locator('#dlc-follow');
        await expect(box).toBeChecked();
        await page.locator('#dlc-follow + .slider').click();
        await expect.poll(async () => (await getExtensionStorage(context, 'ilap_dlc_follow')).ilap_dlc_follow).toBe(false);
        await page.locator('#dlc-follow + .slider').click();
        await expect.poll(async () => (await getExtensionStorage(context, 'ilap_dlc_follow')).ilap_dlc_follow).toBe(true);
    });

    test('Click-Next-after-ignore toggle persists ilap_q_next', async ({ page, context }) => {
        await openSettings(page, context);

        const qNext = page.locator('#q-next');
        await expect(qNext).not.toBeChecked();

        await page.locator('#q-next + .slider').click();
        await page.waitForTimeout(300);

        const stored = await getExtensionStorage(context, 'ilap_q_next');
        expect(stored.ilap_q_next).toBe(true);
    });

    test('Ignore mode toggle bad ↔ all persists ilap_q_mode', async ({ page, context }) => {
        await openSettings(page, context);

        const qMode = page.locator('#q-mode-toggle');
        await expect(qMode).not.toBeChecked(); // default: bad

        // The checkbox is collapsed; the visible toggle is the .wide-track.
        const modeTrack = page.locator('#q-mode-toggle ~ .wide-track');
        await modeTrack.click();
        await page.waitForTimeout(300);
        let stored = await getExtensionStorage(context, 'ilap_q_mode');
        expect(stored.ilap_q_mode).toBe('all');

        await modeTrack.click();
        await page.waitForTimeout(300);
        stored = await getExtensionStorage(context, 'ilap_q_mode');
        expect(stored.ilap_q_mode).toBe('bad');
    });

    test('Default shortcut select: changing value writes ilap_shortcut_key and updates the dynamic hint', async ({ page, context }) => {
        await openSettings(page, context);

        const select = page.locator('#default-key');
        await expect(select).toHaveValue('swipeRight');

        await select.selectOption('ctrlKey');
        await page.waitForTimeout(400);

        const stored = await getExtensionStorage(context, 'ilap_shortcut_key');
        expect(stored.ilap_shortcut_key).toBe('ctrlKey');
        await expect(page.locator('#dynamic-hint')).toContainText(/ctrl/i);
    });

    test('Already-Played shortcut: setting to "off" hides the second hint line', async ({ page, context }) => {
        // Start with a non-off value so the second hint line is present.
        await setExtensionStorage(context, { ilap_platform_key: 'shiftKey' });
        await openSettings(page, context);

        await expect(page.locator('#dynamic-hint')).toContainText(/already played/i);

        await page.locator('#platform-key').selectOption('off');
        await page.waitForTimeout(400);

        const stored = await getExtensionStorage(context, 'ilap_platform_key');
        expect(stored.ilap_platform_key).toBe('off');
        await expect(page.locator('#dynamic-hint')).not.toContainText(/already played/i);
    });

    test('External ilap_q_master=false reflects live on the open settings panel (EQ "Disable" sync)', async ({ page, context }) => {
        await openSettings(page, context);

        const qMaster = page.locator('#q-master');
        await expect(qMaster).toBeChecked();
        await expect(page.locator('#q-sub-settings')).not.toHaveClass(/dimmed/);

        // The Explore-Queue "Disable" button writes this flag from the content-script
        // context; the open panel must reflect it without a reopen.
        await setExtensionStorage(context, { ilap_q_master: false });

        await expect(qMaster).not.toBeChecked();
        await expect(page.locator('#q-sub-settings')).toHaveClass(/dimmed/);
    });

    test('External ilap_q_mode change reflects live on the segmented mode toggle', async ({ page, context }) => {
        await openSettings(page, context);

        const qMode = page.locator('#q-mode-toggle');
        await expect(qMode).not.toBeChecked(); // default: bad

        await setExtensionStorage(context, { ilap_q_mode: 'all' });

        await expect(qMode).toBeChecked();
    });

    test('Surface toggle reflects popup mode and switches back to the widget (stub reloads in)', async ({ page, context }) => {
        await openSettings(page, context);

        const surface = page.locator('#surface-toggle');
        await expect(surface).toBeChecked(); // beforeEach seeds popup mode

        // Segmented control: the visible click surface is the .wide-track.
        await page.locator('#surface-toggle ~ .wide-track').click();

        await expect.poll(async () =>
            (await getExtensionStorage(context, 'ilap_surface_mode')).ilap_surface_mode
        ).toBe('widget');
        // The popup window reloads itself into the widget-mode signpost stub.
        await page.locator('#ilap-popup-stub').waitFor({ timeout: 5000 });
    });

    test('Master OFF: the surface picker stays reachable and switches back to the widget', async ({ page, context }) => {
        // The one settings row that survives a disabled extension. Everything else
        // in the panel is inert, but the surface must always be switchable — a
        // user who turned the extension off in toolbar mode still has to be able
        // to move the UI back onto the page (and vice versa).
        await setExtensionStorage(context, { ilap_master_enabled: false });
        // The tab line stays live, so the gear still opens the screen.
        const extId = await getExtensionId(context);
        await page.goto(popupUrl(extId));
        await page.locator('#settings-btn').click();
        // The real input is visually hidden — the .wide-track is the control.
        await page.locator('#surface-toggle ~ .wide-track').waitFor({ timeout: 5000 });

        await expect(page.locator('#ui-wrapper')).toHaveClass(/disabled/);
        await page.locator('#surface-toggle ~ .wide-track').click();

        await expect.poll(async () =>
            (await getExtensionStorage(context, 'ilap_surface_mode')).ilap_surface_mode
        ).toBe('widget');
    });

    test('Master OFF: greyed controls are inert, keyboard included, and come back live', async ({ page, context }) => {
        // The greying is CSS; pointer-events alone left every control reachable by
        // Tab + Space. `inert` is what actually takes them away.
        await setExtensionStorage(context, { ilap_master_enabled: false });
        const extId = await getExtensionId(context);
        await page.goto(popupUrl(extId));
        await page.locator('#settings-btn').click();
        await page.locator('#dq-section').waitFor({ timeout: 5000 });

        await expect(page.locator('#total-row')).toHaveJSProperty('inert', true);
        await expect(page.locator('#dq-section')).toHaveJSProperty('inert', true);
        await expect(page.locator('#mi-section')).toHaveJSProperty('inert', true);
        // The survivors: the surface row, the screen's head and its language page.
        await expect(page.locator('#surface-row')).toHaveJSProperty('inert', false);
        await expect(page.locator('#tabline')).toHaveJSProperty('inert', false);
        await expect(page.locator('#tab-panel')).toHaveJSProperty('inert', false);
        await expect(page.locator('#settings-back')).toBeEnabled();
        await expect(page.locator('#lang-pane')).toHaveJSProperty('inert', false);

        // An inert control cannot take focus, so the keyboard cannot flip it.
        await page.locator('#q-master').evaluate(el => el.focus());
        await expect(page.locator('#q-master')).not.toBeFocused();

        // Re-enabled live: everything is reachable again without a reload.
        await setExtensionStorage(context, { ilap_master_enabled: true });
        await expect(page.locator('#dq-section')).toHaveJSProperty('inert', false);
        await expect(page.locator('#total-row')).toHaveJSProperty('inert', false);
        await page.locator('#q-master').evaluate(el => el.focus());
        await expect(page.locator('#q-master')).toBeFocused();
    });

    test('Master OFF: the language page still switches the language', async ({ page, context }) => {
        // The panel has to stay readable in the user's own language whatever the
        // toggle says, so the language page outlives a disabled extension.
        await setExtensionStorage(context, { ilap_master_enabled: false });
        await openSettings(page, context);

        await expect(page.locator('#ui-wrapper')).toHaveClass(/disabled/);
        await page.locator('#set-tab-lang').click();
        await expect(page.locator('#lang-pane')).toHaveJSProperty('inert', false);

        await page.locator('.lang-opt[data-lang="ru"]').click();

        await expect.poll(async () =>
            (await getExtensionStorage(context, 'ilap_lang')).ilap_lang
        ).toBe('ru');
        await expect(page.locator('#set-tab-lang')).toHaveText('Язык');
    });

    test('The surface switch opens the settings, its "Interface" caption on its left or above it where the words are long', async ({ page, context }) => {
        await openSettings(page, context);
        const caption = page.locator('#surface-row .seg-cap');
        await expect(caption).toHaveText('Interface');
        const halves = page.locator('#surface-row .wide-label');
        const measure = async () => {
            const cap = await caption.boundingBox();
            const sw = await page.locator('#surface-row .wide-switch').boundingBox();
            const [a, b] = await halves.evaluateAll(els => els.map(el => el.getBoundingClientRect().width));
            const clipped = await halves.evaluateAll(els => els.some(el => el.scrollWidth > el.clientWidth));
            return { cap, sw, a, b, clipped };
        };
        let m = await measure();
        expect(m.cap.x + m.cap.width).toBeLessThanOrEqual(m.sw.x);
        expect(Math.abs((m.cap.y + m.cap.height / 2) - (m.sw.y + m.sw.height / 2))).toBeLessThanOrEqual(1);
        expect(Math.abs(m.a - m.b)).toBeLessThanOrEqual(0.5);

        await setExtensionStorage(context, { ilap_lang: 'es' });
        await expect(caption).toHaveText('Interfaz');
        m = await measure();
        expect(m.cap.y + m.cap.height).toBeLessThanOrEqual(m.sw.y + 0.5);
        expect(Math.abs(m.a - m.b)).toBeLessThanOrEqual(0.5);
        expect(m.clipped).toBe(false);
    });

    test('Default and Already-Played selectors mutually exclude their chosen values', async ({ page, context }) => {
        await setExtensionStorage(context, {
            ilap_shortcut_key: 'ctrlKey',
            ilap_platform_key: 'shiftKey',
        });
        await openSettings(page, context);

        // The custom dropdown keeps the native <select> as the value store and
        // mirrors mutual exclusion onto its <option> disabled state.
        const ctrlOpt = page.locator('#platform-key option[value="ctrlKey"]');
        await expect(ctrlOpt).toBeDisabled();

        const shiftOpt = page.locator('#default-key option[value="shiftKey"]');
        await expect(shiftOpt).toBeDisabled();
    });

    test('Un-ignore select: defaults to the gesture and writes ilap_unignore_key', async ({ page, context }) => {
        await openSettings(page, context);

        const select = page.locator('#unignore-key');
        await expect(select).toHaveValue('zigzag');

        // A modifier-click is a valid un-ignore binding now, not just a gesture.
        await select.selectOption('ctrlKey');
        await page.waitForTimeout(400);
        expect((await getExtensionStorage(context, 'ilap_unignore_key')).ilap_unignore_key)
            .toBe('ctrlKey');

        await select.selectOption('off');
        await page.waitForTimeout(400);
        expect((await getExtensionStorage(context, 'ilap_unignore_key')).ilap_unignore_key)
            .toBe('off');
    });

    test('The three selects offer the SAME bindings, the circle included', async ({ page, context }) => {
        // Any action can take any binding — ignoring by circle while un-ignoring
        // by swipe is a supported setup, not a special case — so the three option
        // lists must not drift apart. 'off' is the only asymmetry (Default Ignore
        // can't be switched off, and the un-ignore's 'off' means the badge).
        await openSettings(page, context);

        // As SETS: each select leads with its own default (the un-ignore opens on
        // the circle, the ignore selects on their swipes), so the order differs
        // on purpose and only the offer has to match.
        const values = async (sel) => (await page.locator(`#${sel} option`).evaluateAll(
            (opts) => opts.map((o) => o.value))).filter((v) => v !== 'off').sort();

        const dflt = await values('default-key');
        expect(dflt).toContain('zigzag');
        expect(await values('platform-key')).toEqual(dflt);
        expect(await values('unignore-key')).toEqual(dflt);
    });

    test('The un-ignore row has no hover hint at all', async ({ page, context }) => {
        // It used to spell out the zigzag the circle label leaves out, as a
        // native title. The row is a label and a select now, with nothing that
        // pops up over them — the zigzag still fires the binding (the detector
        // reads the X axis alone), it is simply not advertised here.
        await openSettings(page, context);

        const label = page.locator('#unignore-key-label');
        await expect(label).not.toHaveAttribute('title', /./);
        await expect(label).not.toHaveAttribute('data-i18n-title', /./);
    });

    test("Un-ignore 'off' says what it leaves behind: off, except the badge click", async ({ page, context }) => {
        // The value stays 'off' (storage compat) but it never switches the
        // un-ignore off — a click on the badge is wired unconditionally — so the
        // option must say both halves, unlike the ignore selects' bare Off.
        await openSettings(page, context);

        await expect(page.locator('#unignore-key option[value="off"]')).toHaveText(/off.*badge/i);
        await expect(page.locator('#platform-key option[value="off"]')).toHaveText(/^off$/i);

        await page.locator('#unignore-key').selectOption('off');
        await page.waitForTimeout(400);
        await expect(page.locator('#unignore-key-display')).toHaveText(/off.*badge/i);
    });

    test('A stored value the select has no option for falls back to the default', async ({ page, context }) => {
        // Self-healing, through the same clamp the content script uses
        // (Settings.normalizeUnignore): a blank control is the one outcome worse
        // than a wrong one.
        await setExtensionStorage(context, { ilap_unignore_key: 'nonsense' });
        await openSettings(page, context);

        await expect(page.locator('#unignore-key')).toHaveValue('zigzag');
    });

    test('All three selects mutually exclude their chosen values', async ({ page, context }) => {
        // The collision guard is what keeps the three apart now that they share a
        // vocabulary: the resolvers are first-match-wins, so a value bound twice
        // would leave the later binding silently dead.
        await setExtensionStorage(context, {
            ilap_shortcut_key: 'ctrlKey',
            ilap_platform_key: 'shiftKey',
            ilap_unignore_key: 'altKey',
        });
        await openSettings(page, context);

        await expect(page.locator('#unignore-key option[value="ctrlKey"]')).toBeDisabled();
        await expect(page.locator('#unignore-key option[value="shiftKey"]')).toBeDisabled();
        await expect(page.locator('#default-key option[value="altKey"]')).toBeDisabled();
        await expect(page.locator('#platform-key option[value="altKey"]')).toBeDisabled();

        // Nothing has taken the circle, so it stays free in all three…
        await expect(page.locator('#unignore-key option[value="zigzag"]')).not.toBeDisabled();
        await expect(page.locator('#default-key option[value="zigzag"]')).not.toBeDisabled();
        // …and 'off' is a sentinel several selects may sit on at once.
        await expect(page.locator('#platform-key option[value="off"]')).not.toBeDisabled();
        await expect(page.locator('#unignore-key option[value="off"]')).not.toBeDisabled();
    });
});

test.describe('Popup — settings screen', () => {

    test('The gear slides the panel out left and the screen in from the right, the height moving with them, clipped meanwhile', async ({ page, context }) => {
        const extId = await getExtensionId(context);
        await page.goto(popupUrl(extId));
        await expect(page.locator('#popup-root')).not.toHaveClass(/no-transition/);
        await expect(page.locator('#settings-layer')).toBeHidden();
        const before = (await page.locator('#popup-root').boundingBox()).height;
        // The content's own inset in the panel, at rest.
        const inset = await page.evaluate(() => document.getElementById('ui-wrapper').getBoundingClientRect().left
            - document.getElementById('popup-root').getBoundingClientRect().left);

        const frames = sampleSlide(page);
        await page.locator('#settings-btn').click();
        const fs = await frames;
        const end = fs[fs.length - 1];
        const mid = fs.filter(f => f.layer !== null && f.layer > 1 && f.layer < f.w - 1);
        expect(mid.length, 'the screen moves in over several frames').toBeGreaterThan(3);
        expect(mid.every(f => f.clip === 'hidden'), 'the panel clips while it moves').toBe(true);
        expect(mid.every(f => f.main !== null && Math.abs(f.main - inset + f.w - f.layer) < 2), 'the panel\'s content leaves beside it').toBe(true);
        expect(fs.filter(f => f.h > Math.min(before, end.h) + 1 && f.h < Math.max(before, end.h) - 1).length, 'the height moves').toBeGreaterThan(2);

        // In: the screen alone, the panel as tall as it, nothing clipped.
        expect(end.layer).toBe(0);
        expect(end.main).toBeNull();
        expect(end.clip).toBe('visible');
        const layer = await page.locator('#settings-layer').boundingBox();
        expect(Math.abs(end.h - layer.height)).toBeLessThan(1);
        await expect(page.locator('#settings-back')).toBeFocused();
        await expect(page.locator('#set-tab-gen')).toHaveText('Settings');
        await expect(page.locator('#set-tab-lang')).toHaveText('Language');
        await expect(page.locator('#settings-back')).toHaveAttribute('aria-label', 'Back');
    });

    test('The arrow and Escape slide it back, the focus on the gear, and the popup stays open', async ({ page, context }) => {
        await openSettings(page, context);
        const frames = sampleSlide(page);
        await page.locator('#settings-back').click();
        const fs = await frames;
        expect(fs.filter(f => f.layer !== null && f.layer > 1 && f.layer < f.w - 1).length, 'the screen moves out over several frames').toBeGreaterThan(3);
        await expect(page.locator('#settings-layer')).toBeHidden();
        await expect(page.locator('#popup-root')).not.toHaveClass(/\bset-(in|on)\b/);
        await expect(page.locator('#ui-wrapper')).toBeVisible();
        await expect(page.locator('#settings-btn')).toBeFocused();
        expect(await page.locator('#popup-root').evaluate(el => el.style.height)).toBe('');

        await page.locator('#settings-btn').click();
        await expect(page.locator('#popup-root')).toHaveClass(/\bset-in\b/);
        await page.keyboard.press('Escape');
        await expect(page.locator('#settings-layer')).toBeHidden();
        expect(page.isClosed()).toBe(false);
        await expect(page.locator('#settings-btn')).toBeFocused();
    });

    test('Turned back mid-way, the slide runs back from where it stands', async ({ page, context }) => {
        const extId = await getExtensionId(context);
        await page.goto(popupUrl(extId));
        await expect(page.locator('#popup-root')).not.toHaveClass(/no-transition/);
        await page.locator('#settings-btn').click();
        await expect.poll(() => page.locator('#settings-layer').evaluate(el => !el.hidden && el.getBoundingClientRect().left > 0)).toBe(true);
        await page.waitForTimeout(120);
        const frames = sampleSlide(page, 600);
        await page.keyboard.press('Escape');
        const fs = (await frames).filter(f => f.layer !== null);
        expect(fs.length).toBeGreaterThan(3);
        // No jump: from where it stood, step by step back out to the right.
        for (let i = 1; i < fs.length; i++) expect(Math.abs(fs[i].layer - fs[i - 1].layer)).toBeLessThan(fs[0].w / 3);
        await expect(page.locator('#settings-layer')).toBeHidden();
        await expect(page.locator('#ui-wrapper')).toBeVisible();
    });

    test('Reduced motion: the screen and its pages switch at once, nothing slides or fades', async ({ page, context }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        const extId = await getExtensionId(context);
        await page.goto(popupUrl(extId));
        await expect(page.locator('#popup-root')).not.toHaveClass(/no-transition/);
        const frames = sampleSlide(page, 400);
        await page.locator('#settings-btn').click();
        const fs = (await frames).filter(f => f.layer !== null);
        // Motions longer than a frame (the reduced-motion reset leaves 0.01ms).
        const moving = (el) => el.getAnimations({ subtree: true })
            .filter(a => a.effect.getComputedTiming().duration > 1)
            .map(a => (a.transitionProperty || a.animationName || 'script') + ' on ' + (a.effect.target.id || a.effect.target.className));
        expect(fs.every(f => f.layer === 0), 'nothing slides').toBe(true);
        expect(fs.every(f => f.fade === 1), 'nothing fades').toBe(true);
        await expect(page.locator('#popup-root')).toHaveClass(/\bset-in\b/);
        await page.locator('#set-tab-lang').click();
        await expect(page.locator('#settings-placeholder')).toHaveClass(/\boff\b/);
        expect(await page.locator('#settings-layer').evaluate(moving), 'the page switch').toEqual([]);
        await page.locator('#settings-back').click();
        await expect(page.locator('#settings-layer')).toBeHidden();
        expect(await page.locator('#popup-root').evaluate(moving), 'the way out').toEqual([]);
    });

    test('Every section is open at once, and their old fold keys are never written', async ({ page, context }) => {
        await openSettings(page, context);
        await expect(page.locator('#q-master')).toBeAttached();
        await expect(page.locator('#dq-section .sec-head .switch')).toBeVisible();
        await expect(page.locator('#default-key')).toBeAttached();
        await expect(page.locator('#dq-section summary, #mi-section summary, #settings-layer details')).toHaveCount(0);
        await page.locator('#dq-section .section-title').click();
        await page.locator('#mi-section .section-title').click();
        const stored = await getExtensionStorage(context, ['ilap_dq_open', 'ilap_mi_open']);
        expect(stored).toEqual({});
    });

    test('Two pages under one tab line: the mark slides, the new page pushes in, arrows move along', async ({ page, context }) => {
        await openSettings(page, context);
        const gen = page.locator('#settings-placeholder');
        const lang = page.locator('#lang-pane');
        const ink = () => page.locator('#set-ink').evaluate(el => el.getBoundingClientRect().left);
        await expect(lang).toHaveClass(/\boff\b/);
        const inkGen = await ink();

        const frames = page.evaluate(() => new Promise((resolve) => {
            const pane = document.getElementById('lang-pane');
            const pages = document.getElementById('set-pages');
            const out = [];
            const t0 = performance.now();
            const tick = () => {
                out.push({ x: pane.getBoundingClientRect().left - pages.getBoundingClientRect().left, clip: getComputedStyle(pages).overflow });
                if (performance.now() - t0 < 500) requestAnimationFrame(tick); else resolve(out);
            };
            requestAnimationFrame(tick);
        }));
        await page.locator('#set-tab-lang').click();
        const fs = await frames;
        const moving = fs.filter(f => f.x > 1);
        expect(moving.length, 'the page pushes in from the right').toBeGreaterThan(2);
        expect(moving.every(f => f.clip === 'hidden')).toBe(true);
        await expect(page.locator('#set-tab-lang')).toHaveAttribute('aria-selected', 'true');
        await expect(gen).toHaveClass(/\boff\b/);
        await expect(lang).not.toHaveClass(/\boff\b/);
        await expect.poll(ink).toBeGreaterThan(inkGen + 50);

        await page.locator('#set-tab-lang').focus();
        await page.keyboard.press('ArrowLeft');
        await expect(page.locator('#set-tab-gen')).toBeFocused();
        await expect(page.locator('#set-tab-gen')).toHaveAttribute('aria-selected', 'true');
        // Both tabs stay Tab stops.
        await page.keyboard.press('Tab');
        await expect(page.locator('#set-tab-lang')).toBeFocused();
        await page.keyboard.press('Shift+Tab');
        await expect(lang).toHaveClass(/\boff\b/);
        await expect.poll(ink).toBeLessThan(inkGen + 1);

        // The screen opens on the settings page every time.
        await page.locator('#set-tab-lang').click();
        await page.keyboard.press('Escape');
        await expect(page.locator('#settings-layer')).toBeHidden();
        await page.locator('#settings-btn').click();
        await expect(page.locator('#set-tab-gen')).toHaveAttribute('aria-selected', 'true');
        await expect(lang).toHaveClass(/\boff\b/);
    });

    test('Nothing in the screen scrolls, and the panel follows its height as the language changes', async ({ page, context }) => {
        await openSettings(page, context);
        const fit = () => page.evaluate(() => {
            const panel = document.getElementById('popup-root');
            const layer = document.getElementById('settings-layer');
            return {
                gap: Math.abs(panel.getBoundingClientRect().height - layer.getBoundingClientRect().height),
                scrolls: panel.scrollHeight > panel.clientHeight + 1
                    || document.documentElement.scrollHeight > document.documentElement.clientHeight
                    || [...layer.querySelectorAll('*')].some(el => /auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1),
            };
        });
        expect(await fit()).toMatchObject({ scrolls: false });
        expect((await fit()).gap).toBeLessThan(1);
        for (const code of ['de', 'ru', 'el', 'en']) {
            await page.locator('#set-tab-lang').click();
            await page.locator(`.lang-opt[data-lang="${code}"]`).click();
            await expect(page.locator('html')).toHaveAttribute('lang', code);
            await page.waitForTimeout(400);
            const now = await fit();
            expect(now.gap, code).toBeLessThan(1);
            expect(now.scrolls, code).toBe(false);
            // Focus stays on the language picked.
            await expect(page.locator('.lang-opt.selected')).toBeFocused();
        }
    });
});
