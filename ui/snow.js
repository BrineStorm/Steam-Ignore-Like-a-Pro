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
        greet(root);
    }

    // The holiday greeting: the first panel open from Jan 1 to Jan 4, and
    // in the Chinese, Korean and Vietnamese panels from the Lunar New Year for
    // two weeks, shows a happy new year in place of the name and turns the snow
    // on unless the user turned it off. Once a holiday (HOLIDAY_SEEN).
    const SEEN_KEY = window.ILAP.Settings.KEYS.HOLIDAY_SEEN;
    const LANG_KEY = window.ILAP.Settings.KEYS.LANG;
    const LUNAR_LANGS = ['zh-CN', 'zh-TW', 'ko', 'vi'];
    // The Lunar New Year's day as [month, day]. Intl's Chinese calendar is a
    // day off in 2027 and 2030. Past the last year there is no lunar greeting.
    const LUNAR_DAY = {
        2027: [2, 6], 2028: [1, 26], 2029: [2, 13], 2030: [2, 3], 2031: [1, 23],
        2032: [2, 11], 2033: [1, 31], 2034: [2, 19], 2035: [2, 8], 2036: [1, 28],
    };
    const DAY_MS = 864e5;
    const NY_DAYS = 4;
    const LUNAR_DAYS = 14;
    function holiday(now, lang) {
        const y = now.getFullYear();
        const at = (id, m, d, days) => {
            const start = new Date(y, m - 1, d).getTime();
            return now >= start && now < start + days * DAY_MS ? { id, start } : null;
        };
        const lunar = LUNAR_DAY[y];
        return at('ny-' + y, 1, 1, NY_DAYS)
            || (lunar && LUNAR_LANGS.includes(lang) ? at('lunar-' + y, lunar[0], lunar[1], LUNAR_DAYS) : null);
    }

    // The roll: the name, the greeting and the thanks on a wheel, as on a
    // combination lock. The name turns to the greeting after half a second,
    // each line then shows 3s, and after two rounds the greeting stays.
    const FIRST_MS = 500;
    const SHOW_MS = 3000;
    const ROLLS = 7; // 1, 2, 0, 1, 2, 0, 1: ends on the greeting
    // A line too long for the header gets a smaller font, down to 11px on one
    // line, then two even lines in the header's height, from 13px down to 9px.
    const MIN_PX = 11;
    const MIN_WRAP_PX = 9;
    const GAP = 8; // before the master switch

    function greet(root) {
        const title = root.getElementById('ilap-title');
        if (!title) return;
        chrome.storage.local.get([SEEN_KEY, KEY, LANG_KEY], (res) => {
            if (chrome.runtime.lastError) return;
            const h = holiday(new Date(), res[LANG_KEY]);
            const seen = res[SEEN_KEY];
            if (!h || seen === h.id) return;
            // Installed during this holiday: marked, not greeted.
            if (typeof seen === 'number' && seen >= h.start) {
                chrome.storage.local.set({ [SEEN_KEY]: h.id }, () => void chrome.runtime.lastError);
                return;
            }
            const set = { [SEEN_KEY]: h.id };
            if (res[KEY] !== false) set[KEY] = true;
            chrome.storage.local.set(set, () => void chrome.runtime.lastError);
            roll(title);
        });
    }

    // The name stays in #ilap-title, hidden, for the master switch's
    // aria-labelledby. The wheel shows in its place for this open.
    function roll(title) {
        const head = title.closest('h3');
        const wrapper = title.closest('.header-title-wrapper');
        const toggle = head.querySelector('.switch');
        const reel = document.createElement('span');
        reel.id = 'ilap-greeting';
        reel.className = 'ilap-reel';
        const lines = [0, 1, 2].map(() => reel.appendChild(document.createElement('span')));
        const widths = [];
        let at = 0;
        const show = (i) => {
            lines.forEach((l, j) => l.setAttribute('aria-hidden', String(j !== i)));
            reel.style.width = widths[i] + 'px';
        };
        // Synchronous, so the header is drawn once, every line already fitted.
        const fit = () => {
            if (!head.clientWidth) return;
            reel.style.transition = 'none';
            reel.style.width = '0px';
            reel.style.height = wrapper.clientHeight + 'px';
            const room = toggle.getBoundingClientRect().left - wrapper.getBoundingClientRect().right - GAP;
            lines.forEach((l, i) => {
                l.style.cssText = '';
                let px = parseFloat(getComputedStyle(l).fontSize);
                while (px > MIN_PX && l.scrollWidth > room) l.style.fontSize = (px -= 0.5) + 'px';
                if (l.scrollWidth > room) {
                    l.style.whiteSpace = 'normal';
                    l.style.textWrap = 'balance';
                    l.style.lineHeight = '1.1';
                    l.style.width = room + 'px';
                    px = 13;
                    do l.style.fontSize = px + 'px';
                    while (l.scrollHeight > reel.clientHeight && (px -= 0.5) >= MIN_WRAP_PX);
                }
                // The widest of its lines, so the snowflake follows the text.
                const text = document.createRange();
                text.selectNodeContents(l);
                widths[i] = Math.min(text.getBoundingClientRect().width, room);
            });
            show(at);
            void reel.offsetWidth;
            reel.style.transition = '';
        };
        const say = () => {
            lines[0].textContent = title.textContent;
            lines[1].textContent = window.ILAP.t('happy_new_year');
            lines[2].textContent = window.ILAP.t('holiday_thanks');
            fit();
        };
        const step = () => {
            const from = lines[at];
            at = (at + 1) % lines.length;
            const to = lines[at];
            // From below, without a roll back from above.
            to.classList.remove('roll', 'gone');
            void to.offsetWidth;
            to.classList.add('roll', 'on');
            from.classList.remove('on');
            from.classList.add('roll', 'gone');
            show(at);
        };
        let started = false;
        const start = () => {
            if (started || !head.clientWidth) return;
            started = true;
            let n = 0;
            const next = () => { step(); if (++n < ROLLS) setTimeout(next, SHOW_MS); };
            setTimeout(next, FIRST_MS);
        };
        lines[0].classList.add('on');
        title.hidden = true;
        title.parentElement.classList.add('greeting');
        title.before(reel);
        say();
        start();
        window.ILAP.i18n.onLangChange(say);
        // The widget's panel has no width until it opens.
        new ResizeObserver(() => { fit(); start(); }).observe(head);
    }

    window.ILAP_Snow = { attach, markHost };
})();
