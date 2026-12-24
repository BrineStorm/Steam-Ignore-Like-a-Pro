// SPDX-License-Identifier: GPL-3.0-or-later
(function() {
    'use strict';

    // The stylesheet of the curator button and its menu: it goes on the page with
    // the button and comes off with it.

    window.ILAP = window.ILAP || {};
    window.ILAP.Curator = window.ILAP.Curator || {};

    const BTN_ID = 'ilap-curator-enqueue';
    const STYLE_ID = 'ilap-curator-style';

    // The menu's one width: every row of every language fits in two lines
    // (tests/curator/menu-width.spec.js).
    const MENU_W = 314;

    // The popup's barber stripes (ui/popup.css .queue-barber).
    const STRIPES = 'linear-gradient(45deg, #66c0f4 25%, transparent 25%, transparent 50%, #66c0f4 50%, #66c0f4 75%, transparent 75%, transparent)';

    function inject() {
        if (document.getElementById(STYLE_ID)) return;
        const style = document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = `
            /* Centred on Steam's gear beside it in .curator_report, whose 6px
               padding-top puts the gear's middle 17px under the row's top: the
               20px button starts 1px under that padding. */
            .ilap-curator-ctl { position: relative; display: inline-flex; align-items: center; margin-right: 10px; vertical-align: top; margin-top: 1px; }
            /* The same button on a DLC's page, in a bundle's title or before
               Community Hub, and on a bundle's, at the right of the heading
               over its games (manual-ignore/pack-button.js). */
            .ilap-curator-ctl.ilap-pack-ctl { margin-top: 0; vertical-align: middle; }
            .ilap-pack-head { display: flex; align-items: center; justify-content: space-between; }
            .ilap-pack-head > .ilap-pack-ctl { height: 0; margin: 0 0 0 12px; text-transform: none; letter-spacing: normal; }
            /* No height of its own on a DLC's page: the button, taller than
               Community Hub, overhangs its line evenly and leaves Steam's
               title row as tall as it was. */
            .apphub_OtherSiteInfo > .ilap-pack-ctl { height: 0; }
            /* Or in a bundle's title on a DLC's page, after "BUNDLE (?)",
               the same way. */
            .ilap-pack-ctl.ilap-pack-in-title { height: 0; margin: 0 0 0 10px; text-transform: none; letter-spacing: normal; }
            /* An icon like Steam's gear next to it, about its size: the ILAP
               logo alone. A pick turns it into a check for a moment (.ilap-done). */
            #${BTN_ID} {
                position: relative; display: inline-flex; align-items: center; justify-content: center;
                width: 20px; height: 20px; padding: 0; box-sizing: border-box;
                /* !important overrides Steam's default button skin. */
                background: transparent !important; box-shadow: none !important; filter: none !important;
                border: 0; border-radius: 4px; cursor: pointer;
            }
            #${BTN_ID}:focus-visible { outline: 1px solid #66c0f4; outline-offset: 2px; }
            #${BTN_ID}:disabled { cursor: default; }
            .ilap-cur-logo { width: 20px; height: 20px; border-radius: 4px; display: block; transition: filter .15s ease; }
            #${BTN_ID}:hover .ilap-cur-logo, #${BTN_ID}:focus-visible .ilap-cur-logo { filter: brightness(1.2); }
            /* The button's name under it (menu.js wire), like the tooltip of a
               creator's pill (styles.css .ilap-cpill-tip). */
            .ilap-cur-tip {
                position: fixed; left: 0; top: 0; z-index: 2147483000;
                width: max-content; max-width: 260px; padding: 5px 9px; border-radius: 6px;
                background: #3d4450; color: #dfe3e6;
                font: 12px/1.35 "Motiva Sans", Arial, Helvetica, sans-serif;
                box-shadow: 0 2px 6px rgba(0,0,0,.45); pointer-events: none;
                opacity: 0; visibility: hidden; transform: translateY(-4px);
                transition: opacity .16s ease, transform .16s ease, visibility 0s linear .16s;
            }
            .ilap-cur-tip.shown {
                opacity: 1; visibility: visible; transform: translateY(0);
                transition: opacity .16s ease, transform .16s ease, visibility 0s;
            }
            @media (prefers-reduced-motion: reduce) { .ilap-cur-tip, .ilap-cur-tip.shown { transform: none; } }
            .ilap-cur-check { display: none; width: 16px; height: 16px; color: #48ff00; }
            #${BTN_ID}.ilap-done .ilap-cur-logo { display: none; }
            #${BTN_ID}.ilap-done .ilap-cur-check { display: block; }
            /* With this page's job in the queue, the logo takes a ring of the
               popup's barber stripes, and they move while the job runs. */
            /* The stripes slide as a layer one tile wider (popup.css .queue-barber),
               on the compositor, with no repaint per frame. */
            .ilap-cur-barber {
                position: absolute; inset: -3px; padding: 2px; border-radius: 6px; pointer-events: none;
                -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0); -webkit-mask-composite: xor;
                mask: linear-gradient(#000 0 0) content-box exclude, linear-gradient(#000 0 0);
                opacity: 0; transition: opacity .3s ease;
            }
            .ilap-cur-barber::before {
                content: ''; position: absolute; top: 0; bottom: 0; left: -6px; right: 0;
                background-image: ${STRIPES}; background-size: 6px 6px;
            }
            #${BTN_ID}.ilap-queued .ilap-cur-barber { opacity: 1; }
            #${BTN_ID}.ilap-running .ilap-cur-barber::before { animation: ilap-cur-slide .5s linear infinite; }
            @keyframes ilap-cur-slide { from { transform: translateX(0); } to { transform: translateX(6px); } }
            @keyframes ilap-cur-barber { from { background-position: 0 0; } to { background-position: 6px 0; } }
            /* Menu lives on <body> (position:fixed) so no Steam ancestor stacking
               context / overflow can clip it or push it under the .page_desc below. */
            .ilap-curator-menu {
                display: none; position: fixed; z-index: 2147483000;
                width: ${MENU_W}px; box-sizing: border-box;
                background: linear-gradient(180deg, #1b2a3c, #131e2a);
                border: 1px solid rgba(102,192,244,.3); border-radius: 12px;
                padding: 0; overflow: hidden;
                box-shadow: 0 24px 62px rgba(2,8,20,.62), 0 0 0 1px rgba(0,0,0,.4) inset;
            }
            .ilap-curator-menu.open { display: block; transition: opacity .15s ease; }
            @starting-style { .ilap-curator-menu.open { opacity: 0; } }
            /* A picked menu fades out (menu.js FADE_MS) and takes no more picks. */
            .ilap-curator-menu.closing { opacity: 0; pointer-events: none; transition: opacity .5s ease; }
            /* A row says what it adds on at most two lines, its review type or
               Already Played in their colour (.ilap-opt-cat, menu.js). */
            .ilap-curator-opt {
                position: relative; display: flex; align-items: center; gap: 11px;
                min-height: 36px; padding: 6px 15px; box-sizing: border-box; cursor: pointer; color: #c7d5e0;
                font: 500 13.5px/1.3 "Motiva Sans", Arial, sans-serif;
                border-bottom: 1px solid rgba(255,255,255,.05);
            }
            .ilap-curator-opt:last-child { border-bottom: 0; }
            .ilap-opt-name { flex: 1 1 auto; min-width: 0; overflow-wrap: break-word; }
            .ilap-curator-opt:hover { background: rgba(102,192,244,.12); color: #fff; }
            /* Keyboard focus on a row or a cross (accessibility). */
            .ilap-curator-opt:focus { outline: none; }
            .ilap-curator-opt:focus-visible, .ilap-opt-del:focus-visible { outline: 2px solid #66c0f4; outline-offset: -2px; }
            .ilap-curator-opt:focus-visible { background: rgba(102,192,244,.12); color: #fff; }
            /* A filter already in the queue (.active) and one the queued jobs
               cover (.locked) take no pick. A queued one is underlined with the
               barber stripes, moving while its job runs, and has the cross that
               removes its job. A locked one is only dimmed. */
            .ilap-curator-opt.active, .ilap-curator-opt.locked { cursor: default; }
            .ilap-curator-opt.locked .ilap-opt-name { opacity: .45; }
            .ilap-curator-opt.locked:hover { background: none; color: #c7d5e0; }
            .ilap-curator-opt.active::after {
                content: ''; position: absolute; left: 15px; right: 15px; bottom: 3px; height: 2px;
                background-image: ${STRIPES}; background-size: 6px 6px;
            }
            .ilap-curator-opt.active.running::after { animation: ilap-cur-barber .5s linear infinite; }
            @media (prefers-reduced-motion: reduce) {
                #${BTN_ID}, .ilap-cur-barber { transition: none; }
                #${BTN_ID}.ilap-running .ilap-cur-barber::before, .ilap-curator-opt.active.running::after { animation: none; }
            }
            .ilap-opt-del {
                display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;
                width: 18px; height: 18px; margin-right: -4px; border-radius: 3px;
                color: #8f98a0; font: 700 12px/1 Arial, sans-serif; cursor: pointer;
            }
            .ilap-opt-del:hover { color: #ff6a4d; background: rgba(211,47,47,.18); }
            /* Soft re-stage warning: the user recently UNDID this curator's
               ignores — staging again is allowed (never blocked), just flagged. */
            .ilap-curator-warn {
                display: flex; align-items: center; gap: 8px;
                padding: 8px 15px; color: #e6d34a;
                font: 500 11.5px "Motiva Sans", Arial, sans-serif;
                border-bottom: 1px solid rgba(255,255,255,.05);
                line-height: 1.35;
            }
        `;
        (document.head || document.documentElement).appendChild(style);
    }

    function remove() {
        const style = document.getElementById(STYLE_ID);
        if (style) style.remove();
    }

    window.ILAP.Curator.ButtonStyle = { BTN_ID, MENU_W, inject, remove };
})();
