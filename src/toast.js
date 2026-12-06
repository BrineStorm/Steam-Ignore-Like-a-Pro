// SPDX-License-Identifier: GPL-3.0-or-later
(function() {
    'use strict';

    // The bottom-right push card, shared by the two fire-and-forget notifiers:
    // the curator page button (job added / queue full / enumerate
    // error) and Manual Ignore (the MI queue is stuck at its cap). It slides in,
    // then fades out on its own. A card for a job that went into the ignore
    // queue (opts.queued) is the one that takes a click: it opens the queue.
    //
    // EQ/DQ deliberately keep their own toasts: those are interactive surfaces
    // (Run/Disable buttons, live mode badge, mount/unmount against
    // Steam's DOM) that happen to look like cards. Sharing this one would mean
    // rewriting them, not de-duplicating them. The widget's sign-in push
    // (`.ilap-push`, src/widget/main.js) is the same call: it looks like this
    // card but lives inside the widget's shadow root and is click-dismissable.
    //
    // Two entry points, because the safe one has to be the one you reach for by
    // default. showToast(TEXT) escapes for you and is what every plain-string
    // caller wants; showToastHtml(HTML) renders markup and is for the single
    // caller that needs it (the curator toast bolds the filter name). The split
    // exists so this sink's safety stops depending on three separate modules all
    // remembering to escape before they call in.

    const STYLE_ID = 'ilap-toast-style';
    const ICON_URL = chrome.runtime.getURL('assets/icons/icon48.png');
    const DEFAULT_MS = 3100;

    function ensureStyle() {
        if (document.getElementById(STYLE_ID)) return;
        const style = document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = `
            .ilap-toast {
                position: fixed; right: 20px; bottom: 20px; z-index: 2147483000;
                display: flex; align-items: center; gap: 10px; max-width: 320px;
                background: #16202d; color: #fff; border: 1px solid #45A1FA; border-left: 3px solid #45A1FA;
                border-radius: 8px; padding: 12px 15px; box-shadow: 0 8px 24px rgba(0,0,0,.6);
                font: 600 13px "Motiva Sans", Arial, sans-serif; line-height: 1.4;
                transform: translateY(16px); opacity: 0;
                transition: transform .3s cubic-bezier(.2,.9,.3,1), opacity .3s ease;
            }
            .ilap-toast.show { transform: translateY(0); opacity: 1; }
            .ilap-toast img { width: 22px; height: 22px; border-radius: 4px; display: block; flex-shrink: 0; }
            /* A card that asks for something blinks its frame three times once it is in. */
            @keyframes ilap-toast-blink {
                50% { border-color: #9fd3ff; box-shadow: 0 0 0 3px rgba(69,161,250,.45), 0 0 18px rgba(69,161,250,.7), 0 8px 24px rgba(0,0,0,.6); }
            }
            .ilap-toast.blink { animation: ilap-toast-blink .7s ease-in-out .3s 3; }
            @media (prefers-reduced-motion: reduce) {
                .ilap-toast.blink { animation: none; box-shadow: 0 0 0 3px rgba(69,161,250,.45), 0 8px 24px rgba(0,0,0,.6); }
            }
            /* A job went into the ignore queue: a click on the card opens it. */
            .ilap-toast.queued { border: 1px solid transparent; cursor: pointer; }
            .ilap-toast.queued:hover { background: #1b2b3d; }
            .ilap-toast.queued:focus-visible { outline: 2px solid #9fd3ff; outline-offset: 2px; }
            .ilap-toast-hint { display: block; margin-top: 3px; font-weight: 400; font-size: 12px; color: #9fd3ff; }
            /* The card's pulse as the flown copy goes into its icon. */
            @keyframes ilap-toast-hit {
                40% { transform: scale(1.04); box-shadow: 0 0 0 3px rgba(69,161,250,.45), 0 0 18px rgba(69,161,250,.7), 0 8px 24px rgba(0,0,0,.6); }
            }
            .ilap-toast.hit { animation: ilap-toast-hit .35s ease-out 1; }
            /* What flies into the card: a copy of the capsule, or a blank of the button. */
            .ilap-fly {
                position: fixed; left: 0; top: 0; z-index: 2147483001; pointer-events: none; transform-origin: 0 0;
                box-sizing: border-box; object-fit: cover; background: #1a2735; border: 1px solid #45A1FA; border-radius: 4px;
                box-shadow: 0 0 14px rgba(69,161,250,.6), 0 6px 18px rgba(0,0,0,.6);
            }
            /* The dashed line running round a card that wants a look (marchingAnts). */
            .ilap-ants {
                position: absolute; left: -1px; top: -1px; width: calc(100% + 2px); height: calc(100% + 2px);
                overflow: visible; pointer-events: none;
            }
            .ilap-ants rect {
                x: 1px; y: 1px; width: calc(100% - 2px); height: calc(100% - 2px);
                fill: none; stroke: #45A1FA; stroke-width: 2; stroke-dasharray: 7 5;
                animation: ilap-ants .6s linear infinite;
            }
            @keyframes ilap-ants { to { stroke-dashoffset: -12; } }
            @media (prefers-reduced-motion: reduce) {
                .ilap-ants rect { animation: none; }
                .ilap-toast.hit { animation: none; }
            }
        `;
        (document.head || document.documentElement).appendChild(style);
    }

    // A dashed line running round `el` (its border box, corners of `radius`
    // px), to draw the eye. `el` is positioned and its 1px border transparent,
    // the line goes over it. Reduced motion: the dashes stand still.
    function marchingAnts(el, radius) {
        ensureStyle();
        const NS = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(NS, 'svg');
        svg.setAttribute('class', 'ilap-ants');
        svg.setAttribute('aria-hidden', 'true');
        const rect = document.createElementNS(NS, 'rect');
        rect.setAttribute('rx', String(radius));
        svg.appendChild(rect);
        el.appendChild(svg);
        return svg;
    }

    // A copy of `from` (an <img> on the page, or a blank of an element's size)
    // flies into `to` and shrinks to its size, then
    // `landed()` runs. Reduced motion: no flight, `landed()` at once.
    const FLY_MS = 650, FLY_STEPS = 16;
    function flyInto(from, to, landed) {
        const img = from.tagName === 'IMG' ? from : null;
        const box = from.getBoundingClientRect();
        if (!box.width || !box.height || !to.width || !to.height || !document.body.animate
            || window.matchMedia('(prefers-reduced-motion: reduce)').matches) { landed(); return; }
        const src = img ? (img.currentSrc || img.src) : '';
        const fly = document.createElement(src ? 'img' : 'div');
        fly.className = 'ilap-fly';
        if (src) { fly.src = src; fly.alt = ''; }
        Object.assign(fly.style, { width: box.width + 'px', height: box.height + 'px' });
        // Across first, then down (or up) to the card.
        const x0 = box.left + box.width / 2, y0 = box.top + box.height / 2;
        const x2 = to.left + to.width / 2, y2 = to.top + to.height / 2;
        const k = Math.min(to.width / box.width, to.height / box.height);
        const frames = [];
        for (let i = 0; i <= FLY_STEPS; i++) {
            const p = i / FLY_STEPS, e = p * p * (3 - 2 * p), q = 1 - e;
            const x = q * q * x0 + 2 * q * e * x2 + e * e * x2;
            const y = q * q * y0 + 2 * q * e * y0 + e * e * y2;
            const sc = 1 + (k - 1) * e;
            frames.push({
                transform: `translate(${x - box.width * sc / 2}px, ${y - box.height * sc / 2}px) scale(${sc})`,
                opacity: p < 0.85 ? 1 : (1 - p) / 0.15,
            });
        }
        document.body.appendChild(fly);
        fly.animate(frames, { duration: FLY_MS, easing: 'linear', fill: 'both' }).onfinish = () => {
            fly.remove();
            landed();
        };
    }

    // The ignore queue, on a click on a queued card: the on-page widget's
    // panel opens with it (src/widget/main.js). With the toolbar surface the
    // service worker opens the toolbar popup on it (src/queue-opener.js).
    // Firefox opens no popup without a click on the toolbar, so there the card
    // only goes. canOpenQueue says how, '' for not at all, for the card's hint.
    const FIREFOX = /Firefox\//.test(navigator.userAgent);
    function canOpenQueue() {
        const Widget = window.ILAP.Widget;
        const how = Widget ? Widget.queueOpener() : '';
        return how === 'popup' && FIREFOX ? '' : how;
    }
    function openQueue(how) {
        if (how === 'widget') { window.ILAP.Widget.openQueue(); return; }
        if (how !== 'popup') return;
        try {
            chrome.runtime.sendMessage({ type: OPEN_QUEUE_MSG }, () => void chrome.runtime.lastError);
        } catch (e) { /* the extension was updated under this page */ }
    }
    const OPEN_QUEUE_MSG = 'ilap_open_queue';
    const QUEUED_MS = 6000;
    const realClick = (e) => e.isTrusted && (e.type === 'click' || e.key === 'Enter' || e.key === ' ');

    // The card up now, for the next one to take its place: two in the same
    // corner would lie one over the other.
    let current = null;

    // Returns hide(), for a caller whose news is taken back before it fades.
    // opts.blink: the card asks for something (a second bundle swipe), its frame blinks.
    // opts.queued: a job went into the ignore queue. The card stays at least
    // QUEUED_MS and while the pointer is on it, a dashed line runs round it,
    // and a click on it opens the queue where it can. `opts.queued.from`: the
    // element whose copy flies into the card's icon (flyInto).
    function showToastHtml(html, duration, opts) {
        ensureStyle();
        const queued = opts && opts.queued;
        const how = queued ? canOpenQueue() : '';
        const toast = document.createElement('div');
        toast.className = 'ilap-toast' + (opts && opts.blink ? ' blink' : '') + (queued ? ' queued' : '');
        const hint = how ? `<small class="ilap-toast-hint">${window.ILAP.Sanitizer.escapeHTML(window.ILAP.t('toast_open_queue'))}</small>` : '';
        toast.innerHTML = `<img src="${ICON_URL}" alt=""><span>${html}${hint}</span>`;
        // The Classic queue's card (explore-queue/ui.js) has the same corner,
        // and its Run button stays reachable: this one stands above it.
        const card = document.getElementById('ilap-toast');
        if (card) toast.style.bottom = `${30 + card.getBoundingClientRect().height}px`;
        if (current) current();
        document.body.appendChild(toast);
        requestAnimationFrame(() => requestAnimationFrame(() => toast.classList.add('show')));
        let gone = false;
        let timer = null;
        const hide = () => {
            if (gone) return;
            gone = true;
            clearTimeout(timer);
            if (current === hide) current = null;
            toast.classList.remove('show');
            setTimeout(() => toast.remove(), 350);
        };
        current = hide;
        const ms = queued ? Math.max(duration || 0, QUEUED_MS) : (duration || DEFAULT_MS);
        timer = setTimeout(hide, ms);
        if (queued) {
            marchingAnts(toast, 8);
            if (how) toast.setAttribute('role', 'button');
            toast.tabIndex = 0;
            const act = (e) => {
                if (!realClick(e)) return;
                e.preventDefault();
                hide();
                openQueue(how);
            };
            toast.addEventListener('click', act);
            toast.addEventListener('keydown', act);
            toast.addEventListener('mouseenter', () => clearTimeout(timer));
            toast.addEventListener('mouseleave', () => {
                clearTimeout(timer);
                if (!gone) timer = setTimeout(hide, 2000);
            });
            const icon = toast.querySelector('img');
            if (queued.from && queued.from.isConnected) {
                // Into the icon where the card stands once it is in (offsets
                // leave out the slide's transform).
                const to = {
                    left: toast.offsetLeft + icon.offsetLeft, top: toast.offsetTop + icon.offsetTop,
                    width: icon.offsetWidth, height: icon.offsetHeight,
                };
                flyInto(queued.from, to, () => {
                    toast.classList.remove('hit');
                    void toast.offsetWidth;
                    toast.classList.add('hit');
                });
            }
        }
        return hide;
    }

    // The default: a plain string, escaped here so no caller has to remember.
    function showToast(text, duration, opts) {
        return showToastHtml(window.ILAP.Sanitizer.escapeHTML(text), duration, opts);
    }

    window.ILAP = window.ILAP || {};
    window.ILAP.showToast = showToast;
    window.ILAP.showToastHtml = showToastHtml;
    window.ILAP.marchingAnts = marchingAnts;

})();
