// SPDX-License-Identifier: GPL-3.0-or-later
(function() {
    'use strict';

    const Sanitizer = window.ILAP.Sanitizer;
    const t = window.ILAP.t;
    // Real user input only, for every toast control. They sit in the page's DOM,
    // so a page script can call .click() on them; every other surface in the
    // extension already refuses a synthetic event (curator menu, MI gestures, the
    // popup panel), and Run / Disable are the heaviest of the lot — Run starts a
    // paced but unattended ignore run, Disable writes a setting.
    const realInput = window.ILAP.realInput;

    // A toast comes in and goes, and a card's micro-badge goes, in TOAST_MS, or
    // at once with reduced motion. One on its way out has no ids any more (the
    // E2E suite finds the toast by #ilap-toast, a new one may already be in)
    // and takes no clicks.
    const TOAST_MS = 200;
    const still = (el) => !el.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    function fadeOut(el) {
        if (still(el)) { el.remove(); return; }
        el.removeAttribute('id');
        el.querySelectorAll('[id]').forEach(n => n.removeAttribute('id'));
        el.style.pointerEvents = 'none';
        el.animate([{ opacity: getComputedStyle(el).opacity }, { opacity: 0 }],
            { duration: TOAST_MS, easing: 'ease', fill: 'forwards' })
            .finished.then(() => el.remove(), () => el.remove());
    }

    // The colours of a lock the user can lift: the sale's queue reward, theirs
    // to earn. An orange-to-gold outline, since Steam's Next button is itself gold.
    const LOCK = '#ff7a1a';
    const LOCK_TO = '#ffd23f';

    // Steam's Next button is a flag (a box plus an arrow drawn by ::after), and a
    // border or box-shadow would trace its box, not the flag. So the outline is
    // an SVG filter: the painted shape's alpha dilated by 2px (even on every
    // side), filled with the gradient, a soft glow under it, the button on top.
    // Defined once per page, in a hidden <svg> CSS can reach by id.
    const LOCK_FILTER_ID = 'ilap-lock-outline';
    const LOCK_GRADIENT = 'data:image/svg+xml,' + encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="10" preserveAspectRatio="none">'
        + `<defs><linearGradient id="g"><stop offset="0" stop-color="${LOCK}"/>`
        + `<stop offset="1" stop-color="${LOCK_TO}"/></linearGradient></defs>`
        + '<rect width="100" height="10" fill="url(#g)"/></svg>');
    let lockFilter = null;
    function ensureLockFilter() {
        if (lockFilter && lockFilter.isConnected) return;
        const NS = 'http://www.w3.org/2000/svg';
        lockFilter = document.createElementNS(NS, 'svg');
        lockFilter.setAttribute('width', '0');
        lockFilter.setAttribute('height', '0');
        lockFilter.setAttribute('aria-hidden', 'true');
        lockFilter.style.position = 'absolute';
        // eslint-disable-next-line no-unsanitized/property -- a constant SVG filter of ours
        lockFilter.innerHTML = `
            <filter id="${LOCK_FILTER_ID}" x="-10%" y="-30%" width="120%" height="160%" color-interpolation-filters="sRGB">
                <feMorphology in="SourceAlpha" operator="dilate" radius="2" result="thick"/>
                <feImage href="${LOCK_GRADIENT}" preserveAspectRatio="none" result="grad"/>
                <feComposite in="grad" in2="thick" operator="in" result="ring"/>
                <feGaussianBlur in="ring" stdDeviation="3" result="glow"/>
                <feMerge><feMergeNode in="glow"/><feMergeNode in="ring"/><feMergeNode in="SourceGraphic"/></feMerge>
            </filter>`;
        document.body.appendChild(lockFilter);
    }

    function getModeLabel(mode) {
        return mode === 'all' ? t('mode_every_game') : t('mode_bad_reviews');
    }

    const TOOLTIP_BUILDERS = {
        NO_REVIEWS: ({ safeIconUrl, safeBadgeLabel }) => `
            <div style="display: flex; align-items: flex-start; gap: 6px; margin-bottom: 6px;">
                <img src="${safeIconUrl}" style="width: 14px; height: 14px; vertical-align: middle; flex-shrink: 0; margin-top: 1px;">
                <span>${Sanitizer.escapeHTML(t('no_reviews_explanation'))}</span>
            </div>
            <div style="display: flex; align-items: center; gap: 6px; margin-top: 8px;">
                <span style="color: #8f98a0; white-space: nowrap;">${Sanitizer.escapeHTML(t('ignore_criteria'))} -</span>
                <span style="background: #3d4a5d; color: #fff; padding: 2px 6px; border-radius: 3px; font-size: 10px; font-weight: bold;">
                    ${safeBadgeLabel}
                </span>
            </div>
        `,
        // A game the AI or Tags tab's HIGH level ignored whatever its reviews
        // (detail.by): what ignored it, and for a tag the matched tags.
        IGNORE: ({ safeIconUrl, safeBadgeLabel, detail }) => (detail && detail.by) ? `
            <div style="display: flex; align-items: center; gap: 6px;${detail.by === 'tag' ? ' margin-bottom: 8px;' : ''}">
                <img src="${safeIconUrl}" style="width: 14px; height: 14px; vertical-align: middle;">
                <span>${Sanitizer.escapeHTML(t(detail.by === 'tag' ? 'eq_ignored_tag' : 'eq_ignored_ai'))}</span>
            </div>
            ${detail.by === 'tag' ? `<div style="display: flex; align-items: center; flex-wrap: wrap; gap: 6px;">${(detail.tags || []).map(name =>
                `<span style="background: #3d4a5d; color: #fff; padding: 2px 6px; border-radius: 3px; font-size: 10px; font-weight: bold;">${Sanitizer.escapeHTML(name)}</span>`).join('')}</div>` : ''}
        ` : `
            <div style="display: flex; align-items: center; gap: 6px; margin-bottom: 8px;">
                <img src="${safeIconUrl}" style="width: 14px; height: 14px; vertical-align: middle;">
                <span>${Sanitizer.escapeHTML(t('ignored_by'))}</span>
            </div>
            <div style="display: flex; align-items: center; gap: 6px;">
                <span style="color: #8f98a0; white-space: nowrap;">${Sanitizer.escapeHTML(t('ignore_criteria'))} -</span>
                <span style="background: #3d4a5d; color: #fff; padding: 2px 6px; border-radius: 3px; font-size: 10px; font-weight: bold;">
                    ${safeBadgeLabel}
                </span>
            </div>
        `,
        // A game a list ignored, on its own page (manual-ignore/list-frame.js):
        // what ignored it, then the list's name and the day.
        LIST: ({ safeIconUrl, detail }) => {
            const chip = detail.name ? `<span style="background: #3d4a5d; color: #fff; padding: 2px 6px; border-radius: 3px; font-size: 10px; font-weight: bold;">${Sanitizer.escapeHTML(detail.name)}</span>` : '';
            const day = detail.date ? `<span style="color: #8f98a0; white-space: nowrap;">${Sanitizer.escapeHTML(detail.date)}</span>` : '';
            return `
            <div style="display: flex; align-items: center; gap: 6px;${chip || day ? ' margin-bottom: 8px;' : ''}">
                <img src="${safeIconUrl}" style="width: 14px; height: 14px; vertical-align: middle;">
                <span>${Sanitizer.escapeHTML(detail.text)}</span>
            </div>
            ${chip || day ? `<div style="display: flex; align-items: center; flex-wrap: wrap; gap: 6px;">${chip}${day}</div>` : ''}
        `;
        },
        WISHLIST: ({ safeIconUrl }) => `
            <div style="display: flex; align-items: center; gap: 6px;">
                <img src="${safeIconUrl}" style="width: 14px; height: 14px; vertical-align: middle;">
                <span style="color: #45A1FA;">${Sanitizer.escapeHTML(t('wishlist_kept'))}</span>
            </div>
        `,
        DEFAULT: ({ safeIconUrl, safeBadgeLabel }) => `
            <div style="display: flex; align-items: center; gap: 6px; margin-bottom: 8px;">
                <img src="${safeIconUrl}" style="width: 14px; height: 14px; vertical-align: middle;">
                <span style="color: #45A1FA;">${Sanitizer.escapeHTML(t('not_auto_ignored_by'))}</span>
            </div>
            <div style="display: flex; align-items: center; gap: 6px;">
                <span style="color: #8f98a0; white-space: nowrap;">${Sanitizer.escapeHTML(t('ignore_criteria'))} -</span>
                <span style="background: #3d4a5d; color: #fff; padding: 2px 6px; border-radius: 3px; font-size: 10px; font-weight: bold;">
                    ${safeBadgeLabel}
                </span>
            </div>
        `
    };

    // The card's own inline boxShadow/position from before applyVisuals first
    // touched it, so clearVisuals can put back what Steam had: Steam renders
    // #ignoreBtn with an inline `position: relative; display: flex`, which a
    // reset to '' would strip. One map for every ActionUI: the Queue Helper's and
    // the list frame's (manual-ignore/list-frame.js) draw on the same button.
    const inlineBefore = new WeakMap();

    // The data attribute the list frame keeps on the button while it shows.
    const LIST_MARK = 'ilapListFrame';

    class ActionUI {
        constructor(resourceService, themeColors, containerProviderFunc) {
            this.resources = resourceService;
            this.colors = themeColors;
            this.getContainer = containerProviderFunc;
            this._inlineBefore = inlineBefore;
            // OUR toast node. Everything inside it is reached through this
            // reference, never through document.getElementById: the toast lives in
            // the Steam page's DOM, and a page that plants its own
            // <div id="ilap-run-btn"> earlier in the document would otherwise take
            // our handler while the real button stayed dead. The ids are kept —
            // the E2E suite locates the toast by #ilap-toast.
            this._toast = null;
            // The locked Next button (showAdvanceLock) and what it had before.
            this._lock = null;
        }

        clearStartPrompt() {
            const prompt = this._toast;
            if (prompt && !prompt.querySelector('#ilap-stop-btn')) {
                fadeOut(prompt);
                this._toast = null;
            }
        }

        // Remove any Queue-Helper toast (start prompt OR running toast). Used when
        // the master switch is turned off live and automation is being torn down.
        removeToast() {
            if (this._toast) fadeOut(this._toast);
            this._toast = null;
        }

        // A new toast slides up into its corner as it fades in.
        _enter(toast) {
            document.body.appendChild(toast);
            this._toast = toast;
            if (!still(toast)) {
                toast.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }],
                    { duration: TOAST_MS, easing: 'ease' });
            }
        }

        // Undo applyVisuals (outline, micro-badge/tooltip, positioning) when the
        // switch goes off live. Steam's own ignore-button state stays: the game
        // really is ignored.
        clearVisuals() {
            const container = this.getContainer();
            if (!container) return;
            // Scoped to the card: .ilap-tooltip is shared with Manual-Ignore's plates.
            container.querySelectorAll('.ilap-micro-badge').forEach(fadeOut);
            container.querySelectorAll('.ilap-tooltip').forEach(el => el.remove());
            delete container.dataset[LIST_MARK];
            // Nothing recorded means applyVisuals never ran on this card, so these
            // inline styles are not ours to clear — restoring a default of '' would
            // strip whatever else put them there. Reachable: _setupListener runs
            // before the globalOn/queueOn gate, so a queue page that never drew a
            // verdict still answers a live master-off with clearVisuals().
            const before = this._inlineBefore.get(container);
            if (!before) return;
            container.style.boxShadow = before.boxShadow;
            container.style.position = before.position;
            this._inlineBefore.delete(container);
        }

        showStartPrompt(initialMode, handlers) {
            this.removeToast();

            const toast = document.createElement('div');
            toast.id = 'ilap-toast';
            toast.style.cssText = `
                position: fixed; bottom: 20px; right: 20px; background: #1b2838; color: #c7d5e0;
                padding: 12px 15px; border-radius: 4px; border: 1px solid #45A1FA; z-index: 99999;
                box-shadow: 0 5px 20px rgba(0,0,0,0.8); font-family: "Motiva Sans", Arial, Helvetica, sans-serif; min-width: 280px;
                display: flex; flex-direction: column; gap: 12px;
            `;

            const safeIconUrl = Sanitizer.escapeHTML(this.resources.getIconUrl('icon16.png'));
            const safeModeLabel = Sanitizer.escapeHTML(getModeLabel(initialMode));

            toast.innerHTML = `
                <div style="display: flex; justify-content: space-between; align-items: center;">
                    <div style="font-weight: bold; color: #fff; display: flex; align-items: center; gap: 8px;">
                        <img src="${safeIconUrl}" style="width:16px;">
                        ${Sanitizer.escapeHTML(t('queue_helper'))}
                    </div>
                    <div style="display: flex; align-items: center;">
                        <button type="button" id="ilap-disable-btn" style="font-family: inherit; font-size: 10px; color: #8f98a0; border: 1px solid #3d4a5d; padding: 3px 8px; border-radius: 3px; cursor: pointer; margin-right: 12px; background: transparent; transition: all 0.2s;">${Sanitizer.escapeHTML(t('disable'))}</button>
                        <button type="button" id="ilap-close-x" aria-label="${Sanitizer.escapeHTML(t('toast_close'))}" style="font-family: inherit; font-size: 14px; color: #8f98a0; cursor: pointer; line-height: 1; background: none; border: none; padding: 0;">✕</button>
                    </div>
                </div>

                <button id="ilap-run-btn" style="background: #5c7e10; color: white; border: none; padding: 10px; border-radius: 2px; cursor: pointer; font-size: 13px; font-weight: bold; display: flex; align-items: center; justify-content: center; gap: 8px;">
                    ${Sanitizer.escapeHTML(t('run_auto_ignore'))}
                    <span id="ilap-mode-badge" style="background: rgba(0,0,0,0.2); font-size: 10px; padding: 2px 6px; border-radius: 3px; color: #e1e1e1;">
                        [${safeModeLabel}]
                    </span>
                </button>
            `;

            this._enter(toast);

            toast.querySelector('#ilap-run-btn').onclick = realInput(handlers.onRun);

            const disableBtn = toast.querySelector('#ilap-disable-btn');
            disableBtn.onclick = realInput(() => { this.removeToast(); handlers.onDisable(); });
            
            disableBtn.onmouseenter = () => { 
                disableBtn.style.backgroundColor = '#d32f2f';
                disableBtn.style.color = '#fff'; 
                disableBtn.style.borderColor = '#d32f2f';
            };
            disableBtn.onmouseleave = () => { 
                disableBtn.style.backgroundColor = 'transparent'; 
                disableBtn.style.color = '#8f98a0'; 
                disableBtn.style.borderColor = '#3d4a5d';
            };

            const closeX = toast.querySelector('#ilap-close-x');
            closeX.onclick = realInput(() => this.removeToast());
            closeX.onmouseenter = () => closeX.style.color = '#fff';
            closeX.onmouseleave = () => closeX.style.color = '#8f98a0';
        }

        updateRunButtonMode(newMode) {
            const badge = this._toast && this._toast.querySelector('#ilap-mode-badge');
            if (badge) badge.textContent = `[${getModeLabel(newMode)}]`; 
        }

        showRunningToast(message, onStop) {
            this.removeToast();

            let toast = document.createElement('div');
            toast.id = 'ilap-toast';
            toast.style.cssText = `
                position: fixed; bottom: 20px; right: 20px; background: #1b2838; color: #fff;
                padding: 15px; border-radius: 4px; border: 1px solid transparent; z-index: 99999;
                box-shadow: 0 5px 20px rgba(0,0,0,0.8); font-family: "Motiva Sans", Arial, Helvetica, sans-serif; min-width: 250px;
                display: flex; flex-direction: column; gap: 10px;
            `;
            this._enter(toast);

            const { bold = '', text = '' } = message || {};
            const safeBold = bold ? `<b>${Sanitizer.escapeHTML(bold)}</b>` : '';
            const safeText = Sanitizer.escapeHTML(text);
            const messageHtml = safeBold ? `${safeBold} ${safeText}` : safeText;

            // eslint-disable-next-line no-unsanitized/property -- our markup, its text through escapeHTML
            toast.innerHTML = `
                <div style="font-size: 13px; line-height: 1.4;">${messageHtml}</div>
                <div style="display: flex; justify-content: flex-end;">
                    <button id="ilap-stop-btn" style="background: #d32f2f; color: white; border: none; padding: 4px 10px; border-radius: 2px; cursor: pointer; font-size: 11px; font-weight: bold;">${Sanitizer.escapeHTML(t('toast_stop'))}</button>
                </div>
            `;
            // The auto advance runs: a dashed line runs round the card, Stop in it.
            window.ILAP.marchingAnts(toast, 4);

            const btn = toast.querySelector('#ilap-stop-btn');
            btn.onclick = realInput(() => {
                btn.textContent = t('toast_stopped');
                btn.style.opacity = "0.7";
                btn.style.cursor = "default";
                onStop();
                // Out of the way at once (clicks pass through to the page), then a
                // short read of "Stopped" and a fade-out. A toast that replaced this
                // one meanwhile is not ours to remove.
                toast.style.pointerEvents = 'none';
                toast.style.transition = 'opacity 0.4s ease';
                setTimeout(() => { toast.style.opacity = '0'; }, 800);
                setTimeout(() => { if (this._toast === toast) this.removeToast(); }, 1200);
            });
        }

        showIgnoredToast(name, onStop) {
            this.showRunningToast({ bold: name, text: t('ignored_moving_next') }, onStop);
        }

        // Ignored, but the advance is the user's: the sale's queue reward is not
        // earned yet. Steam's Next button gets an orange-to-gold outline and, on
        // hover, says why below it — in place of Steam's own tooltip, which would
        // show on top of it.
        showAdvanceLock(nextBtn) {
            this.clearAdvanceLock();
            const area = nextBtn.parentElement;   // #nextInDiscoveryQueue, position: relative
            if (!area) return;
            const before = {
                filter: nextBtn.style.filter,
                steamTip: nextBtn.getAttribute('data-tooltip-text'),
                describedBy: nextBtn.getAttribute('aria-describedby'),
            };
            ensureLockFilter();
            nextBtn.style.filter = `url(#${LOCK_FILTER_ID})`;
            nextBtn.removeAttribute('data-tooltip-text');

            const tip = document.createElement('div');
            tip.className = 'ilap-advance-tip';
            tip.id = 'ilap-advance-tip';
            tip.setAttribute('role', 'tooltip');
            // Below the button itself: it is taller than the area it sits in.
            const below = nextBtn.offsetTop + nextBtn.offsetHeight + 10;
            tip.style.cssText = `position: absolute; top: ${below}px; right: 0; width: 280px; background: #171a21; color: #c7d5e0; padding: 8px 12px; border-radius: 4px; border: 1px solid ${LOCK}; font-size: 12px; line-height: 1.4; z-index: 1000; pointer-events: none; visibility: hidden; opacity: 0; transition: 0.15s; text-align: left;`;
            const safeIconUrl = Sanitizer.escapeHTML(this.resources.getIconUrl('icon16.png'));
            tip.innerHTML = `
                <div style="display: flex; align-items: flex-start; gap: 6px;">
                    <img src="${safeIconUrl}" alt="" style="width: 14px; height: 14px; flex-shrink: 0; margin-top: 2px;">
                    <span>${Sanitizer.escapeHTML(t('advance_locked_tip'))}</span>
                </div>`;
            area.appendChild(tip);
            nextBtn.setAttribute('aria-describedby', tip.id);

            const show = () => { tip.style.visibility = 'visible'; tip.style.opacity = '1'; };
            const hide = () => { tip.style.visibility = 'hidden'; tip.style.opacity = '0'; };
            // Hover, and keyboard focus: the reason must reach both.
            nextBtn.addEventListener('mouseenter', show);
            nextBtn.addEventListener('mouseleave', hide);
            nextBtn.addEventListener('focus', show);
            nextBtn.addEventListener('blur', hide);
            // Taking the attribute off is not enough once Next has been hovered:
            // Steam's tooltip code keeps the text it read then, and its
            // div.store_tooltip would show over ours (seen live). Its hover
            // handler rides `mouseover`, so that event stops on its way down to
            // the button; ours above is `mouseenter`, which this does not touch.
            const muteSteamTip = (e) => { if (nextBtn.contains(e.target)) e.stopPropagation(); };
            document.addEventListener('mouseover', muteSteamTip, true);
            this._lock = { nextBtn, tip, before, show, hide, muteSteamTip };
        }

        // Put Steam's Next button back the way it was.
        clearAdvanceLock() {
            const lock = this._lock;
            if (!lock) return;
            this._lock = null;
            lock.nextBtn.style.filter = lock.before.filter;
            if (lock.before.steamTip !== null) lock.nextBtn.setAttribute('data-tooltip-text', lock.before.steamTip);
            if (lock.before.describedBy !== null) lock.nextBtn.setAttribute('aria-describedby', lock.before.describedBy);
            else lock.nextBtn.removeAttribute('aria-describedby');
            lock.nextBtn.removeEventListener('mouseenter', lock.show);
            lock.nextBtn.removeEventListener('mouseleave', lock.hide);
            lock.nextBtn.removeEventListener('focus', lock.show);
            lock.nextBtn.removeEventListener('blur', lock.hide);
            document.removeEventListener('mouseover', lock.muteSteamTip, true);
            lock.tip.remove();
        }

        // `detail` is the list frame's: { text, name?, date? }, or for IGNORE
        // what overrode the reviews: null, { by: 'ai' } or { by: 'tag', tags }.
        applyVisuals(type, reasonMode, detail) {
            const container = this.getContainer();
            if (!container) return;
            // A list that ignored the game outranks the Queue Helper's verdict.
            if (type !== 'LIST' && container.dataset[LIST_MARK]) return;

            const theme = {
                'IGNORE': this.colors.RED_BG,
                'LIST': this.colors.RED_BG,
                'SPARE': this.colors.BLUE_BG,
                'NO_REVIEWS': this.colors.BLUE_BG,
                'WISHLIST': this.colors.BLUE_BG
            };
            const color = theme[type] || this.colors.BLUE_BG;

            if (!this._inlineBefore.has(container)) {
                this._inlineBefore.set(container, { boxShadow: container.style.boxShadow, position: container.style.position });
            }
            // The red rings, a list's and the helper's IGNORED, are 2 px: at 1 px on a
            // game's own page they merged into the button's edge, and only the badge showed.
            container.style.boxShadow = `0 0 0 ${type === 'LIST' || type === 'IGNORE' ? 2 : 1}px ${color}`;
            container.style.position = 'relative';

            if (type === 'IGNORE') {
                const inact = container.querySelector('.queue_btn_inactive');
                const act = container.querySelector('.queue_btn_active');
                if (inact) inact.style.display = 'none';
                if (act) act.style.display = 'block';
            }
            
            if (type === 'LIST') container.dataset[LIST_MARK] = '1';
            this._setupMicroBadge(container, type, color, reasonMode, detail);
        }

        _setupMicroBadge(container, type, color, reasonMode, detail) {
            container.querySelectorAll('.ilap-micro-badge, .ilap-tooltip').forEach(el => el.remove());
            
            const badge = document.createElement('div');
            badge.className = 'ilap-micro-badge';
            const badgeBg = type === 'IGNORE' || type === 'LIST' ? color : (this.colors.BADGE_BLUE_BG || color);
            // Anchored to the upper-right ~2/3 of the button (not centred), so the
            // plate reads as a corner tag rather than a banner across the middle.
            // Line height 1 and even padding centre the capitals in the plate:
            // the page's normal line left them a pixel low (4 px over, 3 under).
            badge.style.cssText = `position: absolute; top: -8px; left: 66%; transform: translateX(-50%); background: ${badgeBg}; color: white; font-size: 8px; line-height: 1; font-weight: 800; padding: 2px 6px; border-radius: 3px; z-index: 100; text-transform: uppercase; letter-spacing: 0.4px; white-space: nowrap; cursor: help;`;
            // Past-tense labels: the action has already happened on this card.
            const BADGE_LABELS = { 'NO_REVIEWS': 'NO REVIEWS', 'SPARE': 'SPARED', 'IGNORE': 'IGNORED', 'LIST': 'IGNORED', 'WISHLIST': 'ON WISHLIST' };
            badge.textContent = BADGE_LABELS[type] || type;

            const tooltip = document.createElement('div');
            tooltip.className = 'ilap-tooltip';
            tooltip.style.cssText = `position: absolute; bottom: 140%; right: -10px; background: #171a21; color: #c7d5e0; padding: 8px 12px; border-radius: 4px; border: 1px solid ${color}; min-width: 220px; font-size: 11px; z-index: 1000; pointer-events: none; visibility: hidden; opacity: 0; transition: 0.15s; text-align: left; line-height: 1.4;`;
            
            const safeIconUrl = Sanitizer.escapeHTML(this.resources.getIconUrl('icon16.png'));
            const safeBadgeLabel = Sanitizer.escapeHTML(getModeLabel(reasonMode));

            const builder = TOOLTIP_BUILDERS[type] || TOOLTIP_BUILDERS.DEFAULT;
            // eslint-disable-next-line no-unsanitized/property -- our markup, its text through escapeHTML
            tooltip.innerHTML = builder({ safeIconUrl, safeBadgeLabel, detail });

            container.appendChild(badge);
            container.appendChild(tooltip);
            
            badge.addEventListener('mouseenter', () => { tooltip.style.visibility = 'visible'; tooltip.style.opacity = '1'; });
            badge.addEventListener('mouseleave', () => { tooltip.style.visibility = 'hidden'; tooltip.style.opacity = '0'; });
        }
    }

    window.ILAP.Explore.UI = ActionUI;
})();