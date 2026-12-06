// SPDX-License-Identifier: GPL-3.0-or-later
//
// The blue dot on a menu an update brought something new into (the gear, the
// AI tab) and on the new rows inside it (src/news.js has the table). Opening
// the menu writes it seen. Its dots stay up while it is open and go once it
// shuts, as the lists button's dot does. The rows' dots stay drawn while the
// menu slides or shrinks shut and are dropped at the next paint.
(function () {
    'use strict';

    // Where each menu and row shows its dot.
    const MENU_EL = { gear: '#settings-btn', ai: '#tab-ai' };
    const ROW_EL = {
        trail: '#trail-label',
        dlc: '#dlc-follow-label',
        lang: '#set-tab-lang',
        removed: '.ai-check-name[data-box="removed"]',
        max: '.ai-level-tick[data-level="4"] .ai-level-name',
    };

    function create(root) {
        const News = window.ILAP.News;
        let seen = null;
        const stay = new Set();
        const lit = (m) => stay.has(m) || News.fresh(seen).includes(m);

        // The pane rebuilds its rows (the AI tab on a language switch, the
        // settings screen as it fills), so each rebuild paints again.
        // `rows === false`: the menu buttons only.
        function paint(rows) {
            Object.keys(News.MENUS).forEach((m) => {
                const on = lit(m);
                const btn = root.querySelector(MENU_EL[m]);
                if (btn) btn.classList.toggle('has-news', on);
                if (rows !== false) News.MENUS[m].rows.forEach((r) => {
                    // The third box is on HIGH's pane and on MAX's.
                    root.querySelectorAll(ROW_EL[r]).forEach((el) => el.classList.toggle('news', on));
                });
            });
        }

        return {
            paint: () => paint(),
            render(value) { seen = value; paint(); },
            open(m) {
                if (News.fresh(seen).includes(m)) {
                    stay.add(m);
                    // A failed write leaves the dot for the next open.
                    Promise.resolve(News.markSeen(m)).catch((e) => console.warn('[ILAP] news not marked seen:', e));
                }
                paint();
            },
            close(m) { if (stay.delete(m)) paint(false); },
            // The widget's panel was hidden: every menu in it counts as shut.
            closeAll() { if (stay.size) { stay.clear(); paint(); } },
        };
    }

    window.ILAP_News = { create };
})();
