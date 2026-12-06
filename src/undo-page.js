// SPDX-License-Identifier: GPL-3.0-or-later
(function() {
    'use strict';

    // On Steam's ignored-products page (/account/notinterested/): the popup's
    // undo button (⟲) and its droplist at the right of "Your ignored products",
    // Games only. The button, the menu and their workings are the popup's own
    // (ui/popup_markup.js, ui/popup_undo.js): the nodes are cut from the popup's
    // markup, so the two never drift. The Creators pane stays hidden (no
    // creators are handed in). The queue is not on this page, so a staged
    // rollback says so in a toast. Login- and master-gated like the curator button.

    const t = window.ILAP.t;
    const Log = window.ILAP.IgnoreLog;
    const Store = window.ILAP.Curator.Store;

    const HOST_ID = 'ilap-undo-page';
    // The popup panel's inner width: the menu is as wide as it is there.
    const MENU_W = 288;

    // The host sits in Steam's <h2>, whose inherited type (caps, spacing, colour)
    // would leak into the shadow tree: reset here, the font itself is popup.css's :host.
    const CSS = `
        :host {
            position: relative; z-index: 1000; display: inline-flex; flex: none; margin-left: 12px;
            text-transform: none; letter-spacing: normal; line-height: normal; font-weight: 400;
            color: var(--text); text-align: left; white-space: normal;
        }
        .ilap-undo-anchor { position: relative; display: inline-flex; }
        #undo-btn { margin-right: 0; }
        .undo-menu { left: auto; right: 0; width: ${MENU_W}px; }
        .ilap-undo-anchor:has(.undo-menu.open) .undo-tip { display: none; }
    `;

    // The <h2> right before the list of ignored products, or null.
    function listHeading(doc) {
        const list = doc.querySelector('.ignored_apps');
        let el = list && list.previousElementSibling;
        while (el && el.tagName !== 'H2') el = el.previousElementSibling;
        return el;
    }

    function build() {
        const host = document.createElement('span');
        host.id = HOST_ID;
        // Open, as the widget's (src/widget/main.js has the why): Go refuses
        // a synthetic click either way.
        const shadow = host.attachShadow({ mode: 'open' });
        const sheet = document.createElement('link');
        sheet.rel = 'stylesheet';
        sheet.href = chrome.runtime.getURL('ui/popup.css');
        const style = document.createElement('style');
        style.textContent = CSS;
        const tpl = document.createElement('template');
        tpl.innerHTML = window.ILAP_PopupMarkup;
        const anchor = document.createElement('div');
        anchor.className = 'ilap-undo-anchor';
        for (const sel of ['.undo-btn-wrap', '#undo-tip', '#undo-menu']) anchor.appendChild(tpl.content.querySelector(sel));
        shadow.append(sheet, style, anchor);
        window.ILAP.i18n.applyDom(shadow);

        const service = new window.ILAP.UndoService({ store: Store, log: Log, maxJobs: Store.MAX_JOBS });
        const undo = window.ILAP_Undo.create(shadow, service, {
            log: { getLog: Log.getLog, undoableCount: Log.undoableCount },
            showQueue: () => window.ILAP.showToast(t('curator_toast_added', { type: t('undo_job_name') })),
        });
        return { host, shadow, undo };
    }

    function boot() {
        if (!location.pathname.startsWith('/account/notinterested')) return;
        const head = listHeading(document);
        if (!head) return;

        let ui = null;
        let loggedIn = false;
        let masterOn = null;
        let timer = null;
        const render = () => {
            if (!ui || !ui.host.isConnected) return;
            Log.getLog().then((log) => ui.undo.render(log, new Map()))
                .catch((e) => console.warn('[ILAP] undo log read failed:', e));
        };
        // The heading lays out as a row while the button is in it.
        const headStyle = head.getAttribute('style');
        const apply = () => {
            if (loggedIn && masterOn === true) {
                if (!ui) ui = build();
                if (ui.host.isConnected) return;
                head.style.display = 'flex';
                head.style.alignItems = 'center';
                head.style.justifyContent = 'space-between';
                head.appendChild(ui.host);
                render();
            } else if (ui && ui.host.isConnected) {
                ui.host.remove();
                if (headStyle === null) head.removeAttribute('style');
                else head.setAttribute('style', headStyle);
            }
        };

        // Mid-drain the log changes 1-3 times a second: one re-read a second.
        chrome.storage.onChanged.addListener((changes, area) => {
            if (area !== 'local' || timer || !Object.keys(changes).some(Log.isLogKey)) return;
            timer = setTimeout(() => { timer = null; render(); }, 1000);
        });
        window.ILAP.i18n.onLangChange(() => {
            if (!ui) return;
            window.ILAP.i18n.applyDom(ui.shadow);
            render();
        });

        window.ILAP.SteamAuth.resolveLogin().then((ok) => { loggedIn = !!ok; apply(); });
        const setMaster = (on) => { masterOn = on; apply(); };
        window.ILAP.MasterSwitch.watch({ onInit: setMaster, onChange: setMaster });
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();
})();
