// SPDX-License-Identifier: GPL-3.0-or-later
const { test, expect } = require('../_fixtures.js');
const {
    getExtensionId,
    setExtensionStorage,
    getExtensionStorage,
    clearExtensionStorage,
    popupUrl,
} = require('../_extension.js');

// The Tags tab (ui/popup_tags.js): its level, which waits for the tick as in
// the AI tab, the depth (five numbered tags), and the picked tags, found by
// name in a search over Steam's tags (data/steam-tags.json) and removed from
// their chips. Off locks the depth, the search and the chips. Driven
// through the popup window only. What a level does on a store page is
// manual-ignore/tag-browse.spec.js's.

const SOULS = 29482;
const PIXEL = 3964;
const ANIME = 4085;

async function openTagsTab(page, context) {
    const extId = await getExtensionId(context);
    await page.goto(popupUrl(extId));
    await page.locator('#popup-root').waitFor({ timeout: 5000 });
    await page.locator('#tab-tags').click();
    const pane = page.locator('#tags-tab-pane');
    await expect(pane).toBeVisible();
    await expect(pane.locator('#tags-search')).toBeVisible();
    await settled(page);
    return pane;
}

// The panel done growing or shrinking, and still for 300 ms: a click or a
// hover on a moving row can land on the tab line under it, and on a busy
// machine a repaint can start a new move right after one ends.
const settled = (page) => page.waitForFunction(() => {
    const busy = document.getElementById('tab-panel').classList.contains('moving')
        || document.getAnimations().some(a => a.playState === 'running' && a.effect.getComputedTiming().iterations !== Infinity);
    const now = performance.now();
    if (busy) window.__ilapCalm = null;
    else if (!window.__ilapCalm) window.__ilapCalm = now;
    return !busy && now - window.__ilapCalm >= 300;
}, null, { polling: 50 });

const chips = (pane) => pane.locator('.tags-chip-name');
const stored = (context) => getExtensionStorage(context, ['ilap_tag_level', 'ilap_tag_ids']);
const depth = (pane) => pane.locator('.tags-depth-opt');
const storedTop = async (context) => (await getExtensionStorage(context, 'ilap_tag_top')).ilap_tag_top;

test.beforeEach(async ({ context }) => {
    await clearExtensionStorage(context);
    await setExtensionStorage(context, { ilap_surface_mode: 'popup' });
});

test.afterEach(async ({ context }) => {
    await clearExtensionStorage(context);
});

