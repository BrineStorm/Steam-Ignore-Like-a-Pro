const { test, expect } = require('../_fixtures.js');
const {
    getExtensionId,
    setExtensionStorage,
    clearExtensionStorage,
    popupUrl,
} = require('../_extension.js');

// The toolbar popup's HEIGHT BUDGET.
//
// A browser-action popup is not free to grow: Chrome and Firefox both cap the
// window at 600px and scroll the document inside it once it is taller. Nothing in
// the page can raise that ceiling — `body { overflow: hidden }` only hides the
// scrollbar, it doesn't buy room — so the panel's tallest reachable state is what
// has to fit, and this spec measures the real thing against the number instead of
// trusting a CSS read.
//
// The tallest state is the SETTINGS screen (ui/popup_tabs.js SettingsView): it
// takes the panel's place, with every section open and no scroll of its own, so
// all of it has to fit. Its language page is the other one measured.
//
// Every shipped locale is walked, not just English: the panel is 320px wide, so a
// longer label wraps and costs height.
//
// The two drawers (the lists, the queue) are as tall as the panel and never grow
// the window: their blocks scroll inside themselves.
//
// The on-page widget is deliberately NOT covered here — it caps itself to the
// viewport (src/widget/main.js) and lifts the cap for the settings screen; the
// 600px ceiling is the toolbar window's alone.
const POPUP_MAX_H = 600;

// The tags the Tags tab offers, for its picked chips.
const TAG_IDS = require('../../data/steam-tags.json').ids;

// Worst case the history tooltip can hold: it renders the 3 games after the
// one in the Recent box (popup_main.js), so three of Steam's longest titles
// (125–139 characters) in a row is as tall as it ever gets. Each name is cut
// at two lines.
const LONG_NAMES = [
    'BRAZILIAN DRUG DEALER 3: I OPENED A PORTAL TO HELL IN THE FAVELA TRYING TO REVIVE MIT AIA I NEED TO CLOSE IT',
    'BRAZILIAN DRUG DEALER BEFORE 4: DEMONS FROM THE PORTAL TO HELL I OPENED ARE STILL IN THE FAVELA AND NOW I HAVE TO SAVE MAMADAS FROM RONALDO',
    'VR Time Travelling in Medieval Towns and Islands: Magellan\'s Life in ancient Europe, the Great Exploration Age, and A.D.1500 Time Machine',
    'Spaceman Wakes Up In A New World, The Government Has Been Experimenting On People On the Moon and Created Crazy Vine Monsters',
];
const fatHistory = () => ({
    ilap_ignored_history: LONG_NAMES.map(name => ({ name, source: 'Default Ignore' })),
    ilap_last_ignored_name: LONG_NAMES[0],
});

test.beforeEach(async ({ context }) => {
    await clearExtensionStorage(context);
    // popup.html renders the full UI only in popup surface mode.
    await setExtensionStorage(context, { ilap_surface_mode: 'popup' });
});

test.afterEach(async ({ context }) => {
    await clearExtensionStorage(context);
});

async function openPopup(page, context) {
    const extId = await getExtensionId(context);
    await page.goto(popupUrl(extId));
    await page.locator('#popup-root').waitFor({ timeout: 5000 });
}

// body has no margin and the shell (#popup-root and the lists drawer) is its
// only child, so this is exactly the height the popup window would have to show.
const panelHeight = (page) => page.evaluate(() => document.body.scrollHeight);

async function openSettings(page) {
    await page.locator('#settings-btn').click();
    await expect(page.locator('#popup-root')).toHaveClass(/\bset-in\b/);
}

// The screen follows a relabel's height with a motion: measure after it lands.
const settled = (page) => page.locator('#popup-root').evaluate((el) =>
    Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => {}))));

// Gesture hint rows whose label wrapped: a two-line label is taller than the
// chip beside it and grows the card (popup.css .hint-label).
const wrappedHintLabels = (page) => page.evaluate(() =>
    [...document.querySelectorAll('#dynamic-hint .hint-line')]
        .filter(l => l.querySelector('.hint-label').offsetHeight > l.querySelector('.kbd-key').offsetHeight)
        .map(l => l.querySelector('.hint-label').textContent));

