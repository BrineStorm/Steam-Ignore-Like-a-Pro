const { test, expect } = require('../_fixtures.js');
const {
    getExtensionId,
    setExtensionStorage,
    getExtensionStorage,
    clearExtensionStorage,
    popupUrl,
} = require('../_extension.js');

// The language page of the settings screen (ui/popup_tabs.js SettingsView,
// ui/popup_settings.js langGrid): the grid of every language by its own name.
// The gear shows the language's code on its badge.

// Stable reference strings pulled from src/i18n.js DICT.
const RU_TOTAL = 'Всего скрыто:';
const DE_TOTAL = 'Insgesamt ignoriert:';
const EN_TOTAL = 'Total Ignored:';
const NL_TOTAL = 'Totaal genegeerd:';
const RU_DQ_TITLE = 'Классический список рекомендаций';

async function openPopup(page, context) {
    const extId = await getExtensionId(context);
    await page.goto(popupUrl(extId));
    await page.locator('#popup-root').waitFor({ timeout: 5000 });
}

// The gear, then the language page.
async function openLang(page) {
    await page.locator('#settings-btn').click();
    await expect(page.locator('#popup-root')).toHaveClass(/\bset-in\b/);
    await page.locator('#set-tab-lang').click();
    await expect(page.locator('#lang-pane')).not.toHaveClass(/\boff\b/);
}

// The badge's letters, as drawn.
const gearCode = (page) => page.locator('#gear-code').evaluate(el => [...el.querySelectorAll('path')].map(p => p.getAttribute('d')).join(' '));

test.beforeEach(async ({ context }) => {
    await clearExtensionStorage(context);
    // popup.html renders the full UI only in popup surface mode (widget mode
    // shows the signpost stub — covered by surface-stub.spec.js).
    await setExtensionStorage(context, { ilap_surface_mode: 'popup' });
});

test.afterEach(async ({ context }) => {
    await clearExtensionStorage(context);
});

test.describe('Popup — language switch', () => {

    test('A pick in the grid writes ilap_lang and relabels the UI, the screen and the gear\'s code, and the grid stays in', async ({ page, context }) => {
        await openPopup(page, context);
        await expect(page.locator('[data-i18n="total_ignored"]')).toHaveText(EN_TOTAL);
        const en = await gearCode(page);

        await openLang(page);
        await expect(page.locator('.lang-opt.selected')).toHaveText('English');
        await page.locator('.lang-opt[data-lang="ru"]').click();

        await expect.poll(async () => (await getExtensionStorage(context, 'ilap_lang')).ilap_lang).toBe('ru');
        await expect(page.locator('#set-tab-lang')).toHaveAttribute('aria-selected', 'true');
        await expect(page.locator('#lang-pane')).toBeVisible();
        await expect(page.locator('.lang-opt.selected')).toHaveAttribute('data-lang', 'ru');
        await expect(page.locator('#set-tab-gen')).toHaveText('Настройки');
        await expect(page.locator('#settings-back')).toHaveAttribute('aria-label', 'Назад');
        await expect(page.locator('[data-i18n="total_ignored"]')).toHaveText(RU_TOTAL);
        expect(await gearCode(page)).not.toBe(en);
    });

    test('Every language shows by its own name, two to a row with no empty cell, Dutch among them', async ({ page, context }) => {
        await openPopup(page, context);
        await openLang(page);
        const opts = page.locator('.lang-opt');
        const count = await opts.count();
        expect(count).toBe(24);
        expect(count % 2, 'the two columns come out even').toBe(0);
        await expect(page.locator('.lang-opt[data-lang="nl"]')).toHaveText('Nederlands');
        const xs = await opts.evaluateAll(els => els.map(e => Math.round(e.getBoundingClientRect().left)));
        expect(new Set(xs).size, 'two columns').toBe(2);

        await page.locator('.lang-opt[data-lang="nl"]').click();
        await expect(page.locator('[data-i18n="total_ignored"]')).toHaveText(NL_TOTAL);
    });

    test('Stored ilap_lang is applied on open: code, grid and labels render localized', async ({ page, context }) => {
        await openPopup(page, context);
        const en = await gearCode(page);
        await setExtensionStorage(context, { ilap_lang: 'de' });
        await page.reload();
        await page.locator('#popup-root').waitFor();

        await expect(page.locator('[data-i18n="total_ignored"]')).toHaveText(DE_TOTAL);
        expect(await gearCode(page)).not.toBe(en);
        await openLang(page);
        await expect(page.locator('.lang-opt.selected')).toHaveAttribute('data-lang', 'de');
    });

    test('Language change from another context re-renders the popup live', async ({ page, context }) => {
        await openPopup(page, context);
        await expect(page.locator('[data-i18n="total_ignored"]')).toHaveText(EN_TOTAL);
        const en = await gearCode(page);

        // Mutate ilap_lang from outside; popup_main.js subscribes to onChanged.
        await setExtensionStorage(context, { ilap_lang: 'ru' });

        await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
        await expect(page.locator('[data-i18n="total_ignored"]')).toHaveText(RU_TOTAL);
        await expect.poll(() => gearCode(page)).not.toBe(en);
    });

    // The language changes elsewhere (the widget, another popup) while the
    // settings screen is in here.
    test('Switching language with the settings screen in relabels it', async ({ page, context }) => {
        await openPopup(page, context);
        await page.locator('#settings-btn').click();
        await expect(page.locator('#popup-root')).toHaveClass(/\bset-in\b/);
        await expect(page.locator('[data-i18n="your_discovery_queue"]')).toHaveText('Classic Discovery Queue');

        await setExtensionStorage(context, { ilap_lang: 'ru' });

        await expect(page.locator('[data-i18n="your_discovery_queue"]')).toHaveText(RU_DQ_TITLE);
        await expect(page.locator('#surface-row .seg-cap')).toHaveText('Интерфейс');
        await expect(page.locator('#set-tab-lang')).toHaveText('Язык');
    });

    // A switch must not outlive its page: the moment the settings page turns
    // off, its tracks and knobs are hidden with it (a visibility transition
    // on them kept them on top of the grid for a quarter second).
    test('The settings page\'s switches hide with it on the move to the language page', async ({ page, context }) => {
        await openPopup(page, context);
        await page.locator('#settings-btn').click();
        await expect(page.locator('#popup-root')).toHaveClass(/\bset-in\b/);
        await expect(page.locator('#settings-placeholder .slider').first()).toBeVisible();
        const caught = page.evaluate(() => new Promise(resolve => {
            const gen = document.getElementById('settings-placeholder');
            new MutationObserver((_, obs) => {
                if (!gen.classList.contains('off')) return;
                obs.disconnect();
                resolve([...gen.querySelectorAll('.slider')].flatMap(s =>
                    [getComputedStyle(s).visibility, getComputedStyle(s, '::before').visibility]));
            }).observe(gen, { attributes: true, attributeFilter: ['class'] });
        }));
        await page.locator('#set-tab-lang').click();
        const seen = await caught;
        expect(seen.length).toBeGreaterThan(0);
        expect(seen.filter(v => v !== 'hidden')).toEqual([]);
    });

    test('An open language page stays open through a language change from elsewhere', async ({ page, context }) => {
        await openPopup(page, context);
        await openLang(page);

        await setExtensionStorage(context, { ilap_lang: 'fr' });
        await expect(page.locator('.lang-opt.selected')).toHaveAttribute('data-lang', 'fr');
        await expect(page.locator('#set-tab-lang')).toHaveAttribute('aria-selected', 'true');
        await expect(page.locator('#lang-pane')).toBeVisible();
    });
});
