const { test, expect } = require('../_fixtures.js');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// The button menu has one width (src/curator/button-style.js MENU_W) for every
// language. Each row of the curator, DLC and bundle menus, a queued one with its
// cross included, fits it in at most two lines. Measured on a live curator page,
// in Steam's own Motiva Sans and the menu's stylesheet the button injects.

const KEYS = [
    'filter_menu_not_recommended', 'filter_menu_informational', 'filter_menu_all_but_recommended',
    'pick_menu_dlc', 'pick_menu_dlc_keep_played', 'pick_menu_dlc_game',
    'pick_menu_bundle', 'pick_menu_bundle_keep_played',
];

function loadDict() {
    const code = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'i18n.js'), 'utf8');
    const sandbox = { window: {} };
    vm.createContext(sandbox);
    vm.runInContext(code, sandbox);
    return sandbox.window.ILAP.i18n.DICT;
}

test('Every menu row fits two lines in every language', async ({ page }) => {
    const dict = loadDict();
    const rows = [];
    for (const [lang, d] of Object.entries(dict)) {
        for (const key of KEYS) rows.push({ id: lang + ':' + key, text: d[key] || dict.en[key] });
    }
    await page.goto('/curator/45186708/');
    await page.locator('#ilap-curator-style').waitFor({ state: 'attached', timeout: 20000 });
    await page.evaluate(() => document.fonts.ready);

    const result = await page.evaluate((rows) => {
        const menu = document.createElement('div');
        menu.className = 'ilap-curator-menu open';
        for (const r of rows) {
            const row = document.createElement('div');
            row.className = 'ilap-curator-opt active';
            const name = document.createElement('span');
            name.className = 'ilap-opt-name';
            name.textContent = r.text.replace(/\*/g, '');
            const del = document.createElement('span');
            del.className = 'ilap-opt-del';
            del.textContent = '✕';
            row.append(name, del);
            menu.appendChild(row);
        }
        document.body.appendChild(menu);
        const names = [...menu.querySelectorAll('.ilap-opt-name')];
        const out = {
            motiva: document.fonts.check('500 13.5px "Motiva Sans"'),
            over: [],
            twoLineRows: 0,
        };
        names.forEach((n, i) => {
            const lines = Math.round(n.getBoundingClientRect().height / parseFloat(getComputedStyle(n).lineHeight));
            if (lines > 2) out.over.push(rows[i].id + ' (' + lines + ')');
            if (lines === 2) out.twoLineRows++;
        });
        menu.remove();
        return out;
    }, rows);

    expect(result.motiva).toBe(true);
    expect(result.over).toEqual([]);
    test.info().annotations.push({ type: 'two-line rows', description: String(result.twoLineRows) });
});
