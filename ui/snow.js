// SPDX-License-Identifier: GPL-3.0-or-later
// Snow: the blue snowflake after the panel's title turns it on and off
// (ilap_snow, off unless true). While it is on, snow falls over the fill of
// the panel and its drawers (popup.css, by #ilap-shell[data-snow]) and over the
// Classic Discovery Queue's window, the widget's launcher wears a snow cap
// (popup.css, by the host's data-ilap-snow), and every swipe's glowing head on
// a store page is a snowflake (styles.css, by html[data-ilap-snow]).
(() => {
    'use strict';

    const KEY = window.ILAP.Settings.KEYS.SNOW;
    const isOn = (v) => v === true;

    // The page's mark for the swipe heads and the Classic Discovery Queue's
    // window, and the widget host's for its launcher's snow cap (markHost). Every frame of
    // the extension sets it, the toolbar popup included, where nothing reads it.
    const marked = [document.documentElement];
    let snowing = false;
    const mark = (on) => {
        snowing = on;
        marked.forEach((el) => el.toggleAttribute('data-ilap-snow', on));
    };
    function markHost(host) {
        marked.push(host);
        host.toggleAttribute('data-ilap-snow', snowing);
    }
    chrome.storage.local.get(KEY, (res) => { if (!chrome.runtime.lastError) mark(isOn(res[KEY])); });
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && changes[KEY]) mark(isOn(changes[KEY].newValue));
    });

    // Wires the title's snowflake in a panel: `root` is the toolbar popup's
    // document or the widget's shadow root.
    function attach(root) {
        const btn = root.getElementById('snow-btn');
        const shell = root.getElementById('ilap-shell');
        if (!btn || !shell) return;
        const show = (on) => {
            btn.setAttribute('aria-pressed', String(on));
            shell.toggleAttribute('data-snow', on);
        };
        // Real clicks only, as the master switch: page script in the widget's
        // open shadow root could otherwise forge one.
        btn.addEventListener('click', (e) => {
            if (!e.isTrusted) return;
            const on = btn.getAttribute('aria-pressed') !== 'true';
            show(on);
            chrome.storage.local.set({ [KEY]: on }, () => void chrome.runtime.lastError);
        });
        chrome.storage.local.get(KEY, (res) => { if (!chrome.runtime.lastError) show(isOn(res[KEY])); });
        chrome.storage.onChanged.addListener((changes, area) => {
            if (area === 'local' && changes[KEY]) show(isOn(changes[KEY].newValue));
        });
        const label = () => btn.setAttribute('aria-label', window.ILAP.t('snow'));
        label();
        window.ILAP.i18n.onLangChange(label);
    }

    window.ILAP_Snow = { attach, markHost };
})();
