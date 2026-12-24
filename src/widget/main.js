// SPDX-License-Identifier: GPL-3.0-or-later
(function() {
    'use strict';

    // On-page surface for the popup. The browser-toolbar action popup is
    // unreachable inside the Steam desktop client, so the same popup component is
    // hosted here in a shadow root: an icon launcher pinned top-right that expands
    // the panel. Both surfaces are views over chrome.storage.local.

    if (window.__ilapWidgetMounted) return;
    window.__ilapWidgetMounted = true;

    const ICON = 34;
    const TOP = Math.round(ICON * 1.5); // sit ~1.5 icon-heights below the top, clear of Steam's header

    // Collapsed-launcher state, shared across tabs via chrome.storage.local:
    // 0 / absent = collapsed to the chevron tab; >0 = expanded, value = the
    // last-activity timestamp. Any tab's idle timer may collapse the widget,
    // but the shared timestamp (bumped on interaction, throttled) keeps a tab
    // that's actually in use from being collapsed by an idle sibling.
    const STATE_KEY = 'ilap_widget_expanded_ts';
    // Pin badge pressed: the launcher stays out, the idle auto-stash is disabled
    // until the user unpresses it. Shared across tabs like STATE_KEY.
    const PIN_KEY = 'ilap_widget_pinned';
    // Global on/off (the panel's master toggle). While the extension is disabled
    // the pin is inert — it's a preference for an active widget, so pinning makes
    // no sense with everything off. Absent = enabled.
    const Settings = window.ILAP.Settings;
    const MASTER_KEY = Settings.KEYS.MASTER;
    // New-install beacon, written by src/migrate.js on a FRESH install only: while
    // set, the collapsed chevron keeps the steady blue rim and radiates the gold
    // halo in 10 s bursts once a minute — a first-time user has never seen the
    // on-page surface and the slim tab is easy to miss, but a non-stop pulse would
    // nag. Retired (across all tabs) by the first chevron click.
    const INTRO_KEY = 'ilap_intro_glow';
    const INTRO_BURST_MS = 10000; // gold halo pulses for this long…
    const INTRO_CYCLE_MS = 60000; // …once every minute
    const IDLE_MS = 60000;            // stash after a minute with the panel closed
    const ACTIVITY_THROTTLE_MS = 5000; // min gap between activity-timestamp writes

    const SPARED = '#45A1FA'; // EQ "Spared" outline colour
    const SPARED_DIM = 'rgba(69, 161, 250, .4)'; // paler idle outline for the launcher
    const LOGO_RED = '#d32f2f'; // the IGNORED-ribbon red (same red EQ/DQ use)
    const LOGO_WHITE = '#e8eef4'; // the dice white
    const FONT = '"Motiva Sans", "Segoe UI", -apple-system, BlinkMacSystemFont, Roboto, Helvetica, Arial, sans-serif';

    const LAUNCHER_CSS = `
        /* One font across the whole widget, Steam's own first (the store page
           has loaded it), by a direct rule that beats popup.css inheritance and
           does not wait for the linked stylesheet. */
        :host, :host * { font-family: ${FONT}; }
        .ilap-launcher {
            position: relative; width: ${ICON}px; height: ${ICON}px; padding: 0;
            display: flex; align-items: center; justify-content: center;
            background: #1a2735; border: 1px solid ${SPARED_DIM}; border-radius: 8px;
            cursor: pointer; box-shadow: 0 2px 8px rgba(0,0,0,.5);
            transition: border-color .15s ease, box-shadow .15s ease, transform .25s ease, opacity .2s ease;
        }
        /* Stashed: slid off past the right screen edge, chevron takes over. */
        .ilap-launcher.stashed { transform: translateX(${ICON + 14}px); opacity: 0; pointer-events: none; }
        /* The chevron tab shown while the launcher is stashed. Passive look is
           flat and outline-free; the blue outline is reserved for the temporary
           "welcome back" highlight after a popup→widget switch (.restored). */
        .ilap-chevron {
            position: absolute; top: 50%; right: 3px; margin-top: -13px; padding: 0;
            width: 15px; height: 26px;
            display: flex; align-items: center; justify-content: center;
            border: 1px solid transparent; border-radius: 6px;
            background: #1a2735;
            cursor: pointer; box-shadow: 0 2px 8px rgba(0,0,0,.5);
            opacity: 0; pointer-events: none;
            transition: opacity .15s ease, box-shadow .15s ease, border-color .3s ease;
        }
        /* Appear slightly after the launcher has slid away — passive chevron is
           a touch faded; a direct hover brings it to full strength. */
        .ilap-chevron.shown {
            opacity: .7; pointer-events: auto;
            transition: opacity .2s ease .18s, box-shadow .15s ease, border-color .3s ease;
        }
        .ilap-chevron.shown:not(.ghost):hover { opacity: 1; }
        .ilap-chevron:hover { box-shadow: 0 0 7px rgba(69,161,250,.5), 0 2px 8px rgba(0,0,0,.5); }
        /* A hover adds a real blue outline on top of the glow. */
        .ilap-chevron:not(.ghost):hover { border-color: ${SPARED}; }
        .ilap-chevron:hover svg { opacity: 1; }
        /* Keyboard focus (accessibility): a ring on the three buttons, and the
           chevron and the pin at full strength while they have it (the pin
           shows only on a hover otherwise). */
        .ilap-launcher:focus-visible, .ilap-chevron:focus-visible, .ilap-pin:focus-visible {
            outline: 2px solid ${SPARED}; outline-offset: 2px;
        }
        .ilap-chevron.shown:focus-visible, .ilap-pin:not(.stashed):focus-visible { opacity: 1; }
        /* Temporary highlight right after coming back from the parked popup
           surface: a 3 s gold pulse (.gold) grabs the eye, then it settles to a
           steady blue outline for ~7 s more, then fades back to the passive
           outline-free look (both classes dropped on a JS timeline). */
        .ilap-chevron.restored {
            opacity: 1; border-color: ${SPARED};
            box-shadow: 0 0 7px rgba(69,161,250,.5), 0 2px 8px rgba(0,0,0,.5);
        }
        /* Gold phase: a golden gradient halo radiates outward from the chevron
           (larger than the chevron, via a scaling ::before). The rim stays the
           steady blue outline from .restored — no gold border. */
        .ilap-chevron.restored.gold::before {
            content: ''; position: absolute; inset: -8px; border-radius: 12px;
            background: radial-gradient(ellipse at center, rgba(245,197,24,.7) 0%, rgba(245,197,24,.3) 45%, rgba(245,197,24,0) 72%);
            pointer-events: none; z-index: -1;
            animation: ilap-chevron-radiate 1.1s ease-out infinite;
        }
        @keyframes ilap-chevron-radiate {
            0%   { transform: scale(.45); opacity: .95; }
            100% { transform: scale(2.3); opacity: 0; }
        }
        /* Popup-surface ghost: the widget is parked — only a barely-visible
           chevron stays as a beacon. Hovering reveals it (and its "how to get
           the widget back" tooltip); clicking it does nothing in this state. */
        .ilap-chevron.ghost { opacity: .1; cursor: default; transition: opacity .25s ease, box-shadow .15s ease; }
        .ilap-chevron.ghost:hover { opacity: .95; }
        /* Custom tooltip for the chevron (styled like the EQ badge tooltip), so
           hovering it never falls back to a native browser title. Used for both
           the parked-ghost "how to get the widget back" hint and the passive
           "expand" hint; sizes to its content up to a cap. */
        .ilap-ghost-tip {
            position: absolute; top: 50%; right: 22px; transform: translateY(-50%);
            max-width: 230px; background: #171a21; color: #c7d5e0;
            padding: 8px 12px; border-radius: 4px; border: 1px solid ${SPARED};
            font-size: 13px; line-height: 1.45; text-align: left;
            box-shadow: 0 5px 20px rgba(0,0,0,.8);
            z-index: 1000; pointer-events: none;
            visibility: hidden; opacity: 0; transition: opacity .15s ease, visibility .15s ease;
        }
        .ilap-ghost-tip.shown { visibility: visible; opacity: 1; }
        /* The hotkey inside the parked-ghost hint is the one thing the user has to
           read exactly, so it steps out of the prose: bigger, bold, never wrapped
           mid-combo. */
        .ilap-ghost-tip .ilap-keys {
            font-size: 15px; font-weight: 700; color: #fff;
            white-space: nowrap; letter-spacing: .3px;
        }
        /* Mouse fallback on its own dimmer line — see Surface.isEscapeClick for why
           a gesture backs up a hotkey the OS may have claimed. */
        .ilap-ghost-tip .ilap-tip-alt {
            display: block; margin-top: 6px; font-size: 12px; color: #8f98a0;
        }
        /* The parked-ghost hint is the tall one (wrapped prose + the hotkey line
           + the mouse fallback). Centred on the chevron its top edge reaches the
           top of the viewport — on the wordier locales it would be clipped — so
           it hangs 10px below dead-centre. */
        .ilap-ghost-tip.ilap-chevron-tip:not(.expand) {
            transform: translateY(calc(-50% + 10px));
        }
        /* The passive "expand" hint is a slim single-line strip, sat well below
           the chevron's centre rather than dead-centre. */
        .ilap-ghost-tip.expand {
            max-width: none; white-space: nowrap;
            padding: 4px 8px; font-size: 10px;
            transform: translateY(calc(-50% + 16px));
        }
        /* The login tooltip hangs off the full-width launcher (ICON px), not the
           slim chevron — the base right:22px would sit ON TOP of the icon, so push
           it clear to the left of the launcher's left edge (like the chevron tip
           clears the chevron). */
        .ilap-login-tip { right: ${ICON + 8}px; }
        /* One-shot on-page push shown when the surface flips popup→widget while
           logged out — styled like the shared push card (src/toast.js: icon +
           text, blue left-accent, slide-up), NOT a tooltip. Deliberately its own
           element rather than a showToast() call: this one lives inside the
           widget's shadow root and is interactive (click to dismiss), so sharing
           would mean rewriting toast.js, not reusing it. Copy is the same as the
           launcher's login tooltip. Lives 10 s. */
        .ilap-push {
            position: fixed; right: 20px; bottom: 20px; z-index: 2147483000;
            display: flex; align-items: center; gap: 10px; max-width: 320px;
            background: #16202d; color: #fff;
            border: 1px solid ${SPARED}; border-left: 3px solid ${SPARED};
            border-radius: 8px; padding: 12px 15px; box-shadow: 0 8px 24px rgba(0,0,0,.6);
            font-size: 13px; font-weight: 600; line-height: 1.4; text-align: left;
            cursor: pointer;
            transform: translateY(16px); opacity: 0; pointer-events: none;
            transition: transform .3s cubic-bezier(.2,.9,.3,1), opacity .3s ease;
        }
        .ilap-push.shown { transform: translateY(0); opacity: 1; pointer-events: auto; }
        .ilap-push img { width: 22px; height: 22px; border-radius: 4px; display: block; flex-shrink: 0; }
        .ilap-chevron.pulse { animation: ilap-launcher-pulse .9s ease-in-out 1; }
        .ilap-chevron svg { display: block; pointer-events: none; opacity: .8; transition: opacity .15s ease; }
        /* A menu inside has something new since an update (src/news.js): the
           panel's blue dot on the top corner of the launcher and the chevron,
           whichever is out. None on the popup mode's ghost, where the
           toolbar icon's badge stands for it. */
        .ilap-news-dot {
            position: absolute; top: -3px; left: -3px; width: 7px; height: 7px;
            border-radius: 50%; background: ${SPARED}; pointer-events: none;
            opacity: 0; transform: scale(0); transition: opacity .2s ease, transform .25s ease;
        }
        .ilap-launcher.news .ilap-news-dot, .ilap-chevron.news:not(.ghost) .ilap-news-dot { opacity: 1; transform: none; }
        /* Mini pushpin badge sitting as a small rounded square ABOVE the launcher,
           flush to its right edge, just clear of the launcher's top. Contourless.
           Revealed by a direct hover, or by holding the pointer on the launcher
           (see the delayed rule below); pressed = the launcher is pinned out and
           the idle auto-stash is disabled. Slides away with the launcher. */
        .ilap-pin {
            position: absolute; top: -22px; right: 0; padding: 0;
            width: 19px; height: 18px;
            display: flex; align-items: center; justify-content: center;
            background: #8a949e; border-radius: 6px;
            color: #2b3138; cursor: pointer;
            opacity: 0;
            transition: color .15s ease, transform .25s ease, opacity .2s ease;
        }
        /* Direct hover on the pin reveals it instantly. A pressed pin is NOT
           forced visible — it stays hidden like an unpressed one until hovered
           (or the launcher is held), so the user can peek at the pin state on
           demand without a badge sitting there permanently. */
        .ilap-pin:hover { opacity: 1; }
        /* Hovering the launcher reveals the pin only after a deliberate ~5 s hold
           (delayed opacity transition), so a casual pass over the icon can't flash it. */
        .ilap-launcher:hover ~ .ilap-pin { opacity: 1; transition-delay: 5s; }
        .ilap-pin.pinned { color: #fff; }
        .ilap-pin.stashed { transform: translateX(${ICON + 14}px); opacity: 0; pointer-events: none; }
        /* Pinning is a visibility preference, not a Steam action — it stays
           clickable while login-locked, just greyed to match the launcher. */
        .ilap-pin.locked { filter: grayscale(1); }
        /* Extension disabled (master toggle off): the pin is a no-op. It still
           greys and reveals on a launcher hold so its state stays visible, but it
           can't be toggled while everything is off. */
        .ilap-pin.disabled { pointer-events: none; filter: grayscale(1); }
        .ilap-pin svg { display: block; pointer-events: none; }
        .ilap-launcher:hover, .ilap-launcher.active { border-color: ${SPARED}; box-shadow: 0 2px 12px rgba(0,0,0,.6); }
        /* Logged-out lock: greyed, no hover highlight, panel won't open. */
        .ilap-launcher.locked, .ilap-launcher.locked:hover {
            filter: grayscale(1); opacity: .55; cursor: not-allowed;
            border-color: ${SPARED_DIM}; box-shadow: 0 2px 8px rgba(0,0,0,.5);
        }
        /* One-shot highlight blink, fired when a curator ignore-queue job finishes. */
        @keyframes ilap-launcher-pulse {
            0%   { border-color: ${SPARED_DIM}; box-shadow: 0 2px 8px rgba(0,0,0,.5); }
            35%  { border-color: ${SPARED}; box-shadow: 0 0 0 3px rgba(69,161,250,.55), 0 2px 12px rgba(0,0,0,.6); }
            100% { border-color: ${SPARED_DIM}; box-shadow: 0 2px 8px rgba(0,0,0,.5); }
        }
        .ilap-launcher.pulse { animation: ilap-launcher-pulse .9s ease-in-out 1; }
        /* The icon fills the launcher up to its outline. */
        .ilap-launcher img { width: 100%; height: 100%; border-radius: 7px; display: block; pointer-events: none; }
        .ilap-panel { display: none; position: absolute; top: ${ICON + 8}px; right: 0; transition: opacity .2s ease; }
        .ilap-panel.open { display: block; }
        /* Closing: the panel fades out over .2 s and only then goes (reveal).
           Its opening is popup.css's ilap-shell-in, and a reopen in the fade
           fades it back. An opacity only, so the compositor runs it. Clicks
           in the fade reach the page. */
        .ilap-panel.closing { display: block; opacity: 0; pointer-events: none; }
        /* 1px Spared-coloured outline + smoothed corners on the panel itself.
           The toolbar popup gets scrolling from the browser for free; here the
           panel must cap itself to the viewport (host top + panel offset +
           bottom margin) and scroll, or on short screens (≤~768px with the
           settings tab open) its lower part would be unreachable. */
        .ilap-panel #popup-root {
            outline: none; border: 1px solid ${SPARED}; border-radius: 10px;
            max-height: calc(100vh - ${TOP + ICON + 8 + 12}px); overflow-y: auto;
        }
        /* The settings screen: the panel is as tall as the screen
           (SettingsView, ui/popup_tabs.js) up to the same cap, scrolls on a
           window shorter than that, and clips while it moves. */
        .ilap-panel #popup-root.set-on { overflow: hidden; }
        /* The lists, the queue's twin (popup.css #queue-drawer): a window of
           its own out of the flow, framed all round, its right edge on the
           panel's left one and its foot on the tab line, or under it for rows
           taller than the panel (ListPanes._place).
           The queue's window opens over the panel's top and the lists move
           down under it (ListPanes.follow). */
        .ilap-panel #lists-drawer,
        .ilap-panel #lists-drawer.open {
            position: absolute; width: 236px; height: auto; z-index: 10; overflow: visible;
        }
        .ilap-panel #lists-drawer .drawer-inner {
            position: static; width: auto;
            border: 1px solid ${SPARED}; border-radius: 8px; box-shadow: 0 6px 18px rgba(0,0,0,.6);
        }
        /* The store's Motiva Sans runs wider than the toolbar popup's Segoe UI.
           Here the queue's window has the room: 22px over popup.css's 304px,
           the strips' ⚠ slot and its gap, so their name column keeps this
           year's AI list name whole. */
        .ilap-panel #queue-drawer,
        .ilap-panel #queue-drawer.open { width: 326px; }
        /* Reduced motion: every motion of the shadow root runs in an instant
           and once (the gold halo, the pulse, the slides). Durations only: a
           delay is a dwell (the pin's 5 s) and stays, and an animation still
           ends, so the pulse's animationend comes. The panel's own rule is
           popup.css's. */
        @media (prefers-reduced-motion: reduce) {
            *, *::before, *::after {
                animation-duration: .01ms !important;
                animation-iteration-count: 1 !important;
                transition-duration: .01ms !important;
            }
        }
    `;

    const t = window.ILAP.t;

    // Build the shadow host + all its elements (no behaviour). Returns the element
    // bag the controllers below wire up. Kept as pure construction so mount() reads
    // as assembly, not a 300-line god-closure.
    function buildDom() {
        const iconImg = (file) => {
            const img = document.createElement('img');
            img.src = chrome.runtime.getURL('assets/icons/' + file);
            img.alt = '';
            return img;
        };
        const newsDot = () => {
            const dot = document.createElement('span');
            dot.className = 'ilap-news-dot';
            dot.setAttribute('aria-hidden', 'true');
            return dot;
        };
        const host = document.createElement('div');
        host.id = 'ilap-widget-host';
        Object.assign(host.style, {
            position: 'fixed',
            top: TOP + 'px',
            right: '12px',
            width: ICON + 'px',
            height: ICON + 'px',
            zIndex: '2147483000'
        });

        // `open` is a test constraint, not a UX one: `closed` would leave
        // host.shadowRoot null, so Playwright's shadow piercing cannot reach the
        // panel, and page.evaluate runs in the main world, so it cannot be handed
        // an isolated-world handle either — the widget would lose its whole E2E
        // suite on both browsers, and the only way back is a test backdoor in
        // shipped code. What `closed` would buy is cosmetic anyway: the page can
        // read the panel and call .click() on it, but every control that writes
        // anything is behind an isTrusted guard — the panel's (ui/popup_*.js) and
        // the widget's own: launcher, chevron, pin and the activity bump, which
        // between them own `ilap_widget_expanded_ts` and `ilap_widget_pinned`. So
        // a forged click paints, it does not act. Keep that true when adding a
        // control here; the claim is only worth making if it holds for all of them.
        const shadow = host.attachShadow({ mode: 'open' });
        window.ILAP_Snow.markHost(host); // the launcher's snow cap (ui/snow.js)

        const sheet = document.createElement('link');
        sheet.rel = 'stylesheet';
        sheet.href = chrome.runtime.getURL('ui/popup.css');
        shadow.appendChild(sheet);

        const style = document.createElement('style');
        style.textContent = LAUNCHER_CSS;
        shadow.appendChild(style);

        const launcher = document.createElement('button');
        launcher.type = 'button';
        launcher.className = 'ilap-launcher';
        launcher.setAttribute('aria-label', 'Steam Ignore Like a Pro');
        launcher.setAttribute('aria-expanded', 'false');
        launcher.append(iconImg('icon128.png'), newsDot());
        shadow.appendChild(launcher);
        window.ILAP_IconSpin.add(launcher.querySelector('img'), 8000);

        // Our own "sign in" tooltip for the login-locked launcher (styled like the
        // chevron's), so a locked hover shows our strip instead of a native browser
        // title. Shown immediately on hover by createLoginGate.
        const loginTip = document.createElement('div');
        loginTip.className = 'ilap-ghost-tip ilap-login-tip';
        shadow.appendChild(loginTip);

        const chevron = document.createElement('button');
        chevron.type = 'button';
        chevron.className = 'ilap-chevron';
        chevron.setAttribute('aria-label', 'Show Steam Ignore Like a Pro');
        // Small tilted gamepad in the logo's colours: dice-white body, ribbon-red
        // face buttons showing through the body's cut-outs. Rotated -20° for a
        // dynamic look. The d-pad reads as a dark cut-out against the body.
        chevron.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24">'
            + '<g transform="rotate(-20 12 12)">'
            + '<circle cx="15" cy="9" r="1.4"/>'
            + '<circle cx="17" cy="12" r="1.4"/>'
            + '<path fill-rule="evenodd" d="M21.58 16.09l-1.09-7.66C20.21 6.46 18.52 5'
            + ' 16.53 5H7.47C5.48 5 3.79 6.46 3.51 8.43l-1.09 7.66C2.2 17.63 3.39 19'
            + ' 4.94 19c.68 0 1.32-.27 1.8-.75L9 16h6l2.25 2.25c.48.48 1.13.75 1.8.75'
            + ' 1.56 0 2.75-1.37 2.53-2.91zM11 11H9v2H8v-2H6v-1h2V8h1v2h2v1zm4-1c-.55'
            + ' 0-1-.45-1-1s.45-1 1-1 1 .45 1 1-.45 1-1 1zm2 3c-.55 0-1-.45-1-1s.45-1'
            + ' 1-1 1 .45 1 1-.45 1-1 1z"/></g></svg>'
            + '<span class="ilap-news-dot" aria-hidden="true"></span>';
        for (const dot of chevron.querySelectorAll('circle')) dot.setAttribute('fill', LOGO_RED);
        chevron.querySelector('path').setAttribute('fill', LOGO_WHITE);
        shadow.appendChild(chevron);

        const chevronTip = document.createElement('div');
        chevronTip.className = 'ilap-ghost-tip ilap-chevron-tip';
        shadow.appendChild(chevronTip);

        const pin = document.createElement('button');
        pin.type = 'button';
        pin.className = 'ilap-pin';
        pin.setAttribute('aria-label', 'Pin');
        pin.innerHTML = '<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor">'
            + '<path d="M16 9V4h1c.55 0 1-.45 1-1s-.45-1-1-1H7c-.55 0-1 .45-1 1s.45 1 1 1h1v5'
            + 'c0 1.66-1.34 3-3 3v2h5.97v7l1 1 1-1v-7H19v-2c-1.66 0-3-1.34-3-3z"/></svg>';
        shadow.appendChild(pin);

        const push = document.createElement('div');
        push.className = 'ilap-push';
        const pushText = document.createElement('span');
        pushText.className = 'ilap-push-text';
        push.append(iconImg('icon48.png'), pushText);
        push.addEventListener('click', () => push.classList.remove('shown')); // dismiss early
        shadow.appendChild(push);

        const panel = document.createElement('div');
        panel.className = 'ilap-panel';
        panel.append(...window.ILAP_PopupBody().childNodes);
        shadow.appendChild(panel);

        return { host, shadow, launcher, loginTip, chevron, chevronTip, pin, push, panel };
    }

    // The collapsed/expanded launcher over STATE_KEY (see top of file). Owns `ts`,
    // the idle timer and the panel open/close (setOpen writes STATE_KEY on close, so
    // the panel belongs with this state). Reads the cross-cutting ghost/pinned flags
    // through ctx, and drives the shared "stashed" look of launcher + pin + chevron.
    function createCollapse(ctx, initialTs) {
        const { host, shadow, launcher, chevron, pin, panel } = ctx.els;
        let ts = initialTs; // 0 = collapsed, >0 = last-activity timestamp
        let idleTimer = null;
        let inited = false;
        let popup = null;   // ILAP_Popup handle, once inited
        let hydrated = false; // its first render landed — the panel may be revealed
        let wantOpen = false; // the last setOpen() — the first open waits on hydration

        function onIdle() {
            if (ctx.surface.isGhost() || !ts) return;
            if (Date.now() - ts < IDLE_MS) { applyState(); return; } // bumped meanwhile — re-arm
            // A pinned launcher or an open panel never idles out — re-bump instead.
            if (ctx.pin.isPinned() || panel.classList.contains('open')) { writeState(Date.now()); return; }
            writeState(0);
        }
        const writeState = (v) => {
            ts = v;
            applyState();
            chrome.storage.local.set({ [STATE_KEY]: v });
        };
        // Only what is on screen takes the keyboard focus: the stashed launcher
        // and pin, or the hidden chevron, at opacity 0 (accessibility).
        const reachable = (collapsed) => {
            launcher.tabIndex = pin.tabIndex = collapsed ? -1 : 0;
            chevron.tabIndex = collapsed ? 0 : -1;
        };
        const applyState = () => {
            clearTimeout(idleTimer);
            if (ctx.surface.isGhost()) {
                // Parked: force the stashed look, keep the panel closed, and never
                // arm the idle machinery (ts stays a passive mirror).
                launcher.classList.add('stashed');
                pin.classList.add('stashed');
                chevron.classList.add('shown');
                reachable(true);
                if (panel.classList.contains('open')) setOpen(false);
                return;
            }
            const collapsed = !ts;
            launcher.classList.toggle('stashed', collapsed);
            pin.classList.toggle('stashed', collapsed);
            chevron.classList.toggle('shown', collapsed);
            reachable(collapsed);
            if (!collapsed) ctx.surface.clearRestore(); // expanding cancels the welcome-back outline (and its timer)
            if (collapsed && panel.classList.contains('open')) setOpen(false);
            // A pinned launcher stays out, so don't even arm the idle timer — otherwise
            // every open tab re-bumps the shared timestamp once a minute forever (a
            // storage-write + onChanged fan-out cycle). Re-armed when the pin is released
            // (pin click → writeState, or a cross-tab PIN_KEY change → applyState).
            if (!collapsed && !ctx.pin.isPinned()) idleTimer = setTimeout(onIdle, Math.max(ts + IDLE_MS - Date.now(), 0) + 50);
        };
        const reveal = (open) => {
            launcher.setAttribute('aria-expanded', String(open));
            if (open) panel.classList.remove('closing');
            else if (panel.classList.contains('open')) panel.classList.add('closing');
            panel.classList.toggle('open', open);
            launcher.classList.toggle('active', open); // keep the hover-style highlight while open
        };
        // The fade out is over (or cut short): the panel goes. The capsules it
        // covered are in view now, and High shoots them (manual-ignore main.js).
        const closed = (e) => {
            if (e.target === panel && e.propertyName === 'opacity' && !panel.classList.contains('open')) {
                panel.classList.remove('closing');
                document.dispatchEvent(new Event('ilap-panel-closed'));
            }
        };
        panel.addEventListener('transitionend', closed);
        panel.addEventListener('transitioncancel', closed);
        const setOpen = (open) => {
            wantOpen = open;
            if (open && !inited) {
                inited = true;
                popup = window.ILAP_Popup.init(shadow, { isVisible: () => panel.classList.contains('open') });
                // First open: reveal only once the panel is hydrated, never the bare
                // markup (storage reads are async). Closed or collapsed meanwhile →
                // stays shut; changes that landed while hidden were noted as stale,
                // and show() catches up on them.
                popup.ready.then(() => {
                    hydrated = true;
                    if (wantOpen && ts && !ctx.surface.isGhost()) { reveal(true); popup.show(); }
                });
            } else if (hydrated) {
                reveal(open);
                if (open) popup.show();
            }
            if (!open && ts && !ctx.surface.isGhost()) writeState(Date.now()); // panel closed → restart the idle minute
        };
        // Any click inside the widget is activity (capture phase catches the
        // launcher and everything in the panel; throttled here).
        const bump = (e) => {
            if (e && !e.isTrusted) return;   // see the attachShadow note: real input only
            if (!ctx.surface.isGhost() && ts && Date.now() - ts >= ACTIVITY_THROTTLE_MS) writeState(Date.now());
        };
        shadow.addEventListener('click', bump, true);
        chevron.addEventListener('click', (e) => {
            if (!e.isTrusted) return;
            e.stopPropagation();
            if (ctx.surface.isGhost()) return; // the ghost beacon is informational only
            ctx.surface.endIntro(); // the first chevron click retires the new-install glow
            writeState(Date.now()); // slide the launcher out
        });
        // Collapse when interacting elsewhere on the page. Clicks inside the shadow
        // are retargeted to the host, so host.contains(target) stays true for them.
        // Capture phase so it still fires when another extension control (e.g. the
        // curator "Add to ignore queue" button) calls stopPropagation in the bubble
        // phase. Also collapse on a page mousedown, not just a click: an MI swipe is
        // a mousedown→drag→mouseup with NO trailing click, so a click-only handler
        // would let the user keep the panel open and watch the MI queue fill live —
        // collapse it at the gesture's start (only real, trusted input). A queued
        // card (src/toast.js) is no outside: its click opens the queue here.
        const collapseOnOutside = (e) => {
            if (e.isTrusted && panel.classList.contains('open') && !host.contains(e.target)
                && !(e.target.closest && e.target.closest('.ilap-toast.queued'))) setOpen(false);
        };
        document.addEventListener('mousedown', collapseOnOutside, true);
        document.addEventListener('click', collapseOnOutside, true);

        return {
            applyState, setOpen, writeState,
            isOpen: () => panel.classList.contains('open'),
            // The panel open (as it is, if it is) and its queue out.
            showQueue: () => {
                if (!panel.classList.contains('open')) setOpen(true);
                popup.openQueue();
            },
            isCollapsed: () => !ts,
            reset: () => { ts = 0; applyState(); }, // land collapsed (used by the surface restore)
            // Initial "stashed" look, set before the host enters the DOM (no flash).
            applyInitial: () => {
                const collapsed = ctx.surface.isGhost() || !ts;
                launcher.classList.toggle('stashed', collapsed);
                pin.classList.toggle('stashed', collapsed);
                chevron.classList.toggle('shown', collapsed);
            },
            // STATE_KEY changed in another tab.
            mirror: (v) => {
                if (v === ts) return; // echo of our own write
                if (ctx.surface.isGhost()) { ts = v; return; } // parked — mirror only, visuals stay ghost
                if (!v && (ctx.pin.isPinned() || panel.classList.contains('open'))) {
                    // An idle sibling collapsed us while our panel is in use (or we're
                    // pinned) — re-assert expanded (the sibling just follows, no ping-pong).
                    writeState(Date.now());
                    return;
                }
                ts = v;
                applyState();
            }
        };
    }

    // The pin badge over PIN_KEY: pressed = the launcher stays out (the collapse
    // controller reads isPinned() to skip the idle stash). Toggling is activity, so
    // it writes STATE_KEY; a cross-tab change re-arms/cancels the idle timer.
    function createPin(ctx, initialPinned, initialMaster) {
        const { pin } = ctx.els;
        let pinned = !!initialPinned;
        let masterOn = initialMaster;
        const applyPin = () => {
            pin.classList.toggle('pinned', pinned);
            pin.setAttribute('aria-pressed', String(pinned));
        };
        // The tooltip hints the action the pin offers, so it only shows while the pin
        // is inactive (pressed = already pinned, no hint needed).
        const applyPinTitle = () => {
            pin.setAttribute('aria-label', t('widget_pin'));   // its name, in the interface language
            if (pinned) pin.removeAttribute('title');
            else pin.title = t('widget_pin');
        };
        // Master off greys the pin and makes it inert (pointer-events:none in CSS,
        // plus this guard so a synthetic/forced click can't sneak a toggle through).
        const applyMaster = () => pin.classList.toggle('disabled', !masterOn);
        pin.addEventListener('click', (e) => {
            if (!e.isTrusted) return;
            e.stopPropagation();
            if (!masterOn) return; // inert while the extension is disabled
            pinned = !pinned;
            applyPin();
            applyPinTitle();
            chrome.storage.local.set({ [PIN_KEY]: pinned });
            ctx.collapse.writeState(Date.now()); // toggling is activity; an unpin restarts the idle minute
        });
        pin.addEventListener('mouseenter', applyPinTitle); // locale loads async — refresh at hover time
        return {
            isPinned: () => pinned,
            applyInitial: () => { applyPin(); applyPinTitle(); applyMaster(); },
            // MASTER_KEY changed (panel toggle or another tab) — re-gate the pin.
            mirrorMaster: (on) => { masterOn = on; applyMaster(); },
            mirror: (newVal) => {
                pinned = !!newVal;
                applyPin();
                applyPinTitle();
                ctx.collapse.applyState(); // re-arm on a sibling unpin, or cancel on a sibling pin
            }
        };
    }

    // The surface parking over Surface.KEY: popup mode parks the widget to a barely
    // visible ghost chevron; the escape hotkey / a live flip brings it back. Owns the
    // ghost flag, the chevron tooltip, and the "welcome back" restore highlight.
    function createSurface(ctx, initialGhost, initialIntro) {
        const { chevron, chevronTip, push } = ctx.els;
        let ghost = initialGhost;
        let intro = initialIntro;
        let restoreTimer = null, goldTimer = null; // gold pulse → blue → fade
        let tipTimer = null, pushTimer = null;

        // A 10 s on-page push (curator-toast style), shown when the surface flips
        // back to the widget. Write into the text span so the icon survives.
        const showPush = (text) => {
            const span = push.querySelector('.ilap-push-text');
            if (span) span.textContent = text;
            push.classList.add('shown');
            clearTimeout(pushTimer);
            pushTimer = setTimeout(() => push.classList.remove('shown'), 10000);
        };

        // The parked-ghost hint is built as NODES, not as one string: the hotkey
        // gets its own bold element, and the platform label is substituted here
        // rather than by t() — so the template is split on the raw {keys} marker.
        // Nodes over innerHTML means nothing on this path needs escaping.
        const renderGhostHint = () => {
            const [before, ...after] = t('surface_ghost_hint').split('{keys}');
            const keys = document.createElement('b');
            keys.className = 'ilap-keys';
            keys.textContent = ctx.Surface.escapeHotkeyLabel(navigator.userAgent);
            const alt = document.createElement('span');
            alt.className = 'ilap-tip-alt';
            alt.textContent = t('surface_ghost_click_hint');
            chevronTip.textContent = '';
            chevronTip.append(before, keys, after.join(''), alt);
        };
        // The chevron never uses a native browser title — it shows our own tooltip
        // box: the parked-ghost "how to get the widget back" hint appears immediately,
        // the passive "expand" hint after a short hover-intent delay.
        const applyChevronTip = () => {
            if (ghost) renderGhostHint();
            else chevronTip.textContent = t('widget_expand');
            chevronTip.classList.toggle('expand', !ghost);
            chevron.setAttribute('aria-label', chevronTip.textContent);   // its tip is its name
        };
        let introBurstTimer = null, introCycleTimer = null;
        const stopIntroCycle = () => {
            clearTimeout(introBurstTimer); clearInterval(introCycleTimer);
            introBurstTimer = introCycleTimer = null;
        };
        const clearRestore = () => {
            clearTimeout(restoreTimer); clearTimeout(goldTimer);
            stopIntroCycle();
            chevron.classList.remove('restored', 'gold');
        };
        // New-install beacon over INTRO_KEY: the steady blue rim (.restored) stays
        // on, and the gold halo (.gold) radiates in INTRO_BURST_MS bursts every
        // INTRO_CYCLE_MS, until the first chevron click anywhere retires it. Only
        // on the visible collapsed chevron; the ghost beacon is deliberately faint
        // and must stay that way.
        const applyIntro = () => {
            if (!intro || ghost) return;
            stopIntroCycle();
            chevron.classList.add('restored');
            const burst = () => {
                chevron.classList.add('gold');
                introBurstTimer = setTimeout(() => chevron.classList.remove('gold'), INTRO_BURST_MS);
            };
            burst();
            introCycleTimer = setInterval(burst, INTRO_CYCLE_MS);
        };
        const endIntro = () => {
            if (!intro) return;
            intro = false;
            // The classes come off via clearRestore on the expand that follows the
            // click; the write retires the glow in every other tab through onChanged.
            chrome.storage.local.set({ [INTRO_KEY]: false });
        };
        chevron.addEventListener('mouseenter', () => {
            applyChevronTip(); // locale loads async — refresh at hover time
            clearTimeout(tipTimer);
            if (ghost) chevronTip.classList.add('shown');
            else tipTimer = setTimeout(() => chevronTip.classList.add('shown'), 1000);
        });
        chevron.addEventListener('mouseleave', () => {
            clearTimeout(tipTimer);
            chevronTip.classList.remove('shown');
        });
        // Escape hatch: popup mode with an unreachable popup (e.g. the profile
        // migrated into the Steam client) would otherwise be a lock-in — this rare
        // hotkey flips the surface back to the widget from any store page.
        // `isTrusted` here and on the twin below, not inside Surface: those stay
        // pure predicates over a key combo (unit-tested with plain objects). The
        // listener is what a page script can reach — this one on `document`, the
        // twin through the open shadow root — and either would flip the surface.
        document.addEventListener('keydown', (e) => {
            if (!e.isTrusted) return;
            if (!ghost || !ctx.Surface.isEscapeHotkey(e)) return;
            chrome.storage.local.set({ [ctx.Surface.KEY]: 'widget' });
        }, true);
        // …and its mouse twin on our own element, for the case the hotkey never
        // arrives because something upstream claimed the combo. Separate listener
        // from the collapse controller's chevron click (which returns early while
        // parked): stopPropagation there does not silence same-element listeners.
        chevron.addEventListener('click', (e) => {
            if (!e.isTrusted) return;
            if (!ghost || !ctx.Surface.isEscapeClick(e)) return;
            chrome.storage.local.set({ [ctx.Surface.KEY]: 'widget' });
        });

        const applySurface = (mode) => {
            const g = (mode === 'popup');
            if (g === ghost) return;
            ghost = g;
            chevron.classList.toggle('ghost', ghost);
            if (!ghost) chevronTip.classList.remove('shown');
            applyChevronTip();
            clearRestore();
            if (ghost) {
                ctx.collapse.applyState(); // park to the ghost beacon
            } else {
                // Coming back from the parked popup surface: ALWAYS land on the
                // collapsed chevron, regardless of the pre-park expanded/pinned state
                // (local-only — every open tab collapses itself off the same surface-key
                // change; nothing is written to STATE_KEY so there's no cross-tab
                // ping-pong with the pinned re-assert branch). Then flag the chevron with
                // the gold-halo → blue welcome-back highlight.
                ctx.collapse.reset();
                if (intro) {
                    applyIntro(); // the new-install burst cycle owns the highlight — no fade timers
                } else {
                    chevron.classList.add('restored', 'gold');
                    goldTimer = setTimeout(() => chevron.classList.remove('gold'), 3000); // gold halo → steady blue
                    restoreTimer = setTimeout(() => chevron.classList.remove('restored'), 10000); // then fade out
                }
                // Logged out: the on-page widget is the login-gated surface, so a
                // heads-up to sign in (same copy as the launcher tooltip), shown
                // without needing a hover, lives 10 s.
                if (ctx.login.isLocked()) showPush(t('widget_login_required'));
            }
        };
        return {
            applySurface, clearRestore, endIntro,
            isGhost: () => ghost,
            // INTRO_KEY changed (retired by a chevron click here or in another tab).
            mirrorIntro: (v) => {
                intro = !!v;
                if (intro) applyIntro();
                else clearRestore();
            },
            applyInitial: () => {
                chevron.classList.toggle('ghost', ghost);
                applyChevronTip();
                applyIntro();
            }
        };
    }

    // The logged-out lock. Queue/settings management makes no sense without a Steam
    // session, so the whole surface is gated: greyed launcher with a "sign in"
    // tooltip, panel not openable. Initial state comes from the page header; a click
    // while locked re-probes the LIVE cookies, because a page opened before the user
    // signed in (in another tab) still reads logged-out in its own DOM.
    function createLoginGate(ctx) {
        const { launcher, loginTip, pin } = ctx.els;
        const Auth = ctx.auth;
        let locked = false, probing = false, lastProbe = 0;
        const setLocked = (v) => {
            locked = v;
            launcher.classList.toggle('locked', v);
            pin.classList.toggle('locked', v);
            if (v) loginTip.textContent = t('widget_login_required');
            else loginTip.classList.remove('shown'); // hide our tooltip once unlocked
        };
        // Our own tooltip (not a native browser title), revealed immediately on hover.
        launcher.addEventListener('mouseenter', () => {
            if (!locked) return;
            loginTip.textContent = t('widget_login_required'); // locale loads async
            loginTip.classList.add('shown');
        });
        launcher.addEventListener('mouseleave', () => loginTip.classList.remove('shown'));
        launcher.addEventListener('click', (e) => {
            if (!e.isTrusted) return;
            e.stopPropagation();
            if (locked) {
                const now = Date.now();
                if (probing || now - lastProbe < 3000) return;
                probing = true;
                lastProbe = now;
                Auth.probeLogin().then((ok) => {
                    probing = false;
                    if (ok) { setLocked(false); ctx.collapse.setOpen(true); }
                });
                return;
            }
            ctx.collapse.setOpen(!ctx.collapse.isOpen());
        });

        // Shared login-gate policy (SteamAuth.resolveLogin): header DOM first,
        // live probe only when there is no header to read. Lock immediately on
        // anything but a confirmed-logged-in header, then let the resolution
        // unlock (a false header resolves false without a probe).
        if (Auth.isLoggedInDom() !== true) {
            setLocked(true);
            Auth.resolveLogin().then((ok) => { if (ok) setLocked(false); });
        }
        // Read by the surface controller to gate the sign-in push.
        return { isLocked: () => locked };
    }

    // Assemble the widget: build the DOM, wire the four single-concern controllers
    // (each owns its state and its storage key, and the others read it through the
    // controller on ctx), then one onChanged dispatcher routes each changed key to
    // its controller.
    function mount(initialTs, initialPinned, initialMode, initialMaster, initialIntro) {
        const els = buildDom();
        const ctx = {
            els,
            Surface: window.ILAP.Surface,
            auth: window.ILAP.SteamAuth,
        };

        ctx.collapse = createCollapse(ctx, initialTs);
        ctx.pin = createPin(ctx, initialPinned, initialMaster);
        ctx.surface = createSurface(ctx, initialMode === 'popup', !!initialIntro);
        // All four exist before anything can call across: the controllers read
        // each other only from handlers and from the onChanged dispatcher below.
        ctx.login = createLoginGate(ctx);

        // Initial visuals before the host enters the DOM → no transition flash.
        ctx.collapse.applyInitial();
        ctx.pin.applyInitial();
        ctx.surface.applyInitial();

        document.body.appendChild(els.host);

        // The news dot (src/news.js) while any menu inside has one.
        const News = window.ILAP.News;
        const showNews = (seen) => {
            const on = News.fresh(seen).length > 0;
            for (const el of [els.launcher, els.chevron]) el.classList.toggle('news', on);
        };
        chrome.storage.local.get(News.KEY, (d) => { if (!chrome.runtime.lastError) showNews(d[News.KEY]); });

        // Blink once whenever a curator queue job finishes — on whichever control is
        // visible (launcher, or the chevron while stashed). The drainer writes
        // ilap_curator_pulse on completion; onChanged fires in every tab.
        const { launcher, chevron } = els;
        launcher.addEventListener('animationend', () => launcher.classList.remove('pulse'));
        chevron.addEventListener('animationend', () => chevron.classList.remove('pulse'));
        const blink = () => {
            const el = ctx.collapse.isCollapsed() ? chevron : launcher;
            el.classList.remove('pulse');
            void el.offsetWidth; // reflow so re-adding restarts the animation
            el.classList.add('pulse');
        };

        // A click on a queued card (src/toast.js): where it opens the queue.
        // The panel here, the toolbar popup on its surface, and nowhere while
        // the panel is locked (signed out).
        const queueOpener = () => (ctx.surface.isGhost() ? 'popup' : ctx.login.isLocked() ? '' : 'widget');
        const openQueue = () => {
            if (queueOpener() !== 'widget') return;
            if (ctx.collapse.isCollapsed()) ctx.collapse.writeState(Date.now());
            ctx.collapse.showQueue();
        };
        window.ILAP.Widget = { queueOpener, openQueue };

        chrome.storage.onChanged.addListener((changes, area) => {
            if (area !== 'local') return;
            if (changes[window.ILAP.Curator.Store.PULSE_KEY]) blink();
            if (changes[MASTER_KEY]) ctx.pin.mirrorMaster(Settings.isOn(changes[MASTER_KEY].newValue));
            if (changes[PIN_KEY]) ctx.pin.mirror(changes[PIN_KEY].newValue);
            if (changes[ctx.Surface.KEY]) {
                ctx.surface.applySurface(ctx.Surface.resolve(changes[ctx.Surface.KEY].newValue, navigator.userAgent));
            }
            if (changes[STATE_KEY]) ctx.collapse.mirror(changes[STATE_KEY].newValue || 0);
            if (changes[INTRO_KEY]) ctx.surface.mirrorIntro(changes[INTRO_KEY].newValue);
            if (changes[News.KEY]) showNews(changes[News.KEY].newValue);
        });

        ctx.collapse.applyState(); // arm the idle timer if we mounted expanded
    }

    function boot() {
        const Surface = window.ILAP.Surface;
        chrome.storage.local.get({ [STATE_KEY]: 0, [PIN_KEY]: false, [Surface.KEY]: 'widget', [MASTER_KEY]: true, [INTRO_KEY]: false }, (data) => {
            const v = data[STATE_KEY] || 0;
            const pinned = !!data[PIN_KEY];
            const mode = Surface.resolve(data[Surface.KEY], navigator.userAgent);
            // A stale timestamp (browser closed while expanded) reads as collapsed —
            // unless pinned, which keeps the launcher out regardless of age.
            mount(pinned ? (v || Date.now()) : (Date.now() - v < IDLE_MS ? v : 0), pinned, mode, Settings.isOn(data[MASTER_KEY]), !!data[INTRO_KEY]);
        });
    }

    if (document.body) {
        boot();
    } else {
        document.addEventListener('DOMContentLoaded', boot);
    }
})();
