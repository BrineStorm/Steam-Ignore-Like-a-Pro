// The app icon turns while the ignore queue has work: a job that is not paused,
// with the extension on and the background drain not halted. The browser's toolbar icon cannot animate, so this is
// the icons we draw: the panel's header, the widget's launcher and the toolbar
// popup's stub. The turn is a strip of frames (assets/icons/icon-spin.webp)
// shown one at a time. A stop lets the turn end, so the die comes back to the icon's pose
// before the still icon returns. No turning under reduced motion. A hidden icon
// (a stashed launcher, a closed panel) keeps its place in the turn but is not
// redrawn.
//
// The strip is cut into one picture per frame, and the img shows them in turn.
// Each frame then fills the img's box whole. A strip slid by object-position
// put every other frame half a device pixel lower at a 125% screen scale (a
// 30 px icon is 37.5 device pixels), and the die shook. Data URLs, since a
// blob URL made by a content script may not load in the store's page.
(() => {
    'use strict';

    const STILL = chrome.runtime.getURL('assets/icons/icon128.png');
    const STRIP = chrome.runtime.getURL('assets/icons/icon-spin.webp');
    const FRAMES = 120, SIZE = 96, TURN_MS = 6000;
    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const reduceMotion = () => motionQuery.matches;
    const VISIBLE = { opacityProperty: true, visibilityProperty: true, checkOpacity: true, checkVisibilityCSS: true };
    const shown = (img) => img.isConnected && (!img.checkVisibility || img.checkVisibility(VISIBLE));

    const spins = new Map(); // img → { t0, ms, shown, until } while it turns, or null
    const turns = new Map(); // img → ms per turn, when it differs from TURN_MS
    let busy = false;
    let frames = null; // the frames, cut and decoded once: decoded, so a switch shows at once
    let raf = 0;

    const busyOf = (queue, master, halted) => window.ILAP.Settings.isOn(master) && !halted
        && Array.isArray(queue) && queue.some((j) => j && j.status !== 'paused');

    // A frame per task, so cutting the strip does not stall the page's first
    // gesture animation.
    const yieldTask = () => new Promise((resolve) => setTimeout(resolve, 0));

    async function cut() {
        const strip = await createImageBitmap(await (await fetch(STRIP)).blob());
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = SIZE;
        const ctx = canvas.getContext('2d');
        const out = [];
        for (let k = 0; k < FRAMES; k++) {
            if (k) await yieldTask();
            ctx.clearRect(0, 0, SIZE, SIZE);
            ctx.drawImage(strip, 0, k * SIZE, SIZE, SIZE, 0, 0, SIZE, SIZE);
            const im = new Image();
            im.src = canvas.toDataURL();
            out.push(im);
        }
        strip.close();
        await Promise.all(out.map((im) => im.decode()));
        return out.map((im) => im.src);
    }

    // One clock for every turning icon. A stopping icon shows the still one
    // once its last turn is through.
    function tick(now) {
        raf = 0;
        frames.then((urls) => {
            spins.forEach((s, img) => {
                if (!s) return;
                const turn = Math.max(0, now - s.t0) / s.ms;
                if (s.until != null && turn >= s.until) {
                    spins.set(img, null);
                    img.src = STILL;
                    return;
                }
                const k = Math.floor((turn % 1) * FRAMES);
                if (k !== s.shown && shown(img)) { s.shown = k; img.src = urls[k]; }
            });
            run();
        });
    }

    function run() {
        if (!raf && [...spins.values()].some(Boolean)) raf = requestAnimationFrame(tick);
    }

    function start(img) {
        const s = spins.get(img);
        if (s) { s.until = null; return; } // a stop called off
        if (!frames) frames = cut().catch(() => new Promise(() => {})); // no frames, no turn
        frames.then(() => {
            if (!busy || reduceMotion() || spins.get(img)) return;
            spins.set(img, { t0: performance.now(), ms: turns.get(img) || TURN_MS, shown: -1, until: null });
            run();
        });
    }

    // Ends with the turn under way.
    function stop(img) {
        const s = spins.get(img);
        if (s) s.until = Math.floor(Math.max(0, performance.now() - s.t0) / s.ms) + 1;
    }

    // Reduced motion, turned on mid-turn, brings the still icon back at once.
    function apply() {
        if (reduceMotion()) {
            spins.forEach((s, img) => { if (s) { spins.set(img, null); img.src = STILL; } });
            return;
        }
        spins.forEach((_, img) => (busy ? start(img) : stop(img)));
    }

    const queueKey = () => window.ILAP.Curator.Store.QUEUE_KEY;
    const masterKey = () => window.ILAP.Settings.KEYS.MASTER;
    const haltKey = () => window.ILAP.Curator.Store.SW_HALT_KEY;

    function read() {
        chrome.storage.local.get([queueKey(), masterKey(), haltKey()], (res) => {
            busy = busyOf(res[queueKey()], res[masterKey()], res[haltKey()]);
            apply();
        });
    }

    // `turnMs` slows or speeds this icon's turn.
    function add(img, turnMs) {
        if (!img || spins.has(img)) return;
        spins.set(img, null);
        if (turnMs) turns.set(img, turnMs);
        if (spins.size > 1) { apply(); return; }
        read();
        chrome.storage.onChanged.addListener((changes, area) => {
            if (area === 'local' && (changes[queueKey()] || changes[masterKey()] || changes[haltKey()])) read();
        });
        motionQuery.addEventListener('change', apply);
    }

    window.ILAP_IconSpin = { add };
})();