test.describe('Popup — the Tags tab', () => {

    test('a first open is Low with no tag picked', async ({ page, context }) => {
        const pane = await openTagsTab(page, context);
        await expect(pane.locator('#tags-level')).toHaveValue('1');
        await expect(chips(pane)).toHaveCount(0);
        await expect(pane.locator('.tags-none')).toBeVisible();
        await expect(pane.locator('#tags-search')).toBeEnabled();
        await expect(pane.locator('.ai-level-hint.shown')).toHaveText('Games with the tags you pick get a tag mark on store pages.');
        await expect(pane.locator('#tags-level-ok')).not.toHaveClass(/shown/);
        expect(await stored(context)).toEqual({});
    });

    test('the names of the levels open their key points after 1.75s, and the tip of High stays in the window', async ({ page, context }) => {
        const pane = await openTagsTab(page, context);
        const tick = pane.locator('.ai-level-tick[data-level="3"]');
        const tip = tick.locator('.ai-level-tip');
        // Hovered once the pane stands still, or it moves out from under the cursor.
        await page.locator('#tab-panel').evaluate((el) =>
            Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => {}))));
        await tick.locator('.ai-level-name').hover();
        await page.waitForTimeout(1500);
        await expect(tip, 'the tip must still be down after 1.5s').toBeHidden();
        await expect(tip).toBeVisible({ timeout: 4000 });
        await expect(tip.locator('li')).toHaveText(['Everything from Medium',
            'Games with your tags on each page you open join the ignore queue',
            'The shot animation and how many top tags to check are set under the slider']);
        // The last tick's tip ends at its right edge, inside the pane.
        const t = await tip.boundingBox();
        const p = await pane.boundingBox();
        expect(t.x + t.width).toBeLessThanOrEqual(p.x + p.width);
        await page.mouse.move(2, 2);
        await expect(tip).toBeHidden();
        // What counts as a tag is Low's point, and Medium and High take it from there.
        await expect(pane.locator('.ai-level-tick[data-level="1"] .ai-level-tip li'))
            .toContainText(['Tags you excluded in your Steam store preferences count too']);
    });

    test('every level waits for the tick and is dropped when the tab shuts', async ({ page, context }) => {
        await setExtensionStorage(context, { ilap_tag_level: 0 });
        const pane = await openTagsTab(page, context);
        await pane.locator('.ai-level-tick[data-level="1"]').click();
        await expect(pane.locator('#tags-level-ok')).toHaveClass(/shown/);
        await page.waitForTimeout(300);
        expect(await stored(context)).toEqual({ ilap_tag_level: 0 });
        await pane.locator('#tags-level-ok').click();
        await expect.poll(() => stored(context)).toEqual({ ilap_tag_level: 1 });
        await expect(pane.locator('#tags-level-ok')).not.toHaveClass(/shown/);
        // Back on the stored level, the tick has nothing to store.
        await pane.locator('.ai-level-tick[data-level="2"]').click();
        await expect(pane.locator('#tags-level-ok')).toHaveClass(/shown/);
        await pane.locator('.ai-level-tick[data-level="1"]').click();
        await expect(pane.locator('#tags-level-ok')).not.toHaveClass(/shown/);

        await pane.locator('.ai-level-tick[data-level="3"]').click();
        await expect(pane.locator('#tags-level-ok')).toHaveClass(/shown/);
        await expect(pane.locator('.ai-level-hint.shown')).toHaveText(/join the ignore queue/);
        await page.waitForTimeout(300);
        expect(await stored(context)).toEqual({ ilap_tag_level: 1 });
        // Another tab drops the draft, and the stored level comes back.
        await page.locator('#tab-ai').click();
        await page.locator('#tab-tags').click();
        await expect(pane.locator('#tags-level')).toHaveValue('1');
        await expect(pane.locator('#tags-level-ok')).not.toHaveClass(/shown/);

        await pane.locator('.ai-level-tick[data-level="3"]').click();
        await pane.locator('#tags-level-ok').click();
        await expect(pane.locator('#tags-level-ok')).toHaveClass(/\bsaved\b/);
        await expect.poll(() => stored(context)).toEqual({ ilap_tag_level: 3 });
        await expect(pane.locator('#tags-level-ok')).not.toHaveClass(/shown/);
        await page.reload();
        await page.locator('#popup-root').waitFor();
        await page.locator('#tab-tags').click();
        await expect(page.locator('#tags-tab-pane #tags-level')).toHaveValue('3');
    });

    test('the slider from the keyboard moves the level, and the tick stores it', async ({ page, context }) => {
        const pane = await openTagsTab(page, context);
        const slider = pane.locator('#tags-level');
        await expect(slider).toHaveAttribute('max', '3');
        await slider.focus();
        await page.keyboard.press('ArrowRight');
        await expect(slider).toHaveAttribute('aria-valuetext', 'Medium');
        await page.keyboard.press('ArrowRight');
        await expect(slider).toHaveValue('3');
        await expect(pane.locator('#tags-level-ok')).toHaveClass(/shown/);
        await expect(pane.locator('.ai-level-tick.on .ai-level-name')).toHaveText('High');
        await page.waitForTimeout(300);
        expect(await stored(context)).toEqual({});
        await pane.locator('#tags-level-ok').click();
        await expect.poll(() => stored(context)).toEqual({ ilap_tag_level: 3 });
    });

    test('the shot animation toggle works on High only, is stored on the click and reads back', async ({ page, context }) => {
        const pane = await openTagsTab(page, context);
        const row = pane.locator('.tags-shot');
        const toggle = pane.locator('#tags-shot-anim');
        await expect(toggle).toHaveAccessibleName('Shot animation');
        await expect(toggle).toBeChecked();
        await expect(toggle).toBeDisabled();
        await expect(row).toHaveCSS('opacity', '0.45');
        const height = await pane.evaluate(el => el.getBoundingClientRect().height);
        // High clicked, waiting for its tick, already offers it.
        await pane.locator('.ai-level-tick[data-level="3"]').click();
        await expect(toggle).toBeEnabled();
        await expect(row).toHaveCSS('opacity', '1');
        expect(await pane.evaluate(el => el.getBoundingClientRect().height)).toBe(height);
        await pane.locator('.tags-shot .slider').click();
        await expect.poll(async () => (await getExtensionStorage(context, 'ilap_tag_shot_anim')).ilap_tag_shot_anim).toBe(false);
        await pane.locator('#tags-level-ok').click();
        await page.reload();
        await page.locator('#popup-root').waitFor();
        await page.locator('#tab-tags').click();
        await expect(page.locator('#tags-shot-anim')).not.toBeChecked();
        await expect(page.locator('#tags-shot-anim')).toBeEnabled();
    });

    test('the depth is five numbered tags in its line, stored on a click or an arrow key', async ({ page, context }) => {
        await setExtensionStorage(context, { ilap_tag_level: 1 });
        const pane = await openTagsTab(page, context);
        await expect(pane.locator('#tags-top-pre')).toHaveText("Check a game's top");
        await expect(pane.locator('#tags-top-post')).toHaveText('tags');
        await expect(depth(pane)).toHaveText(['1', '2', '3', '4', '5']);
        await expect(pane.getByRole('radio', { name: "Check a game's top 3 tags" })).toHaveAttribute('aria-checked', 'true');
        await expect(pane.locator('.tags-depth-opt.on')).toHaveCount(3);
        // One line: the tags sit between the words.
        const boxes = await Promise.all(['#tags-top-pre', '.tags-depth', '#tags-top-post'].map(s => pane.locator(s).boundingBox()));
        expect(boxes[0].x + boxes[0].width).toBeLessThanOrEqual(boxes[1].x);
        expect(boxes[1].x + boxes[1].width).toBeLessThanOrEqual(boxes[2].x);

        // Hovering previews without storing.
        await depth(pane).nth(4).hover();
        await expect(pane.locator('.tags-depth-opt.pv')).toHaveCount(2);
        await depth(pane).nth(0).hover();
        await expect(pane.locator('.tags-depth-opt.pv-off')).toHaveCount(2);
        expect(await storedTop(context)).toBeUndefined();

        await depth(pane).nth(4).click();
        await expect.poll(() => storedTop(context)).toBe(5);
        await expect(pane.locator('.tags-depth-opt.on')).toHaveCount(5);
        await page.keyboard.press('ArrowLeft');
        await page.keyboard.press('ArrowLeft');
        await expect.poll(() => storedTop(context)).toBe(3);
        await expect(depth(pane).nth(2)).toBeFocused();
        await page.keyboard.press('Home');
        await expect.poll(() => storedTop(context)).toBe(1);
        await page.reload();
        await page.locator('#popup-root').waitFor();
        await page.locator('#tab-tags').click();
        await expect(page.locator('#tags-tab-pane .tags-depth-opt.on')).toHaveCount(1);
    });

    test('Off locks the depth, the search and the picked tags, and a level opens them', async ({ page, context }) => {
        await setExtensionStorage(context, { ilap_tag_level: 0, ilap_tag_ids: [SOULS, PIXEL] });
        const pane = await openTagsTab(page, context);
        for (const sel of ['.tags-top', '.tags-find', '.tags-picked']) {
            await expect(pane.locator(sel)).toHaveCSS('opacity', '0.45');
        }
        await expect(pane.locator('#tags-search')).toBeDisabled();
        await expect(pane.locator('.tags-chip-x')).toHaveCount(2);
        for (const el of await pane.locator('.tags-chip-x').all()) await expect(el).toBeDisabled();
        for (const el of await depth(pane).all()) await expect(el).toBeDisabled();
        await depth(pane).nth(4).click({ force: true });
        await page.waitForTimeout(300);
        expect(await storedTop(context)).toBeUndefined();

        const height = await pane.evaluate(el => el.getBoundingClientRect().height);
        await pane.locator('.ai-level-tick[data-level="1"]').click();
        await expect(pane.locator('#tags-search')).toBeEnabled();
        await expect(pane.locator('.tags-find')).toHaveCSS('opacity', '1');
        await expect(depth(pane).nth(0)).toBeEnabled();
        await expect(pane.locator('.tags-chip-x').first()).toBeEnabled();
        expect(await pane.evaluate(el => el.getBoundingClientRect().height)).toBe(height);
        // Back to Off with the suggestions open, they shut.
        await pane.locator('#tags-search').fill('anime');
        await expect(pane.locator('#tags-suggest')).toBeVisible();
        await pane.locator('.ai-level-tick[data-level="0"]').click();
        await expect(pane.locator('#tags-suggest')).toBeHidden();
        await expect(pane.locator('#tags-search')).toBeDisabled();
    });

    test('the search suggests tags by name, a click or Enter picks one, and its chip removes it', async ({ page, context }) => {
        await setExtensionStorage(context, { ilap_tag_level: 1, ilap_tag_ids: [SOULS, PIXEL] });
        const pane = await openTagsTab(page, context);
        const search = pane.locator('#tags-search');
        await search.fill('anime');
        const options = pane.locator('#tags-suggest .tags-opt');
        await expect(options.first()).toHaveText('Anime');
        await expect(search).toHaveAttribute('aria-expanded', 'true');
        await options.first().click();
        await expect(chips(pane)).toHaveText(['Souls-like', 'Pixel Graphics', 'Anime']);
        await expect(search).toHaveValue('');
        await expect(search).toBeFocused();
        await expect.poll(() => stored(context)).toEqual({ ilap_tag_level: 1, ilap_tag_ids: [SOULS, PIXEL, ANIME] });

        // A picked tag shows greyed, and a click or Enter on it blinks its chip and picks nothing.
        await search.fill('souls');
        const souls = pane.locator(`#tags-opt-${SOULS}`);
        await expect(souls).toHaveClass(/tags-added/);
        await expect(souls).toHaveAttribute('aria-disabled', 'true');
        const chip = pane.locator(`.tags-chip[data-tag="${SOULS}"]`);
        await souls.click({ force: true });
        await expect(chip).toHaveClass(/blink/);
        await expect(chip).not.toHaveClass(/blink/, { timeout: 3000 });
        await page.keyboard.press('Enter');
        await expect(chip).toHaveClass(/blink/);
        await expect(chips(pane)).toHaveText(['Souls-like', 'Pixel Graphics', 'Anime']);
        await search.fill('zzzzqq');
        await expect(pane.locator('.tags-nomatch')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(search).toHaveValue('');
        await expect(pane.locator('.tags-nomatch')).toBeHidden();

        // A letter or two suggests nothing, or the one tag of that whole name.
        await search.fill('an');
        await expect(pane.locator('#tags-suggest')).toBeHidden();
        await expect(search).toHaveAttribute('aria-expanded', 'false');
        await search.fill('vr');
        await expect(pane.locator('#tags-suggest .tags-opt')).toHaveText(['VR']);
        await search.fill('ani');
        await expect(pane.locator('#tags-suggest .tags-opt').first()).toHaveText('Animals');

        await search.fill('roguel');
        await page.keyboard.press('ArrowDown');
        await expect(pane.locator('.tags-opt.active')).toHaveCount(1);
        const name = await pane.locator('.tags-opt.active').innerText();
        await page.keyboard.press('Enter');
        await expect(chips(pane).last()).toHaveText(name);

        await pane.getByRole('button', { name: 'Remove Pixel Graphics' }).click();
        await expect(chips(pane)).toHaveText(['Souls-like', 'Anime', name]);
        // The focus goes to the next tag's remove button.
        await expect(pane.getByRole('button', { name: 'Remove Anime' })).toBeFocused();
        await expect.poll(async () => (await stored(context)).ilap_tag_ids).toHaveLength(3);
    });

    test('the tags the account excludes on Steam are counted by the title and named in its tip, read only, and follow storage', async ({ page, context }) => {
        await setExtensionStorage(context, { ilap_tag_level: 1, ilap_tag_ids: [SOULS], ilap_tag_excluded: [PIXEL, ANIME, 99999999] });
        const pane = await openTagsTab(page, context);
        const steam = pane.locator('.tags-steam');
        // A tag Steam no longer has is left out.
        await expect(steam).toHaveAccessibleName('Steam · 2');
        await expect(steam).toHaveAccessibleDescription(/^Already in your Tags To Exclude on Steam/);
        const tip = steam.locator('.tags-steam-tip');
        await expect(tip).toBeHidden();
        await steam.focus();
        await expect(tip).toBeVisible();
        await expect(tip.locator('b')).toHaveText('Already in your Tags To Exclude on Steam');
        expect(await tip.locator('.tags-steam-names').evaluate(el => el.textContent)).toBe('Anime\nPixel Graphics');
        await expect(steam.locator('button, a, input')).toHaveCount(0);
        // The tip stays in the panel.
        const [t, p] = [await tip.boundingBox(), await pane.boundingBox()];
        expect(t.x).toBeGreaterThanOrEqual(p.x);
        expect(t.x + t.width).toBeLessThanOrEqual(p.x + p.width);
        await setExtensionStorage(context, { ilap_tag_excluded: [] });
        await expect(steam).toBeHidden();
    });

    test('a tag the account excludes on Steam is greyed in the search, and a click or Enter shows its tip without picking it', async ({ page, context }) => {
        await setExtensionStorage(context, { ilap_tag_level: 1, ilap_tag_ids: [SOULS], ilap_tag_excluded: [PIXEL] });
        const pane = await openTagsTab(page, context);
        await expect(pane.locator('#tags-search')).toHaveAttribute('placeholder', 'Find an additional tag to ignore');
        const search = pane.locator('#tags-search');
        await search.fill('pixel');
        const opt = pane.locator(`#tags-opt-${PIXEL}`);
        await expect(opt).toHaveClass(/tags-have/);
        await expect(opt).toHaveAttribute('aria-disabled', 'true');
        await settled(page);
        const tip = opt.locator('.tags-have-tip');
        await expect(tip).toBeHidden();
        await opt.click({ force: true });
        await expect(tip).toBeVisible();
        await expect(tip).toHaveText('Already in your Tags To Exclude on Steam');
        await page.keyboard.press('Enter');
        await expect(chips(pane)).toHaveText(['Souls-like']);
        // The tip stands over the row, clear of the search field.
        const t = await tip.boundingBox();
        const f = await search.boundingBox();
        expect(t.y + t.height).toBeLessThanOrEqual(f.y);

        // A tag that can be picked comes first for Enter.
        await search.fill('anime');
        await page.keyboard.press('Enter');
        await expect(chips(pane)).toHaveText(['Souls-like', 'Anime']);
        expect((await stored(context)).ilap_tag_ids).toEqual([SOULS, ANIME]);
    });

    test('with every tag removed the tab says how to pick one, and a reload keeps none', async ({ page, context }) => {
        await setExtensionStorage(context, { ilap_tag_level: 1, ilap_tag_ids: [SOULS] });
        const pane = await openTagsTab(page, context);
        await expect(pane.locator('.tags-none')).toBeHidden();
        await pane.getByRole('button', { name: 'Remove Souls-like' }).click();
        await expect(chips(pane)).toHaveCount(0);
        await expect(pane.locator('.tags-none')).toBeVisible();
        await expect(pane.locator('#tags-search')).toBeFocused();
        await expect.poll(() => stored(context)).toEqual({ ilap_tag_level: 1, ilap_tag_ids: [] });
        await page.reload();
        await page.locator('#popup-root').waitFor();
        await page.locator('#tab-tags').click();
        await expect(chips(page.locator('#tags-tab-pane'))).toHaveCount(0);
    });

    test('names are Steam\'s in the panel language, and an English search finds them too', async ({ page, context }) => {
        await setExtensionStorage(context, { ilap_lang: 'ru', ilap_tag_level: 1, ilap_tag_ids: [SOULS, PIXEL] });
        const pane = await openTagsTab(page, context);
        await expect(chips(pane)).toHaveText(['Похожа на Dark Souls', 'Пиксельная графика']);
        await pane.locator('#tags-search').fill('anime');
        await expect(pane.locator(`#tags-opt-${ANIME}`)).toHaveText('Аниме');
    });

    test('five tags are the most, and a full list closes the search', async ({ page, context }) => {
        const data = require('../../data/steam-tags.json');
        await setExtensionStorage(context, { ilap_tag_level: 1, ilap_tag_ids: data.ids.slice(0, 6) });
        const pane = await openTagsTab(page, context);
        await expect(chips(pane)).toHaveCount(5);
        await expect(pane.locator('#tags-search')).toBeDisabled();
        await expect(pane.locator('#tags-search')).toHaveAttribute('placeholder', 'Up to 5 tags');
    });

    test('the fifth tag picked with Enter hands the focus to its remove button', async ({ page, context }) => {
        await setExtensionStorage(context, { ilap_tag_level: 1, ilap_tag_ids: [SOULS, PIXEL, 1662, 492] });
        const pane = await openTagsTab(page, context);
        await expect(chips(pane)).toHaveCount(4);
        await pane.locator('#tags-search').fill('anime');
        await page.keyboard.press('Enter');
        await expect(chips(pane)).toHaveCount(5);
        await expect(pane.locator('#tags-search')).toBeDisabled();
        await expect(pane.locator('.tags-chip:last-child .tags-chip-x')).toBeFocused();
    });

    test('a chip takes half a row at most, and a cut name shows in full above its chip', async ({ page, context }) => {
        const MUSIC = 8253;   // "Music-Based Procedural Generation", the widest English name
        await setExtensionStorage(context, { ilap_tag_level: 1, ilap_tag_ids: [MUSIC, SOULS] });
        const pane = await openTagsTab(page, context);
        const row = await pane.locator('.tags-picked').evaluate(el => el.clientWidth);
        const long = pane.locator(`.tags-chip[data-tag="${MUSIC}"]`);
        expect((await long.boundingBox()).width).toBeLessThanOrEqual(row / 2);
        const tip = pane.locator('.tags-chip-tip');
        await long.hover();
        await expect(tip).toHaveClass(/\bon\b/);
        await expect(tip).toHaveText('Music-Based Procedural Generation');
        await expect(tip).toBeVisible();
        const [t, c, p] = await Promise.all([tip.boundingBox(), long.boundingBox(), pane.boundingBox()]);
        expect(t.y + t.height, 'the tip sits above its chip').toBeLessThanOrEqual(c.y + 1);
        expect(t.x, 'the tip stays in the pane').toBeGreaterThanOrEqual(p.x);
        expect(t.x + t.width, 'the tip stays in the pane').toBeLessThanOrEqual(p.x + p.width);
        // A name that fits has no tip.
        await pane.locator(`.tags-chip[data-tag="${SOULS}"]`).hover();
        await expect(tip).not.toHaveClass(/\bon\b/);
        // A chip removed under the pointer takes its tip along.
        await long.hover();
        await expect(tip).toHaveClass(/\bon\b/);
        await long.locator('.tags-chip-x').click();
        await expect(chips(pane)).toHaveCount(1);
        await expect(tip).not.toHaveClass(/\bon\b/);
    });
});
