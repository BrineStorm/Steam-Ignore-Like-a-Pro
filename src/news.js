// SPDX-License-Identifier: GPL-3.0-or-later
//
// What an update brought into the panel's menus, for the blue dot on a menu
// until it is opened once (ui/popup_news.js), on the widget's chevron while
// any menu has one (src/widget/main.js) and on the toolbar icon in the popup
// mode (src/news-badge.js).
//
// `ilap_news_seen` keeps, per menu, the release up to which it was opened.
// A fresh install writes every menu as seen (migrate.js), so a new user sees
// no dots. An update writes `{}` where the key is absent, so every menu with
// news lights up. Absent means no dots: the `--test` build runs no migration.
(function () {
    'use strict';
    window.ILAP = window.ILAP || {};

    const KEY = 'ilap_news_seen';

    // The release that last brought something new into each menu, and the
    // rows inside that are that new. Bumped by hand at a release, like the
    // manifests' version.
    const MENUS = Object.freeze({
        gear: Object.freeze({ since: '1.4.1', rows: Object.freeze(['trail', 'dlc', 'lang']) }),
        ai: Object.freeze({ since: '1.4.1', rows: Object.freeze(['removed', 'max']) }),
    });

    // a > b for dotted versions ('1.10.0' > '1.9.2').
    function newer(a, b) {
        const x = String(a).split('.').map(Number);
        const y = String(b).split('.').map(Number);
        for (let i = 0; i < Math.max(x.length, y.length); i++) {
            const d = (x[i] || 0) - (y[i] || 0);
            if (d) return d > 0;
        }
        return false;
    }

    // The menus with something new, by the stored value.
    function fresh(seen) {
        if (!seen || typeof seen !== 'object') return [];
        return Object.keys(MENUS).filter(m => typeof seen[m] !== 'string' || newer(MENUS[m].since, seen[m]));
    }

    // Every menu as seen, for a fresh install.
    function allSeen() {
        const out = {};
        Object.keys(MENUS).forEach(m => { out[m] = MENUS[m].since; });
        return out;
    }

    // One write at a time in this context, so two menus opened in a row both
    // stay seen. Across contexts a lost update only shows a dot once more.
    // A chain of its own: Firefox's background page loads this file without
    // escape.js (serialChain).
    let chain = Promise.resolve();
    function markSeen(menu) {
        return chain = chain.then(() => new Promise((resolve) => {
            chrome.storage.local.get(KEY, (d) => {
                const seen = d && d[KEY];
                if (chrome.runtime.lastError || !fresh(seen).includes(menu)) { resolve(); return; }
                chrome.storage.local.set({ [KEY]: Object.assign({}, seen, { [menu]: MENUS[menu].since }) }, () => resolve());
            });
        }));
    }

    window.ILAP.News = Object.freeze({ KEY, MENUS, newer, fresh, allSeen, markSeen });
})();