// The `n` tags whose names, in the panel language `code`, are the widest in
// a chip's font, widest first (TagCatalog's names, sr reading English).
const widestTags = (page, code, n) => page.evaluate(({ ids, code, n }) => {
    const list = document.querySelector('#tags-tab-pane .tags-picked');
    const chip = document.createElement('li');
    chip.className = 'tags-chip';
    chip.style.cssText = 'position:absolute;visibility:hidden;max-width:none';
    const name = chip.appendChild(document.createElement('span'));
    name.className = 'tags-chip-name';
    list.appendChild(chip);
    const all = ids.map((id) => {
        name.textContent = window.ILAP.TagCatalog.name(id, code);
        return { id, name: name.textContent, w: name.getBoundingClientRect().width };
    });
    chip.remove();
    return all.sort((a, b) => b.w - a.w).slice(0, n);
}, { ids: TAG_IDS, code, n });

// Every box of the panel that scrolls right now: the page itself, or an
// element that may scroll (overflow auto or scroll) and has more content than
// room. Its id or first class.
const scrollBoxes = (page) => page.evaluate(() => {
    const doc = document.scrollingElement;
    const out = doc.scrollHeight > doc.clientHeight || doc.scrollWidth > doc.clientWidth ? ['document'] : [];
    for (const el of document.body.querySelectorAll('*')) {
        const s = getComputedStyle(el);
        const may = (o) => o === 'auto' || o === 'scroll';
        if (!may(s.overflowY) && !may(s.overflowX)) continue;
        if (s.visibility === 'hidden' || !el.getClientRects().length || !el.clientHeight) continue;
        if ((may(s.overflowY) && el.scrollHeight > el.clientHeight)
            || (may(s.overflowX) && el.scrollWidth > el.clientWidth)) out.push(el.id || String(el.className).split(' ')[0]);
    }
    return out;
});

function shippedLocales(page) {
    return page.evaluate(() =>
        window.ILAP.i18n.getLanguages().filter(l => l.translated).map(l => l.code));
}

