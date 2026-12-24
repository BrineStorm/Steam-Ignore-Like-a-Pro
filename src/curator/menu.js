// SPDX-License-Identifier: GPL-3.0-or-later
(function() {
    'use strict';

    window.ILAP = window.ILAP || {};
    window.ILAP.Curator = window.ILAP.Curator || {};

    // How long the menu takes to fade out after a pick.
    const FADE_MS = 500;
    // The button's tooltip, one per page on <body> beside the menu.
    const TIP_ID = 'ilap-cur-tip';

    const isShown = (menu) => menu.classList.contains('open') && !menu.classList.contains('closing');

    // The filter menu of the curator button: what its rows say, where it sits,
    // the button's queued and running marks, and the mouse's and the keyboard's
    // way through it. What a pick or a cross does is the caller's (curator/main.js).
    //   t(key, params), esc(text)   the panel's language, src/escape.js
    //   filters                     window.ILAP_Filters (src/curator/filters.js)
    function createButtonMenu({ t, esc, filters }) {
        // The row whose job runs now ('' when the lock names no job), or null.
        let running = null;
        // `queued`: the filters of this curator's queued jobs. `types`: the review
        // types they cover (ILAP_Filters.coveredTypes). A queued filter is
        // underlined, and one those jobs cover is locked ("All except Recommended"
        // queued locks the two others, both of those queued locks it). Both kinds
        // take no pick until the job is removed or runs to its end. A queued one has
        // a cross that removes its job from here, and its underline moves while the
        // job runs. Pause lives in the queue applet.
        function rowsHtml(queued, types, undoneAgoMs) {
            // Soft ping-pong flag: this curator's ignores were rolled back via
            // undo within the warning window. Informational only — the rows
            // below stay fully clickable (a re-stage right after an undo is a
            // legitimate "picked the wrong filter" flow).
            let html = '';
            if (!types.size && undoneAgoMs > 0) {
                const hours = Math.max(1, Math.round(undoneAgoMs / 3600000));
                html += `<div class="ilap-curator-warn">⚠ ${esc(t('undo_restage_warning', { h: hours }))}</div>`;
            }
            const remove = esc(t('queue_remove'));
            // The rows and the cross are the menu's items for the keyboard too
            // (wire: arrows, Enter, Escape). A queued or locked row takes
            // no pick and the arrows pass it. A locked one is aria-disabled; a
            // queued one is not, its cross inside it is live.
            const cross = (name) => `<span class="ilap-opt-del" data-act="remove" role="menuitem" tabindex="-1" title="${remove}" aria-label="${remove}: ${name}">✕</span>`;
            return html + filters.FILTERS.map(f => {
                const own = queued.has(f.value);
                const locked = !own && !filters.filterToAdd(types, f.value);
                const state = own ? ' active' + (running === f.value ? ' running' : '') : locked ? ' locked' : '';
                // The row's sentence marks its review type or Already Played
                // with asterisks ("Add *Not Recommended* games to …"): only that
                // part takes the colour.
                const name = esc(t(f.menuKey)).replace(/\*([^*]+)\*/g, (_, cat) => `<span class="ilap-opt-cat" style="${filters.colorStyle(f.value)}">${cat}</span>`);
                return `<div class="ilap-curator-opt${state}" role="menuitem" tabindex="-1"${locked ? ' aria-disabled="true"' : ''} data-value="${f.value}"><span class="ilap-opt-name">${name}</span>${own ? cross(esc(t(f.key))) : ''}</div>`;
            }).join('');
        }

        // On <body> (position:fixed), so no Steam ancestor stacking context or
        // overflow can clip it. Returns the menu + its renderer.
        // Every queue change re-renders — even while the menu is OPEN — so two
        // windows can never keep diverging add-/added-variants of this droplist.
        function build() {
            const menu = document.createElement('div');
            menu.className = 'ilap-curator-menu';
            menu.setAttribute('role', 'menu');
            menu.setAttribute('aria-label', t('curator_add_to_queue'));
            document.body.appendChild(menu);

            const render = (queued, types, undoneAgoMs) => {
                // eslint-disable-next-line no-unsanitized/property -- our markup, its text through escapeHTML
                menu.innerHTML = rowsHtml(queued, types, undoneAgoMs);
            };
            render(new Set(), new Set(), 0);
            return { menu, render };
        }

        // The button's markup: the logo, the check a pick swaps it for, and the
        // barber outline of a queued job. Its name is the tooltip (wire).
        function buttonHtml(id, iconUrl, label) {
            const name = esc(label);
            return `<button type="button" id="${id}" aria-label="${name}">`
                + `<img class="ilap-cur-logo" src="${iconUrl}" alt="">`
                + '<svg class="ilap-cur-check" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5l3.2 3.2L13 5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>'
                + '<span class="ilap-cur-barber"></span></button>';
        }

        // The button's name, from the queue: what it adds, or that it is queued.
        function name(btn, label) {
            btn.setAttribute('aria-label', label);
            const tip = document.getElementById(TIP_ID);
            if (tip) tip.textContent = label;
        }

        // Under the button, right edges aligned, so it opens to the left. It
        // shifts right only when the window ends first.
        function place(btn, menu) {
            const r = btn.getBoundingClientRect();
            menu.style.top = (r.bottom + 4) + 'px';
            menu.style.left = Math.max(8, r.right - menu.offsetWidth) + 'px';
        }

        // The button's marks from the queue: `queued`, this page has a job in
        // it; `run`, the row whose job runs now ('' for a lock that names no
        // job), or null.
        function mark(btn, menu, queued, run) {
            running = queued ? run : null;
            btn.classList.toggle('ilap-queued', !!queued);
            btn.classList.toggle('ilap-running', running !== null);
            menu.querySelectorAll('.ilap-curator-opt').forEach(row => {
                row.classList.toggle('running', row.classList.contains('active') && row.dataset.value === running);
            });
        }

        // The drain lease of `key` (Lease.LOCK_PREFIX + the job's curatorId):
        // onLock(lock) with the live lock, or null, now and on every change. A
        // lock that stops being renewed runs out unwritten, so a timer reads it
        // again as it expires.
        function watchLock(key, signal, onLock) {
            let timer = 0;
            const read = () => chrome.storage.local.get([key], (res) => {
                if (signal.aborted) return;
                const lock = res && res[key];
                const left = lock ? (lock.expiresAt || 0) - Date.now() : 0;
                clearTimeout(timer);
                if (left > 0) timer = setTimeout(read, left + 50);
                onLock(left > 0 ? lock : null);
            });
            const onChanged = (changes, area) => { if (area === 'local' && changes[key]) read(); };
            chrome.storage.onChanged.addListener(onChanged);
            signal.addEventListener('abort', () => {
                clearTimeout(timer);
                chrome.storage.onChanged.removeListener(onChanged);
            }, { once: true });
            read();
        }

        // The check that stands in for the logo a moment after a pick.
        function flash(btn) {
            // Disabled, the button lets go of a keyboard focus: it takes it back after.
            const had = document.activeElement === btn;
            btn.disabled = true;
            btn.classList.add('ilap-done');
            setTimeout(() => {
                btn.classList.remove('ilap-done');
                btn.disabled = false;
                if (had && document.activeElement === document.body) btn.focus();
            }, 1600);
        }

        // Wire open/close, option picking, the cross on a queued row, and dismissal
        // (outside click + scroll/resize reposition guard — the fixed menu would
        // otherwise detach from the button).
        //   redraw()         draws the menu from the queue as it is now, as it opens
        //   onPick(value)    a row was picked
        //   onRemove(value)  a queued row's cross was pressed
        function wire({ wrap, btn, menu, signal, redraw, onPick, onRemove }) {
            let fadeTimer = 0;
            btn.setAttribute('aria-haspopup', 'menu');
            btn.setAttribute('aria-expanded', 'false');
            const close = () => {
                clearTimeout(fadeTimer);
                menu.classList.remove('open', 'closing');
                btn.setAttribute('aria-expanded', 'false');
            };
            // The keyboard's way through the menu (accessibility): the rows that take
            // a pick and the crosses, in order. It sits on <body>, away from the
            // button, so Tab never reaches it: the button opens it onto its first item.
            const items = () => [...menu.querySelectorAll('.ilap-curator-opt:not(.active):not(.locked), .ilap-opt-del')];
            const focusItem = (i) => {
                const all = items();
                if (all.length) all[(i + all.length) % all.length].focus();
            };
            // A fading menu counts as closed: the button opens it again at once.
            const fadeOut = () => {
                menu.classList.add('closing');
                clearTimeout(fadeTimer);
                fadeTimer = setTimeout(close, FADE_MS);
            };
            // Our tooltip in place of the browser's: the button's name, under
            // it, on a hover or a keyboard focus, gone while the menu is open.
            // aria-hidden, since the name is the button's aria-label already.
            const tip = document.createElement('span');
            tip.id = TIP_ID;
            tip.className = 'ilap-cur-tip';
            tip.setAttribute('aria-hidden', 'true');
            document.body.appendChild(tip);
            const hideTip = () => tip.classList.remove('shown');
            const showTip = () => {
                if (isShown(menu)) return;
                tip.textContent = btn.getAttribute('aria-label') || '';
                const r = btn.getBoundingClientRect();
                const room = document.documentElement.clientWidth - tip.offsetWidth - 8;
                tip.style.top = (r.bottom + 6) + 'px';
                tip.style.left = Math.max(8, Math.min(r.left + (r.width - tip.offsetWidth) / 2, room)) + 'px';
                tip.classList.add('shown');
            };
            btn.addEventListener('mouseenter', showTip);
            btn.addEventListener('mouseleave', hideTip);
            btn.addEventListener('focus', () => { if (btn.matches(':focus-visible')) showTip(); });
            btn.addEventListener('blur', hideTip);
            signal.addEventListener('abort', () => tip.remove(), { once: true });

            const open = () => {
                hideTip();
                close();
                redraw();
                menu.classList.add('open');
                btn.setAttribute('aria-expanded', 'true');
                place(btn, menu);
            };
            signal.addEventListener('abort', () => clearTimeout(fadeTimer), { once: true });

            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (!e.isTrusted) return; // real clicks only — a page script can't open the menu
                if (btn.disabled) return;
                const shown = isShown(menu);
                shown ? close() : open();
                if (!shown && e.detail === 0) focusItem(0);   // Enter or Space on the button
            });
            btn.addEventListener('keydown', (e) => {
                if (!e.isTrusted || e.key !== 'ArrowDown' || btn.disabled) return;
                e.preventDefault();
                if (!isShown(menu)) open();
                focusItem(0);
            });

            // A row picked, or a cross pressed, by a real click or a real key.
            // `byKey`: after a pick the focus goes back to the button, after a
            // removal to the same row once the sync has redrawn the menu.
            let refocus = null;
            const activate = (target, byKey) => {
                const opt = target.closest('.ilap-curator-opt');
                if (!opt) return;
                const value = opt.getAttribute('data-value');
                // The cross: that filter's job leaves the queue. The menu stays open,
                // and the storage sync redraws it (what the job locked is free again).
                if (target.closest('[data-act="remove"]')) {
                    if (byKey) refocus = value;
                    onRemove(value);
                    return;
                }
                if (opt.classList.contains('active') || opt.classList.contains('locked')) return;
                fadeOut();
                onPick(value);
                if (byKey) btn.focus();
            };
            menu.addEventListener('click', (e) => {
                if (!e.isTrusted) return; // real clicks only — a page script can't stage a bulk job
                activate(e.target, false);
            });
            menu.addEventListener('keydown', (e) => {
                if (!e.isTrusted) return; // real keys only, as the clicks
                const i = items().indexOf(document.activeElement);
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                    e.preventDefault();
                    focusItem(i + (e.key === 'ArrowDown' ? 1 : -1));
                } else if (e.key === 'Home' || e.key === 'End') {
                    e.preventDefault();
                    focusItem(e.key === 'Home' ? 0 : -1);
                } else if (e.key === 'Escape') {
                    e.preventDefault();
                    close();
                    btn.focus();
                } else if (e.key === 'Tab') {
                    close();
                } else if ((e.key === 'Enter' || e.key === ' ') && i >= 0) {
                    e.preventDefault();
                    activate(document.activeElement, true);
                }
            });
            const redrawn = new MutationObserver(() => {
                if (refocus === null || !menu.classList.contains('open')) return;
                const row = menu.querySelector(`.ilap-curator-opt[data-value="${refocus}"]`);
                refocus = null;
                if (row && !row.matches('.active, .locked')) row.focus();
                else if (items().length) focusItem(0);
                else btn.focus();
            });
            redrawn.observe(menu, { childList: true });
            signal.addEventListener('abort', () => redrawn.disconnect(), { once: true });

            // These outlive the button's nodes: bound to the injection's AbortController
            // so a master-toggle removal takes them along.
            document.addEventListener('click', (e) => {
                if (!menu.contains(e.target) && !wrap.contains(e.target)) close();
            }, { signal });
            window.addEventListener('scroll', () => { close(); hideTip(); }, { capture: true, signal });
            window.addEventListener('resize', () => { close(); hideTip(); }, { signal });
        }

        return { rowsHtml, build, buttonHtml, name, place, mark, flash, watchLock, wire, isShown };
    }

    window.ILAP.Curator.createButtonMenu = createButtonMenu;
})();
