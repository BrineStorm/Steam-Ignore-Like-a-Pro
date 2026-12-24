// SPDX-License-Identifier: GPL-3.0-or-later
(function() {
    'use strict';

    // On a DLC's store page and on a bundle's: the curator's "Add to
    // ignore queue" button (curator/button-style.js) with its menu (curator/menu.js),
    // so the user ignores the lot from where they are. Its rows (curator/picks.js)
    // on a DLC's page: the game's DLCs, the same less those kept as Played
    // Elsewhere, the DLCs and the game. On a bundle's: the whole bundle, with or
    // without those kept as Played Elsewhere. A pick reads the apps from Steam and
    // stages one job (Store.stageBundle), one per DLC's game or bundle. Login- and
    // master-gated like the curator button. The DLC follow switch (src/dlc.js)
    // has no say here: a pick is the user's own.

    window.ILAP = window.ILAP || {};
    window.ILAP.ManualIgnore = window.ILAP.ManualIgnore || {};

    const C = window.ILAP.Curator;
    const Picks = C.Picks;

    // The <h2> right before the bundle's list of games, or null.
    function itemsHeading(doc) {
        const list = doc.querySelector('.bundle_package_item');
        let el = list && list.previousElementSibling;
        while (el && el.tagName !== 'H2') el = el.previousElementSibling;
        return el;
    }

    // The page's own: { kind, id, menu, mount(wrap), name } for a bundle, plus
    // { dlc, game } for a DLC (`id` its game), or null. A package's page (/sub/)
    // has none: one goes there to buy.
    function pageTarget(doc, path) {
        const clean = window.ILAP.Sanitizer.sanitizeName;
        const b = path.match(/^\/(bundle)\/(\d+)/);
        if (b) {
            // At the right of "Items included", the heading over the games.
            const head = itemsHeading(doc);
            if (!head) return null;
            const h = doc.querySelector('.page_title_area .pageheader');
            return {
                kind: b[1], id: b[2], menu: 'bundle', name: clean(h ? h.textContent.trim() : ''),
                mount: (wrap) => { head.classList.add('ilap-pack-head'); head.appendChild(wrap); },
            };
        }
        const a = path.match(/^\/app\/(\d+)/);
        const link = a && doc.querySelector('.game_area_dlc_bubble a[href*="/app/"]');
        const g = link && (link.getAttribute('href') || '').match(/\/app\/(\d+)/);
        const site = doc.querySelector('.apphub_OtherSiteInfo');
        // After "BUNDLE (?)" in the title of the first bundle on sale with the
        // DLC, else before Community Hub.
        const box = doc.querySelector('.game_area_purchase_game_wrapper[data-ds-bundleid] h2.title');
        if (!g || g[1] === a[1] || !(box || site)) return null;
        return {
            kind: 'dlcs', id: g[1], menu: 'dlcs', dlc: a[1], game: g[1], name: clean(link.textContent.trim()),
            mount: box
                ? (wrap) => { wrap.classList.add('ilap-pack-in-title'); box.appendChild(wrap); }
                : (wrap) => site.insertBefore(wrap, site.firstChild),
        };
    }

    // The apps a pick stages: [{ appid, name }], or null when Steam did not say.
    //   dlcTable()       → Promise<data/dlc.json>  (Dlc.load)
    //   fetchDlcs(game)  → Promise<appid[] | null> (SteamNet.fetchAppDlcs, paced)
    //   fetchBundle(ref) → Promise<{ name, apps } | null> (MI.fetchBundle)
    // A game's DLCs are the shipped table's and Steam's, both: either may know
    // one the other lacks. With neither, the page's DLC alone is no "all DLC".
    async function appsOf(target, value, deps) {
        if (target.menu === 'bundle') {
            const got = await deps.fetchBundle({ kind: target.kind, id: target.id });
            return got && got.apps.length ? got.apps : null;
        }
        const [table, live] = await Promise.all([
            deps.dlcTable().catch(() => ({})),
            deps.fetchDlcs(target.game).catch(() => null),
        ]);
        const shipped = Object.prototype.hasOwnProperty.call(table, target.game) ? table[target.game].map(String) : [];
        if (!live && !shipped.length) return null;
        const ids = new Set([target.dlc].concat(shipped, live || []));
        const apps = Array.from(ids, appid => ({ appid, name: '' }));
        return Picks.PICKS[value].game ? [{ appid: target.game, name: target.name }].concat(apps) : apps;
    }

    // The job a page's button stands for: its curatorId's.
    const jobKey = (target) => target.kind + '_' + target.id;

    function createPackButton({ target, t, esc, Store, Lease, Menu, ButtonStyle, toast, read, noteName }) {
        const filters = {
            FILTERS: Picks.MENUS[target.menu],
            // One job per DLC's game or bundle: while it waits, every other row is locked.
            filterToAdd: (types) => types.size === 0,
            colorStyle: Picks.colorStyle,
        };
        const addKey = target.menu === 'bundle' ? 'pack_add_bundle' : 'pack_add_dlcs';
        const addedKey = 'pack_added_state';
        const menuKit = Menu({ t, esc, filters });
        const BTN_ID = ButtonStyle.BTN_ID;
        const ICON_URL = chrome.runtime.getURL('assets/icons/icon48.png');
        const key = jobKey(target);
        let busy = false;
        let queuedJob = null;

        function build() {
            const wrap = document.createElement('span');
            wrap.className = 'ilap-curator-ctl ilap-pack-ctl';
            // eslint-disable-next-line no-unsanitized/property -- our markup, its text through escapeHTML
            wrap.innerHTML = menuKit.buttonHtml(BTN_ID, ICON_URL, t(addKey));
            // Shown with the queue's state, once the first sync has it.
            wrap.style.visibility = 'hidden';
            target.mount(wrap);
            return { wrap, btn: wrap.querySelector('#' + BTN_ID) };
        }

        async function pick(value, btn) {
            if (busy || !Picks.pickOf(value)) return;
            busy = true;
            try {
                const apps = await read(target, value);
                if (!apps) {
                    toast(target.menu === 'bundle' ? 'bundle_unreadable' : 'pick_dlcs_unreadable');
                    return;
                }
                const pickSpec = Picks.PICKS[value];
                const outcome = await Store.stageBundle({
                    kind: target.kind, id: target.id, name: target.name, apps, reason: 0,
                    pick: value, recolor: pickSpec.recolor, follow: target.menu === 'bundle',
                });
                if (outcome.kind === 'added') {
                    menuKit.flash(btn);
                    toast('bundle_queued', { name: target.name, n: apps.length }, btn);
                    if (target.menu === 'bundle') await noteName(key, target.name);
                } else if (outcome.kind === 'full') {
                    toast('bundle_queue_full');
                } else if (outcome.kind === 'queued' && target.menu === 'bundle') {
                    toast('bundle_already_queued');
                } else if (outcome.kind === 'empty') {
                    toast(target.menu === 'bundle' ? 'bundle_unreadable' : 'pick_dlcs_unreadable');
                }
            } finally {
                busy = false;
            }
        }

        // The button's name and marks and the menu's rows, from the queue and
        // the job's drain lease.
        function wireSync(btn, menu, draw, signal) {
            let lock = null;
            // The row of the job that runs now: none while paused or under
            // another job's lock ('' for a job a swipe staged, or an old lock).
            const runningPick = () => {
                if (!queuedJob || !lock || queuedJob.status === 'paused' || queuedJob.status === 'enumerating') return null;
                if (lock.jobId && lock.jobId !== queuedJob.id) return null;
                return Picks.pickOf(queuedJob.pick) ? queuedJob.pick : '';
            };
            const sync = () => chrome.storage.local.get([Store.QUEUE_KEY], (res) => {
                if (signal.aborted) return;
                btn.parentElement.style.visibility = '';
                const q = Array.isArray(res && res[Store.QUEUE_KEY]) ? res[Store.QUEUE_KEY] : [];
                queuedJob = q.find(j => j && j.curatorId === key) || null;
                const picked = queuedJob && Picks.pickOf(queuedJob.pick) ? queuedJob.pick : null;
                menuKit.name(btn, t(queuedJob ? addedKey : addKey));
                menuKit.mark(btn, menu, !!queuedJob, runningPick());
                // A job a swipe staged on the bundle has no row: every row is locked.
                draw(new Set(picked ? [picked] : []), new Set(queuedJob ? ['queued'] : []), 0);
                if (menu.classList.contains('open')) menuKit.place(btn, menu);
            });
            sync();
            menuKit.watchLock(Lease.LOCK_PREFIX + key, signal, (l) => {
                lock = l;
                menuKit.mark(btn, menu, !!queuedJob, runningPick());
            });
            const onChanged = (changes, area) => {
                if (area === 'local' && changes[Store.QUEUE_KEY]) sync();
            };
            chrome.storage.onChanged.addListener(onChanged);
            window.ILAP.i18n.onLangChange(sync);
            signal.addEventListener('abort', () => {
                chrome.storage.onChanged.removeListener(onChanged);
                window.ILAP.i18n.offLangChange(sync);
            }, { once: true });
        }

        let handle = null;
        function inject() {
            if (handle || document.getElementById(BTN_ID)) return;
            ButtonStyle.inject();
            const { wrap, btn } = build();
            const { menu, render } = menuKit.build();
            const ac = new AbortController();
            let last = null;
            const draw = (...args) => {
                last = args;
                if (menuKit.isShown(menu)) render(...args);
            };
            const warn = (e) => console.warn('[ILAP] page button:', e);
            menuKit.wire({
                wrap, btn, menu, signal: ac.signal,
                redraw: () => { if (last) render(...last); },
                onPick: (value) => { pick(value, btn).catch(warn); },
                onRemove: (value) => {
                    if (queuedJob && queuedJob.pick === value) Store.removeJob(queuedJob.id).catch(warn);
                },
            });
            wireSync(btn, menu, draw, ac.signal);
            handle = { wrap, menu, ac };
        }
        function remove() {
            if (!handle) return;
            handle.ac.abort();
            handle.wrap.remove();
            handle.menu.remove();
            ButtonStyle.remove();
            handle = null;
        }
        return { inject, remove };
    }

    function boot() {
        const target = pageTarget(document, location.pathname);
        if (!target) return;
        const t = window.ILAP.t;
        const MI = window.ILAP.ManualIgnore;
        const net = window.ILAP.SteamNet;
        const ctl = createPackButton({
            target, t,
            esc: window.ILAP.Sanitizer.escapeHTML,
            Store: C.Store,
            Lease: C.Lease,
            Menu: C.createButtonMenu,
            ButtonStyle: C.ButtonStyle,
            // `from`: the page's button, when a job went into the queue.
            toast: (msgKey, params, from) => window.ILAP.showToast(t(msgKey, params), 4500,
                from ? { queued: { from } } : undefined),
            read: (tg, value) => appsOf(tg, value, {
                dlcTable: () => window.ILAP.Dlc.load(),
                fetchDlcs: async (game) => {
                    await window.ILAP.IgnoreGate.paceRead();
                    return net.fetchAppDlcs(game,
                        { onRateLimited: (ms) => window.ILAP.IgnoreGate.reportRateLimited(ms) });
                },
                fetchBundle: (ref) => MI.fetchBundle(ref),
            }),
            noteName: (id, name) => C.DoneMarks.noteListName(id, name),
        });
        let loggedIn = false;
        let masterOn = null;
        const apply = () => (loggedIn && masterOn === true ? ctl.inject() : ctl.remove());
        window.ILAP.SteamAuth.resolveLogin().then((ok) => { loggedIn = !!ok; apply(); });
        const setMaster = (on) => { masterOn = on; apply(); };
        window.ILAP.MasterSwitch.watch({ onInit: setMaster, onChange: setMaster });
    }

    window.ILAP.ManualIgnore.PackButton = Object.freeze({ pageTarget, appsOf, jobKey });

    if (typeof document !== 'undefined' && typeof location !== 'undefined' && window.ILAP.SteamAuth) {
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
        else boot();
    }
})();
