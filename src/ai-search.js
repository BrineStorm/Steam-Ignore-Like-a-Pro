// SPDX-License-Identifier: GPL-3.0-or-later
(function() {
    'use strict';

    // "Narrow by AI usage" in the right column of Steam's search (/search/),
    // under "Narrow by preferences": the AI tab's level slider as the popup
    // draws it (ui/popup_ai.js AiLevel, in a shadow root with ui/popup.css),
    // then the AI tab's switches as rows of Steam's own look, and a box the
    // search alone has, which hides AI games from the results. Everything but
    // that box is the AI tab's own settings, so either place follows the other.
    // Its words are in the page's language, or the panel's where we have none.
    //
    // Hiding is as Steam's "Hide ignored items": the rows stay in the page and
    // CSS takes them out (styles.css), all but the wishlisted and owned ones,
    // which Steam's script marks on the row. It marks a demo by the demo's own
    // appid, so the demos of such games are told by the page's account read
    // (manual-ignore/main.js), asked for once a demo went. Steam loads
    // more as the page scrolls, so a row is looked up in the packaged lists
    // before it is ever painted.

    const Settings = window.ILAP.Settings;
    const K = Settings.KEYS;
    const MAX = Settings.AI_LEVELS.MAX;

    const BLOCK_ID = 'ilap-ai-search';
    const ROW = 'a.search_result_row';
    // Steam's marks on a row: in the library, on the wishlist, or in the cart,
    // which has no wishlist mark beside it. styles.css keeps the same ones.
    const KEPT = '.ds_owned, .ds_wishlist, .ds_incart';
    // Steam's loader checks the page no sooner than 200 ms after its last
    // check, and not while a page loads.
    const TOP_UP_MS = 300;
    const READ_KEYS = [K.AI_LEVEL, K.AI_MAX_DRAIN, ...Object.values(Settings.AI_KEEP_KEYS), K.AI_SEARCH_HIDE, K.AI_SEARCH_COLLAPSED, K.AI_SEARCH_SEEN];

    // The host's inherited type is Steam's: reset here, the font is popup.css's :host.
    const CSS = `
        :host { display: block; color: var(--text); line-height: normal; text-align: left; }
        #ai-tab-pane { padding: 8px 8px 4px; }
    `;

    // Whether a row goes: the game it links to is an AI game, as the AI mark
    // has it (a demo's row links to its game), or every game of a bundle or
    // package is. `ids` is the row's data-ds-appid, `ai` ILAP.aiGames's Set.
    function isAiRow(href, ids, ai) {
        const app = /\/app\/(\d+)/.exec(href || '');
        const list = app ? [app[1]] : String(ids || '').split(',').filter(Boolean);
        return list.length > 0 && list.every(id => ai.has(Number(id)));
    }

    // The game a demo's row is for, or null for any other row. `demos` is
    // ILAP.aiDemos's Map. A demo the lists do not know yet may still link to its game.
    function gameOfDemo(href, ids, demos) {
        const id = Number(ids);
        if (!id) return null;
        const app = /\/app\/(\d+)/.exec(href || '');
        const game = demos.get(id) || (app && Number(app[1]));
        return game && game !== id ? game : null;
    }

    // The results less their AI games, rows still to come included.
    // `onGone()`: some of the rows just looked up went.
    // `readKept()` → Promise of the wishlisted and owned games, a Set of appid
    // numbers, or null when the read failed: the next rows ask again.
    class RowFilter {
        constructor(results, onGone, readKept) {
            this.results = results;
            this.onGone = onGone;
            this.readKept = readKept;
            this.kept = null;
            this.asking = false;
            this.ai = null;
            this.demos = null;
            this.observer = new MutationObserver(() => this._mark());
        }

        // `ai`: the games to hide, or null for none. `demos`: as gameOfDemo has it.
        set(ai, demos) {
            if (ai === this.ai) return;
            this.ai = ai;
            this.demos = demos;
            this.observer.disconnect();
            for (const row of this.results.querySelectorAll('[data-ilap-ai-row]')) delete row.dataset.ilapAiRow;
            if (!ai) return;
            this.observer.observe(this.results, { childList: true, subtree: true });
            this._mark();
        }

        _mark() {
            let gone = false, ask = false;
            for (const row of this.results.querySelectorAll(`${ROW}:not([data-ilap-ai-row])`)) {
                const ai = isAiRow(row.getAttribute('href'), row.dataset.dsAppid, this.ai) && !this._isKeptDemo(row);
                row.dataset.ilapAiRow = ai ? 'hide' : 'show';
                if (ai && !this.kept && this._gameOf(row)) ask = true;
                if (ai && !row.matches(KEPT)) gone = true;
            }
            if (ask) this._askKept();
            if (gone) this.onGone();
        }

        _gameOf(row) { return gameOfDemo(row.getAttribute('href'), row.dataset.dsAppid, this.demos); }

        _isKeptDemo(row) { return !!this.kept && this.kept.has(this._gameOf(row)); }

        // Demos that went before the answer come back with it.
        async _askKept() {
            if (this.asking) return;
            this.asking = true;
            this.kept = await this.readKept().catch(() => null);
            this.asking = false;
            for (const row of this.results.querySelectorAll('[data-ilap-ai-row="hide"]')) {
                if (this._isKeptDemo(row)) row.dataset.ilapAiRow = 'show';
            }
        }
    }

    // A box in Steam's look. Its state is aria-checked alone (styles.css):
    // Steam's script takes its own `checked` class off every filter row as it
    // reads a new address.
    const row = (id, key, tipKey) => `<div class="ilap-ais-fold" data-fold="${id}"><div class="tab_filter_control_row ilap-ais-row"
        data-box="${id}" role="checkbox" aria-checked="false" tabindex="0"${tipKey ? ` data-tip-key="${tipKey}"` : ''}>`
        + `<span class="tab_filter_control"><span class="tab_filter_label_container"><span class="tab_filter_control_checkbox"></span>`
        + `<span class="tab_filter_control_label" data-key="${key}"></span></span></span></div></div>`;

    class SearchBlock {
        // `deps.tips.watch()`: the hover tips of [data-ilap-tip] (FloatTip, manual-ignore/ui.js).
        // `deps.AiLevel`: the slider's class (ui/popup_ai.js), with its
        // `feedMax()` and `dropMax()`. `deps.save(patch)`: stores settings.
        // `pageLang`: the page's language as i18n.codeOf has it, or null.
        constructor(deps, pageLang) {
            for (const dep of ['AiLevel', 'feedMax', 'dropMax', 'save']) {
                if (!deps || typeof deps[dep] !== 'function') throw new TypeError('[ILAP] SearchBlock needs deps.' + dep);
            }
            if (!deps.tips || typeof deps.tips.watch !== 'function') throw new TypeError('[ILAP] SearchBlock needs deps.tips');
            this.tips = deps.tips;
            this.save = deps.save;
            this.pageLang = pageLang;
            this.t = (key) => window.ILAP.t(key, null, pageLang);
            this.hide = false;
            this.collapsed = false;
            // The boxes as shown, by their id.
            this.ticks = {};
            const el = document.createElement('div');
            el.id = BLOCK_ID;
            // eslint-disable-next-line no-unsanitized/property -- our markup, its text through escapeHTML
            el.innerHTML = `<div class="block ilap-ais-clip"><div class="block_header labs_block_header ilap-ais-head" role="button" tabindex="0"><div>`
                + `<span data-key="ai_search_title"></span><img class="ilap-ais-icon" src="${chrome.runtime.getURL('assets/icons/icon48.png')}" alt="" data-ilap-tip="Steam Ignore Like a Pro"></div></div>`
                + `<div class="ilap-ais-body"><div class="ilap-ais-clip"><div class="block_content"><div class="ilap-ais-level"></div><div class="ilap-ais-rows">`
                + row('hide', 'ai_search_hide', 'ai_search_hide_tip') + row('translation', 'ai_keep_translation')
                + row('ingame', 'ai_keep_ingame', 'ai_keep_ingame_tip')
                + row('drain', 'ai_max_drain') + row('removed', 'ai_keep_removed') + `</div></div></div></div></div>`;
            this.el = el;
            // The hiding box pulses until the block is first used, at the levels
            // that leave it off.
            this.seen = true;
            this.pulse = document.createElement('span');
            this.pulse.className = 'ilap-ais-pulse';
            el.querySelector('[data-box="hide"]').append(this.pulse);

            // Open, as the widget's (src/widget/main.js has the why).
            const shadow = el.querySelector('.ilap-ais-level').attachShadow({ mode: 'open' });
            const sheet = document.createElement('link');
            sheet.rel = 'stylesheet';
            sheet.href = chrome.runtime.getURL('ui/popup.css');
            // The block slides in once it can be drawn whole.
            const show = () => el.classList.add('shown');
            sheet.onload = sheet.onerror = show;
            const style = document.createElement('style');
            style.textContent = CSS;
            this.pane = document.createElement('div');
            this.pane.id = 'ai-tab-pane';
            shadow.append(sheet, style, this.pane);

            this.level = new deps.AiLevel(this.pane, {
                feedMax: deps.feedMax,
                dropMax: deps.dropMax,
                t: this.t,
                onPaint: (level, ticks) => this._paintRows(level, ticks),
            });
            this.relabel();
            this._listen();
        }

        _listen() {
            const target = (e) => e.target.closest('.ilap-ais-row, .ilap-ais-head');
            const act = (el) => {
                if (el.matches('.ilap-ais-row')) this._toggle(el);
                else {
                    // Folding shuts the slider's host.
                    if (!this.collapsed) this.level.dropDraft();
                    this.save({ [K.AI_SEARCH_COLLAPSED]: !this.collapsed });
                }
            };
            // Real user input only: Steam's "clear all" clicks filter rows by script.
            this.el.addEventListener('click', (e) => {
                if (!e.isTrusted) return;
                this._use();
                const el = target(e);
                if (el) act(el);
            });
            // The slider moved by keys.
            this.el.addEventListener('input', (e) => { if (e.isTrusted) this._use(); });
            this.el.addEventListener('keydown', (e) => {
                if (!e.isTrusted || (e.key !== 'Enter' && e.key !== ' ')) return;
                const el = target(e);
                if (!el) return;
                // A held Space too, which would scroll the page.
                e.preventDefault();
                if (e.repeat) return;
                this._use();
                act(el);
            });
        }

        _use() {
            if (!this.seen) this.save({ [K.AI_SEARCH_SEEN]: true });
        }

        // On, or off with a fade from where the pulse stands.
        _setPulse(on) {
            const el = this.pulse;
            if (on === el.classList.contains('on')) return;
            if (!on) el.style.opacity = getComputedStyle(el).opacity;
            el.classList.toggle('on', on);
            if (on) return;
            void el.offsetWidth;
            el.style.opacity = '';
        }

        _toggle(box) {
            const id = box.dataset.box;
            const on = this.ticks[id] = !this.ticks[id];
            // Shown at once. A box of a level that waits for its tick is
            // stored with it (AiLevel.setTick).
            box.setAttribute('aria-checked', String(on));
            if (id === 'hide') this.save({ [K.AI_SEARCH_HIDE]: on });
            else if (id === 'drain') this.level.setDrain(on);
            else this.level.setTick(id, on);
        }

        // Every word anew, and the slider.
        relabel() {
            this.el.lang = this.pageLang || window.ILAP.i18n.getLang();
            this.el.querySelectorAll('[data-key]').forEach(el => { el.textContent = this.t(el.dataset.key); });
            this.el.querySelectorAll('[data-tip-key]').forEach(el => {
                el.dataset.ilapTip = this.t(el.dataset.tipKey);
                el.setAttribute('aria-description', el.dataset.ilapTip);
            });
            // eslint-disable-next-line no-unsanitized/property -- our markup, its text through escapeHTML
            this.pane.innerHTML = this.level.html();
            this.level.built();
            this.level.paint();
            this.tips.watch();
        }

        // The stored settings.
        read(data) {
            this.hide = Settings.aiSearchHideOf(data);
            this.collapsed = data[K.AI_SEARCH_COLLAPSED] === true;
            this.seen = data[K.AI_SEARCH_SEEN] === true;
            this._setPulse(!this.seen && Settings.normalizeAiLevel(data[K.AI_LEVEL]) < Settings.AI_LEVELS.HIGH);
            this.el.classList.toggle('collapsed', this.collapsed);
            this.el.querySelector('.ilap-ais-head').setAttribute('aria-expanded', String(!this.collapsed));
            this.level.read(data);
        }

        // The AI tab's boxes for the level shown: the first two are fixed on
        // MAX, which has the lists' switch in their place, and the third is
        // HIGH's and MAX's.
        _paintRows(level, ticks) {
            this.ticks = Object.assign({ hide: this.hide, drain: this.level.drain }, ticks);
            const off = { translation: level === MAX, ingame: level === MAX, drain: level !== MAX, removed: level < Settings.AI_LEVELS.HIGH };
            this.el.querySelectorAll('.ilap-ais-fold').forEach(fold => {
                const id = fold.dataset.fold;
                fold.classList.toggle('off', off[id] === true);
                fold.firstElementChild.setAttribute('aria-checked', String(this.ticks[id]));
            });
        }
    }

    // A write nothing waits on. A page left open over an update has no storage.
    function save(patch) {
        try {
            chrome.storage.local.set(patch, () => void chrome.runtime.lastError);
        } catch (e) { /* no storage left in this tab */ }
    }

    function boot() {
        if (!/^\/search\/?$/.test(location.pathname)) return;
        const column = document.getElementById('additional_search_options');
        const results = document.getElementById('search_results');
        if (!column || !results) return;

        // Steam reloads the page for another language.
        const pageLang = window.ILAP.i18n.codeOf(document.documentElement.lang);
        let block = null;
        let masterOn = false;
        let reads = 0;
        let timer = null;
        // Rows went: Steam's own loader looks whether the page still fills the
        // window. It looks by itself after every page it loads, but a search's
        // first rows it has looked at before they go.
        const filter = new RowFilter(results, () => {
            clearTimeout(timer);
            timer = setTimeout(() => document.dispatchEvent(new Event('scroll')), TOP_UP_MS);
        }, async () => {
            const I = window.ILAP;
            if ((await I.SteamAuth.hasLiveSession()) !== true) return null;
            const map = await I.ManualIgnore.readAccount();
            return map && map.wishlist && map.owned ? new Set([...map.wishlist, ...map.owned].map(Number)) : null;
        });

        // The settings read whole on any change. A later read wins.
        const load = async () => {
            const turn = ++reads;
            const data = masterOn ? await chrome.storage.local.get(READ_KEYS) : {};
            const lists = Settings.aiSearchHideOf(data) ? await window.ILAP.loadPresets() : null;
            if (turn !== reads) return;
            if (lists) filter.set(window.ILAP.aiGames(lists, Settings.aiKeepOf(data)), window.ILAP.aiDemos(lists));
            else filter.set(null);
            if (!masterOn) {
                if (block) block.el.remove();
                block = null;
                return;
            }
            const isNew = !block;
            if (isNew) {
                block = new SearchBlock({
                    tips: window.ILAP.ManualIgnore.pageTips(),
                    AiLevel: window.ILAP_AiLevel,
                    feedMax: () => window.ILAP.AiMax.feed(),
                    dropMax: () => window.ILAP.AiMax.drop(),
                    save,
                }, pageLang);
            }
            block.read(data);
            if (!isNew) return;
            // Signed out, Steam has no preferences block: under the price then.
            const after = column.querySelector('#client_filter') || column.querySelector('[data-collapse-name="price"]');
            if (after) after.after(block.el);
            else column.prepend(block.el);
        };
        const reload = () => load().catch(e => console.warn('[ILAP] AI search block not read:', e));

        chrome.storage.onChanged.addListener((changes, area) => {
            if (area === 'local' && READ_KEYS.some(k => changes[k])) reload();
        });
        window.ILAP.i18n.onLangChange(() => { if (block && !pageLang) block.relabel(); });
        const setMaster = (on) => { masterOn = on; reload(); };
        window.ILAP.MasterSwitch.watch({ onInit: setMaster, onChange: setMaster });
    }

    window.ILAP.AiSearch = { isAiRow, gameOfDemo, SearchBlock };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();
})();
