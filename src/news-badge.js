// SPDX-License-Identifier: GPL-3.0-or-later
//
// In the toolbar popup mode there is no widget chevron to show the news dot
// (src/news.js), so a small blue dot on the extension's icon stands for it.
// The browser's badge has a fixed size and shape, so the dot is drawn into
// the icon itself. Background only: the service worker on Chromium, the
// background script on Firefox. The dot lives until the browser shuts, and
// this file runs again at the next start.
(function () {
    'use strict';
    const News = window.ILAP.News;
    const SURFACE_KEY = 'ilap_surface_mode';
    const action = chrome.action;
    const ICONS = { 16: '/assets/icons/icon16.png', 48: '/assets/icons/icon48.png', 128: '/assets/icons/icon128.png' };
    // The toolbar's sizes (1x and 2x screens), each drawn from an icon file at least as big.
    const DOT_SIZES = { 16: ICONS[16], 32: ICONS[48] };
    const DOT_COLOR = '#45A1FA';

    // The icon with the dot in its bottom right corner, a third of its width
    // across (half the browser's badge).
    async function dotted(size, url) {
        const blob = await (await fetch(chrome.runtime.getURL(url))).blob();
        const img = await createImageBitmap(blob);
        const canvas = new OffscreenCanvas(size, size);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, size, size);
        const r = size / 6;
        ctx.beginPath();
        ctx.arc(size - r, size - r, r, 0, Math.PI * 2);
        ctx.fillStyle = DOT_COLOR;
        ctx.fill();
        return ctx.getImageData(0, 0, size, size);
    }

    // Bumped by each sync. Drawing the dot takes awaits, so a later sync that
    // took it off may finish first; the older draw then sets nothing.
    let turn = 0;

    async function showDot(on, mine) {
        if (!on) { action.setIcon({ path: ICONS }); return; }
        const imageData = {};
        for (const [size, url] of Object.entries(DOT_SIZES)) imageData[size] = await dotted(Number(size), url);
        if (mine !== turn) return;
        action.setIcon({ imageData });
    }

    function sync() {
        const mine = ++turn;
        chrome.storage.local.get([News.KEY, SURFACE_KEY], (d) => {
            if (chrome.runtime.lastError || mine !== turn) return;
            const on = d[SURFACE_KEY] === 'popup' && News.fresh(d[News.KEY]).length > 0;
            showDot(on, mine).catch(e => console.warn('[ILAP] news dot not drawn:', e));
        });
    }

    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && (changes[News.KEY] || changes[SURFACE_KEY])) sync();
    });
    sync();
})();