test.describe('Popup — toolbar window height budget', () => {

    test('the lists drawer, shut and with its AI folder open, fits the 600px window in every locale', async ({ page, context }) => {
        // The lists drop down under the tab line and grow the window down. The
        // AI folder open folds every row under it into one "…" row, so its
        // years take the room the other lists had.
        await openPopup(page, context);
        const locales = await shippedLocales(page);
        await page.locator('#lists-btn').click();
        await expect(page.locator('#lists-drawer')).toHaveClass(/open/);
        const tall = [];
        for (const code of locales) {
            await setExtensionStorage(context, { ilap_lang: code });
            await expect(page.locator('html')).toHaveAttribute('lang', code);
            for (const ai of [false, true]) {
                const head = page.locator('#ai-pane .folder-row');
                if ((await head.getAttribute('aria-expanded') === 'true') !== ai) await head.click();
                await expect(page.locator('#ai-pane .fold')).toHaveClass(ai ? /open-done/ : /^(?!.*\bon\b)/);
                await page.waitForTimeout(300);
                const h = await panelHeight(page);
                tall.push(`${code}${ai ? '+ai' : ''}=${h}`);
                expect(h, `the lists drawer must fit the ${POPUP_MAX_H}px popup window (${code}, AI ${ai ? 'open' : 'shut'})`).toBeLessThanOrEqual(POPUP_MAX_H);
                expect(await page.evaluate(() => document.documentElement.scrollHeight > document.documentElement.clientHeight),
                    `the window never scrolls (${code})`).toBe(false);
            }
        }
        console.log('[height] panel with the lists drawer per locale: ' + tall.join(' '));
    });

    test('an open folder\'s rows stay inside the lists drawer in every locale', async ({ page, context }) => {
        // A long name in a folder must cut, so its + stays in the drawer.
        await setExtensionStorage(context, { ilap_lists_folder: 'eula' });
        await openPopup(page, context);
        const locales = await shippedLocales(page);
        await page.locator('#lists-btn').click();
        await expect(page.locator('#lists-drawer')).toHaveClass(/open/);
        for (const code of locales) {
            await setExtensionStorage(context, { ilap_lang: code });
            await expect(page.locator('html')).toHaveAttribute('lang', code);
            await expect(page.locator('.folder[data-folder="eula"] > .fold')).toHaveClass(/open-done/);
            const out = await page.evaluate(() => {
                const inner = document.querySelector('#lists-drawer .drawer-inner');
                const edge = inner.getBoundingClientRect().right - parseFloat(getComputedStyle(inner).paddingRight);
                return [...inner.querySelectorAll('.list-row')]
                    .filter(r => !r.closest('.fold:not(.on)') && r.getBoundingClientRect().right > edge + 0.5)
                    .map(r => r.dataset.key);
            });
            expect(out, `rows past the drawer's edge (${code})`).toEqual([]);
        }
    });

    test('the settings screen, both pages, fits the 600px window in every locale', async ({ page, context }) => {
        await openPopup(page, context);
        const locales = await shippedLocales(page);
        expect(locales.length).toBeGreaterThan(1);
        for (const code of locales) {
            await setExtensionStorage(context, { ilap_lang: code });
            await expect(page.locator('html')).toHaveAttribute('lang', code);
            expect(await wrappedHintLabels(page), `gesture hint labels stay on one line (${code})`).toEqual([]);
        }

        await openSettings(page);
        const tall = { gen: [], lang: [] };
        for (const name of ['gen', 'lang']) {
            await page.locator(`#set-tab-${name}`).click();
            await expect(page.locator(`#set-tab-${name}`)).toHaveAttribute('aria-selected', 'true');
            for (const code of locales) {
                await setExtensionStorage(context, { ilap_lang: code });
                await expect(page.locator('html')).toHaveAttribute('lang', code);
                await settled(page);
                const h = await panelHeight(page);
                tall[name].push(`${code}=${h}`);
                expect(h, `the settings screen (${name}) must fit the ${POPUP_MAX_H}px popup window (${code})`)
                    .toBeLessThanOrEqual(POPUP_MAX_H);
            }
        }
        console.log('[height] settings per locale: ' + tall.gen.join(' '));
        console.log('[height] language per locale: ' + tall.lang.join(' '));
    });

    test('the open queue with three jobs fits the 600px window in every locale', async ({ page, context }) => {
        const job = (n) => ({
            id: 'job_' + n, type: 'curator', curatorId: String(n), curatorName: 'A curator with a long name ' + n,
            filter: 'all_but_recommended', appids: ['1', '2'], total: 2, status: 'paused',
        });
        await setExtensionStorage(context, {
            ilap_curator_queue: [job(1), job(2), job(3)],
            ilap_curator_skipped_job_1: 1,
            ilap_sw_halt: true,
        });
        await openPopup(page, context);
        await page.locator('#queue-btn').click();
        await expect(page.locator('.queue-job')).toHaveCount(3);
        const locales = await shippedLocales(page);

        const tall = [];
        for (const code of locales) {
            await setExtensionStorage(context, { ilap_lang: code });
            await expect(page.locator('html')).toHaveAttribute('lang', code);
            await page.waitForTimeout(400);
            const h = await panelHeight(page);
            tall.push(`${code}=${h}`);
            expect(h, `the open queue with three jobs must fit the ${POPUP_MAX_H}px popup window (${code})`)
                .toBeLessThanOrEqual(POPUP_MAX_H);
            expect(await page.evaluate(() => (el => el.scrollHeight > el.clientHeight)(document.querySelector('#queue-drawer .drawer-inner'))),
                `the queue does not scroll (${code})`).toBe(false);
        }
        console.log('[height] queue with 3 jobs per locale: ' + tall.join(' '));
    });

    test('the shut queue leaves the window its height', async ({ page, context }) => {
        // Hidden, its strips would still make the page taller than the panel.
        const dlc = (n) => ({
            id: 'job_d' + n, type: 'dlc', curatorId: 'dlc_' + (1000 + n), curatorName: 'Game ' + n,
            dlcOf: String(1000 + n), since: 1, total: 60, status: 'pending', addedAt: n,
        });
        await setExtensionStorage(context, { ilap_curator_queue: Array.from({ length: 12 }, (_, n) => dlc(n)) });
        await openPopup(page, context);
        const panel = () => page.locator('#popup-root').evaluate(el => Math.round(el.getBoundingClientRect().height));
        expect(await panelHeight(page), 'shut at the start').toBe(await panel());
        await page.locator('#queue-btn').click();
        await expect(page.locator('#queue-drawer')).toHaveClass(/open/);
        await expect(page.locator('#queue-drawer')).not.toHaveClass(/sliding/);
        await page.locator('#queue-btn').click();
        await expect(page.locator('#queue-drawer')).not.toHaveClass(/shown/);
        expect(await panelHeight(page), 'shut again').toBe(await panel());
    });

    test('the AI tab fits the 600px window at every level in every locale', async ({ page, context }) => {
        await openPopup(page, context);
        const locales = await shippedLocales(page);
        await page.locator('#tab-ai').click();
        await expect(page.locator('#ai-tab-pane')).toBeVisible();
        const tall = [];
        for (const code of locales) {
            await setExtensionStorage(context, { ilap_lang: code });
            await expect(page.locator('html')).toHaveAttribute('lang', code);
            let most = 0;
            for (const level of [0, 1, 2, 3, 4]) {
                await page.locator(`#ai-tab-pane .ai-level-tick[data-level="${level}"]`).click();
                await page.waitForTimeout(300);
                most = Math.max(most, await panelHeight(page));
            }
            tall.push(`${code}=${most}`);
            expect(most, `the AI tab must fit the ${POPUP_MAX_H}px popup window (${code})`).toBeLessThanOrEqual(POPUP_MAX_H);
        }
        console.log('[height] AI tab per locale: ' + tall.join(' '));
    });

    test('the AI tab\'s Max line fits the room of High\'s shot and boxes in every locale', async ({ page, context }) => {
        await openPopup(page, context);
        const locales = await shippedLocales(page);
        await page.locator('#tab-ai').click();
        await expect(page.locator('#ai-tab-pane')).toBeVisible();
        const pane = page.locator('#ai-tab-pane');
        const info = page.locator('.ai-max-info');

        for (const code of locales) {
            await setExtensionStorage(context, { ilap_lang: code });
            await expect(page.locator('html')).toHaveAttribute('lang', code);
            await page.locator('#ai-tab-pane .ai-level-tick[data-level="3"]').click();
            await expect(info).toBeHidden();
            const high = (await pane.boundingBox()).height;
            const room = await page.locator('.ai-high').evaluate(el => el.getBoundingClientRect().height);
            await page.locator('#ai-tab-pane .ai-level-tick[data-level="4"]').click();
            await expect(info).toBeVisible();
            // Taller than the shot and the boxes, the line would grow every level.
            const text = await info.evaluate(el => el.getBoundingClientRect().height);
            expect(text, `the Max line must fit the shot and the boxes' room (${code})`).toBeLessThanOrEqual(room);
            await expect.poll(async () => (await pane.boundingBox()).height, `the pane shrinks to the line (${code})`).toBeLessThanOrEqual(high);
        }
    });

    test('the Tags tab with no tag and with its five widest tags and Steam\'s ten next widest fits the 600px window at every level in every locale, and nothing scrolls', async ({ page, context }) => {
        // Five tags at most, and a chip takes half a row at most (popup.css
        // .tags-chip), so five take three rows. Each locale's five widest names,
        // measured in the chip's own font, are the most room the chips can take.
        // Steam lets an account exclude ten tags, listed under the chips.
        test.setTimeout(240 * 1000);   // every language, four levels each
        await setExtensionStorage(context, { ilap_tag_level: 1, ilap_tag_ids: [], ilap_tag_excluded: [] });
        await openPopup(page, context);
        const locales = await shippedLocales(page);
        expect(await page.evaluate(() => window.ILAP.Settings.MAX_TAGS)).toBe(5);
        await page.locator('#tab-tags').click();
        await expect(page.locator('#tags-search')).toBeVisible();
        const chipsIn = page.locator('#tags-tab-pane .tags-picked > li');
        const tall = [];
        for (const code of locales) {
            await setExtensionStorage(context, { ilap_lang: code, ilap_tag_level: 1, ilap_tag_ids: [] });
            await expect(page.locator('html')).toHaveAttribute('lang', code);
            await expect(chipsIn).toHaveCount(0);
            const fifteen = await widestTags(page, code, 15);
            const widest = fifteen.slice(0, 5);
            let most = 0;
            for (const [ids, steam] of [[[], []], [widest.map(w => w.id), fifteen.slice(5).map(w => w.id)]]) {
                await setExtensionStorage(context, { ilap_tag_ids: ids, ilap_tag_excluded: steam });
                await expect(chipsIn).toHaveCount(ids.length);
                await expect(page.locator('#tags-tab-pane .tags-steam')).toBeVisible({ visible: steam.length > 0 });
                for (const level of [0, 1, 2, 3]) {
                    await setExtensionStorage(context, { ilap_tag_level: level });
                    await expect(page.locator('#tab-tags')).toHaveAttribute('data-level', String(level));
                    await settled(page);
                    const h = await panelHeight(page);
                    most = Math.max(most, h);
                    const where = `${code}, level ${level}, ${ids.length} tags, ${steam.length} on Steam`;
                    expect(h, `the Tags tab must fit the ${POPUP_MAX_H}px popup window (${where})`).toBeLessThanOrEqual(POPUP_MAX_H);
                    expect(await scrollBoxes(page), `nothing scrolls (${where})`).toEqual([]);
                }
                if (steam.length) {
                    // Their names in the count's tip, which stays in the window.
                    await page.locator('#tags-tab-pane .tags-steam').focus();
                    const tip = page.locator('#tags-tab-pane .tags-steam-tip');
                    await expect(tip).toBeVisible();
                    const box = await tip.boundingBox();
                    expect(box.y + box.height, `the Steam tags' tip stays in the window (${code})`).toBeLessThanOrEqual(POPUP_MAX_H);
                    expect(box.x, `the Steam tags' tip stays in the window (${code})`).toBeGreaterThanOrEqual(0);
                    await page.evaluate(() => document.activeElement.blur());
                }
            }
            const chips = await page.evaluate(() => {
                const box = document.querySelector('#tags-tab-pane .tags-picked').getBoundingClientRect();
                const all = [...document.querySelectorAll('#tags-tab-pane .tags-chip')].map(c => c.getBoundingClientRect());
                return {
                    rows: new Set(all.map(r => Math.round(r.top))).size,
                    out: all.filter(r => r.left < box.left - 0.5 || r.right > box.right + 0.5).length,
                };
            });
            expect(chips.rows, `five chips take three rows at most (${code}: ${widest.map(w => w.name).join(' / ')})`).toBeLessThanOrEqual(3);
            expect(chips.out, `every chip stays in its row (${code})`).toBe(0);
            tall.push(`${code}=${most}`);
        }
        console.log('[height] Tags tab with its five widest tags and ten on Steam per locale: ' + tall.join(' '));
    });

    test('the Tags suggestions open over the panel, upward, and leave its height alone', async ({ page, context }) => {
        await setExtensionStorage(context, { ilap_tag_level: 1 });
        await openPopup(page, context);
        await page.locator('#tab-tags').click();
        const search = page.locator('#tags-search');
        await expect(search).toBeVisible();
        await settled(page);
        const before = await panelHeight(page);
        await search.fill('ing');   // a full list, the longest there is
        const list = page.locator('#tags-suggest');
        await expect(list).toBeVisible();
        await list.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
        expect(await panelHeight(page), 'the list takes no room in the panel').toBe(before);
        const box = await list.boundingBox();
        const field = await search.boundingBox();
        expect(box.y + box.height, 'the list opens above the field').toBeLessThanOrEqual(field.y + 1);
        expect(box.y, 'the list stays in the window').toBeGreaterThanOrEqual(0);
        await page.keyboard.press('Escape');
        await expect(list).toBeHidden();
        expect(await panelHeight(page)).toBe(before);
        // No match: the list says so in its own room.
        await search.fill('zzzzqq');
        await expect(list.locator('.tags-nomatch')).toBeVisible();
        expect(await panelHeight(page), 'the no-match line takes no room in the panel').toBe(before);
    });

    test('history tooltip is capped to the window it hangs in', async ({ page, context }) => {
        await setExtensionStorage(context, fatHistory());
        await openPopup(page, context);

        // Measured while it shows: hidden, the tooltip is out of the layout.
        const tip = async () => {
            await page.locator('.history-trigger').hover();
            await expect(page.locator('#history-list')).toBeVisible();
            return measure();
        };
        const measure = () => page.evaluate(() => {
            const el = document.getElementById('history-list');
            const r = el.getBoundingClientRect();
            const lines = [...el.querySelectorAll('.hist-name')].map((n) =>
                Math.round(n.getBoundingClientRect().height / parseFloat(getComputedStyle(n).lineHeight)));
            return {
                bottom: Math.round(r.bottom),
                cap: getComputedStyle(el).maxHeight,
                scrolls: el.scrollHeight > el.clientHeight,
                panel: document.body.scrollHeight,
                lines,
            };
        });

        // Collapsed panel: the tooltip has to fit the SHORT window it hangs in —
        // and the cap must still be big enough that the worst case (3 long names)
        // reads whole instead of scrolling inside a 120px slot.
        const closed = await tip();
        expect(closed.lines, 'every name is cut at two lines').toEqual([2, 2, 2]);
        expect(closed.cap).not.toBe('none');
        expect(closed.bottom).toBeLessThanOrEqual(closed.panel);
        expect(closed.scrolls, 'the worst-case history must fit the collapsed cap').toBe(false);
    });
});
