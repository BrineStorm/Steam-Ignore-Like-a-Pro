// SPDX-License-Identifier: GPL-3.0-or-later
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// The news dot on the toolbar icon (src/news-badge.js) as a Node unit. The
// canvas, image and fetch APIs are stubs. `drawDelay` holds each icon fetch
// back for that many timer hops, so a draw can still be running when a later
// sync starts.

const NEWS = 'ilap_news_seen';
const SURFACE = 'ilap_surface_mode';

function load(data, opts) {
    const drawDelay = (opts && opts.drawDelay) || 0;
    const hops = (n, fn) => (n > 0 ? setTimeout(() => hops(n - 1, fn), 0) : fn());
    const icons = [];
    let onChanged = null;
    const sandbox = {
        window: { ILAP: {} },
        chrome: {
            runtime: { getURL: (p) => `chrome-extension://x${p}` },
            action: { setIcon: (arg) => { icons.push(arg.imageData ? { dot: Object.keys(arg.imageData) } : { path: true }); } },
            storage: {
                onChanged: { addListener: (fn) => { onChanged = fn; } },
                local: {
                    get: (keys, cb) => setTimeout(() => cb(Object.fromEntries(keys.filter(k => k in data).map(k => [k, data[k]]))), 0),
                },
            },
        },
        fetch: () => new Promise(resolve => hops(drawDelay, () => resolve({ blob: async () => ({}) }))),
        createImageBitmap: async () => ({}),
        OffscreenCanvas: class {
            getContext() {
                return { drawImage() {}, beginPath() {}, arc() {}, fill() {}, getImageData: () => ({}) };
            }
        },
        console,
    };
    vm.createContext(sandbox);
    for (const f of ['news.js', 'news-badge.js']) {
        vm.runInContext(fs.readFileSync(path.join(__dirname, '..', '..', 'src', f), 'utf8'), sandbox);
    }
    const flush = async () => { for (let i = 0; i < 20 + drawDelay * 4; i++) await new Promise(r => setTimeout(r, 0)); };
    // A storage write as onChanged reports it.
    const write = (obj) => {
        Object.assign(data, obj);
        onChanged(Object.fromEntries(Object.keys(obj).map(k => [k, { newValue: obj[k] }])), 'local');
    };
    return { icons, flush, write };
}

test.describe('News dot on the toolbar icon (unit)', () => {
    test('in the popup mode with news the icon gets the dot at both toolbar sizes', async () => {
        const b = load({ [SURFACE]: 'popup', [NEWS]: {} });
        await b.flush();
        expect(b.icons).toEqual([{ dot: ['16', '32'] }]);
    });

    test('in the widget mode, or with every menu seen, the plain icon stays', async () => {
        const widget = load({ [SURFACE]: 'widget', [NEWS]: {} });
        const seen = load({ [SURFACE]: 'popup', [NEWS]: { gear: '9.9.9', ai: '9.9.9' } });
        await Promise.all([widget.flush(), seen.flush()]);
        expect(widget.icons).toEqual([{ path: true }]);
        expect(seen.icons).toEqual([{ path: true }]);
    });

    test('news seen while the dot is still being drawn leaves the plain icon', async () => {
        const b = load({ [SURFACE]: 'popup', [NEWS]: {} }, { drawDelay: 5 });
        // The boot sync starts drawing, then every menu is seen before it ends.
        await new Promise(r => setTimeout(r, 0));
        await new Promise(r => setTimeout(r, 0));
        b.write({ [NEWS]: { gear: '9.9.9', ai: '9.9.9' } });
        await b.flush();
        expect(b.icons).toEqual([{ path: true }]);
    });

    test('a switch to the widget mode while the dot is drawn leaves the plain icon', async () => {
        const b = load({ [SURFACE]: 'popup', [NEWS]: {} }, { drawDelay: 5 });
        await new Promise(r => setTimeout(r, 0));
        await new Promise(r => setTimeout(r, 0));
        b.write({ [SURFACE]: 'widget' });
        await b.flush();
        expect(b.icons.at(-1)).toEqual({ path: true });
        expect(b.icons.filter(i => i.dot)).toEqual([]);
    });
});
