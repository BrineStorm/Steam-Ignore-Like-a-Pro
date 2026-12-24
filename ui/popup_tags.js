// SPDX-License-Identifier: GPL-3.0-or-later
(function() {
    'use strict';

    // The Tags tab's pane (ui/popup_tabs.js): a level for the games of the
    // picked Steam tags, Off to High as the AI tab's, a search over the tags
    // Steam lists (src/tag-catalog.js), named as Steam names them in the
    // panel's language, and the picked tags, each with its remove button.
    // Store pages act on them (manual-ignore/tag-games.js). Each level waits
    // for its tick, as in the AI tab. High has its shot's animation toggle,
    // stored on the click. The depth (how
    // many of a game's first tags count) is a row of numbered tags inside its
    // line, stored on the click. Off locks the depth, the search and the
    // picked tags. A tag the account already excludes in Steam's store
    // preferences shows greyed in the search, and picking it says so.

    const t = window.ILAP.t;
    const esc = window.ILAP.Sanitizer.escapeHTML;
    const Settings = window.ILAP.Settings;
    const K = Settings.KEYS;
    const LEVELS = Settings.AI_LEVELS;
    const Catalog = window.ILAP.TagCatalog;

    // The levels as the slider names them, Off to High, and each one's hint.
    const LEVEL_NAMES = ['off', 'ai_level_low', 'ai_level_medium', 'ai_level_high'];
    const LEVEL_HINTS = ['tags_hint_off', 'tags_hint_low', 'tags_hint_medium', 'tags_hint_high'];
    // Each level's key points, one per line, in the tip its name opens.
    const LEVEL_TIPS = ['tags_level_tip_off', 'tags_level_tip_low', 'tags_level_tip_medium', 'tags_level_tip_high'];
    // How many names the search offers at once.
    const SUGGEST_MAX = 8;
    // The tick's check mark (popup_ai.js).
    const SAVED_MS = 900;
    const SAVED_FADE_MS = 300;
    // The suggestions' fade as they shut.
    const LIST_OUT_MS = 120;
    // The AI tab's slider glide (popup_ai.js).
    const Slider = window.ILAP_LevelSlider;

    // A write nothing waits on (popup_ai.js save).
    function save(obj) {
        try {
            chrome.storage.local.set(obj, () => void chrome.runtime.lastError);
        } catch (e) { /* no storage left in this tab */ }
    }

    class TagsTab {
        // `opts.resizePane(mutate)`: the pane rebuilt in a new language, the
        // tab panel follows its height (TabBar.resize).
        constructor(root, opts) {
            this.opts = opts || {};
            this.pane = root.getElementById('tags-tab-pane');
            // The tab's glyph takes the level's colour.
            this.tab = root.getElementById('tab-tags');
            this._lang = null;
            this.level = LEVELS.OFF;
            this.ids = [];
            // The tags the account excludes in Steam's store preferences.
            this.excluded = new Set();
            this.shotAnim = true;
            this.top = Settings.DEFAULT_TAG_TOP;
            // A level other than the stored one, waiting for its tick, else null.
            this._draft = null;
            this._saved = false;
            // The suggestions shown and the one the arrow keys are on.
            this._hits = [];
            this._active = -1;
            // The suggestions' fade out, while it runs.
            this._fading = null;
            if (!this.pane) return;
            // Real user input only, as for the master switch: the widget's
            // shadow root is open to page script.
            this.pane.addEventListener('change', (e) => {
                if (!e.isTrusted) return;
                if (e.target.id === 'tags-shot-anim') {
                    this.shotAnim = e.target.checked;
                    save({ [K.TAG_SHOT_ANIM]: this.shotAnim });
                }
            });
            // A drag drafts each level the thumb passes, as on the AI tab, so a
            // re-render mid-drag paints the thumb where it is.
            this.pane.addEventListener('input', (e) => {
                if (e.isTrusted && e.target.id === 'tags-level') this._moveLevel(Number(e.target.value));
            });
            // Taken in hand mid-glide, the thumb moves by whole levels again.
            this.pane.addEventListener('pointerdown', (e) => {
                if (e.target.id === 'tags-level') Slider.stop(this, e.target);
            });
            this.pane.addEventListener('click', (e) => {
                if (!e.isTrusted) return;
                if (e.target.closest('#tags-level-ok')) { this._applyLevel(); return; }
                const depth = e.target.closest('.tags-depth-opt');
                if (depth) { this._setTop(Number(depth.dataset.top)); return; }
                const tick = e.target.closest('.ai-level-tick');
                if (tick) { this._moveLevel(Number(tick.dataset.level)); return; }
                const remove = e.target.closest('.tags-chip-x');
                if (remove) { this._remove(Number(remove.dataset.tag)); return; }
                const opt = e.target.closest('.tags-opt');
                if (opt) this._choose(Number(opt.dataset.tag));
            });
            // The search keeps its focus while an option takes the click.
            this.pane.addEventListener('mousedown', (e) => {
                if (e.target.closest('.tags-opt')) e.preventDefault();
            });
            this.pane.addEventListener('input', (e) => {
                if (e.isTrusted && e.target.id === 'tags-search') this._suggest();
            });
            this.pane.addEventListener('keydown', (e) => {
                if (e.isTrusted && e.target.id === 'tags-search') this._searchKey(e);
                if (e.isTrusted && e.target.closest('.tags-depth-opt')) this._depthKey(e);
            });
            // The depth under the pointer, shown on the row before its click.
            this.pane.addEventListener('pointerover', (e) => {
                const opt = e.target.closest('.tags-depth-opt');
                if (opt) this._paintTop(Number(opt.dataset.top));
                const chip = e.target.closest('.tags-chip');
                if (chip) this._chipTip(chip);
            });
            this.pane.addEventListener('pointerout', (e) => {
                const into = e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('.tags-depth');
                if (e.target.closest('.tags-depth') && !into) this._paintTop(0);
                const chip = e.target.closest('.tags-chip');
                if (chip && !chip.contains(e.relatedTarget)) this._chipTip(null);
            });
            this.pane.addEventListener('focusout', (e) => {
                if (e.target.id === 'tags-search' && !this.pane.contains(e.relatedTarget)) this._closeList();
            });
        }

        // The pane, from the popup's settings read (`data`), once the tags'
        // names are in. Built once per language, its level and tags then
        // follow storage. Settles once it is painted, so the tab opens full.
        // A failed read of the names is tried again on the next render.
        render(data) {
            if (!this.pane) return Promise.resolve();
            return Catalog.load().then(() => this._render(data));
        }

        _render(data) {
            this.level = Settings.normalizeTagLevel(data[K.TAG_LEVEL]);
            this.ids = Settings.normalizeTagIds(data[K.TAG_IDS]).filter(id => Catalog.has(id));
            const excluded = data[K.TAG_EXCLUDED];
            this.excluded = new Set(Array.isArray(excluded) ? excluded.filter(Number.isInteger) : []);
            this.shotAnim = Settings.isOn(data[K.TAG_SHOT_ANIM]);
            this.top = Settings.normalizeTagTop(data[K.TAG_TOP]);
            if (this._draft === this.level) this._draft = null;
            const lang = window.ILAP.i18n.getLang();
            if (this._lang !== lang) {
                const switched = !!this._lang;
                this._lang = lang;
                const paint = () => { this._build(); this._paint(); };
                if (switched && this.opts.resizePane) this.opts.resizePane(paint);
                else paint();
                return;
            }
            this._paint();
        }

        _build() {
            // The AI tab's slider on four ticks (popup.css --steps), and its
            // level tips, opened after a hold on a name.
            const tip = (i) => `<span class="ai-level-tip"><ul>`
                + t(LEVEL_TIPS[i]).split('\n').map(line => `<li>${esc(line)}</li>`).join('') + '</ul></span>';
            const ticks = LEVEL_NAMES.map((key, i) => `<span class="ai-level-tick" data-level="${i}" style="--i:${i}">`
                + `<span class="ai-level-name">${esc(t(key))}</span>${tip(i)}</span>`).join('');
            // The hints share one cell, so the pane keeps the tallest one's height.
            const hints = LEVEL_HINTS.map((key, i) =>
                `<div class="ai-level-hint" data-level="${i}">${esc(t(key))}</div>`).join('');
            const search = esc(t('tags_search'));
            // eslint-disable-next-line no-unsanitized/property -- our markup, its text through escapeHTML
            this.pane.innerHTML = `<div class="list-title tags-title-row"><span>${esc(t('tags_title'))}</span>`
                + `<span class="tags-steam" tabindex="0" role="note" aria-describedby="tags-steam-tip" hidden>Steam · <span class="tags-steam-n"></span>`
                + `<span class="tags-steam-tip" id="tags-steam-tip" role="tooltip"><b>${esc(t('tags_have'))}</b><span class="tags-steam-names"></span></span></span></div>`
                + `<div class="ai-level"><div class="ai-level-row"><div class="ai-level-track">`
                + `<input type="range" id="tags-level" min="${LEVELS.OFF}" max="${LEVELS.HIGH}" step="1" aria-label="${esc(t('tags_level'))}">`
                + `<div class="ai-level-ticks" aria-hidden="true">${ticks}<span class="ai-level-ghost"></span></div></div>`
                + `<button type="button" id="tags-level-ok" class="level-ok" aria-label="${esc(t('ai_level_apply'))}">`
                + `<span class="ok-save">${window.ILAP_Icons.SAVE}</span><span class="ok-check">${window.ILAP_Icons.CHECK}</span></button></div>`
                + `<div class="ai-level-hints" aria-live="polite">${hints}</div></div>`
                + `<div class="tags-shot"><span id="tags-shot-label">${esc(t('ai_shot_anim'))}</span>`
                + `<label class="switch switch-sm"><input type="checkbox" id="tags-shot-anim" aria-labelledby="tags-shot-label">`
                + `<span class="slider" aria-hidden="true"></span></label></div>`
                + this._depthRow()
                + `<div class="tags-find"><input type="text" id="tags-search" role="combobox" autocomplete="off" spellcheck="false"`
                + ` aria-autocomplete="list" aria-expanded="false" aria-controls="tags-suggest" placeholder="${search}" aria-label="${search}">`
                + `<ul id="tags-suggest" class="tags-suggest" role="listbox" aria-label="${search}" hidden></ul></div>`
                + `<ul class="tags-picked" aria-label="${esc(t('tags_picked'))}"></ul>`
                + `<div class="tags-none">${esc(t('tags_none'))}</div>`
                + `<div class="tags-chip-tip" aria-hidden="true"></div>`;
            Slider.preview(this.pane.querySelector('.ai-level-track'), this.pane.querySelector('#tags-level'), LEVELS.HIGH);
        }

        // The tags the account excludes in its Steam store preferences, read
        // only: they count at every level, and Steam is where they change.
        // Their count by the title, their names in its tip, one a line: the
        // pane has no height to spare for them under the chips.
        _paintSteam() {
            const names = [...this.excluded].filter(id => Catalog.has(id))
                .map(id => Catalog.name(id, this._lang)).sort((a, b) => a.localeCompare(b, this._lang));
            const mark = this.pane.querySelector('.tags-steam');
            mark.hidden = !names.length;
            const n = names.length.toLocaleString(this._lang);
            mark.querySelector('.tags-steam-n').textContent = n;
            mark.setAttribute('aria-label', 'Steam · ' + n);
            mark.querySelector('.tags-steam-names').textContent = names.join('\n');
        }

        // "Check a game's top {n} tags" with the numbered tags at {n}, one
        // radio each, named with its number in the line.
        _depthRow() {
            const [pre, post = ''] = t('tags_top').split('{n}');
            const opts = Array.from({ length: Settings.TAG_TOP_MAX }, (_, i) => {
                const n = i + 1;
                return `<button type="button" class="tags-depth-opt" role="radio" data-top="${n}" aria-label="${esc(t('tags_top', { n }))}">`
                    + `<svg viewBox="0 0 20 20" width="22" height="22" aria-hidden="true"><path class="tag-body" d="${window.ILAP_Icons.TAG_PATH}"/>`
                    + `<circle cx="6.1" cy="6.1" r="1.25"/><text x="11" y="11.2">${n}</text></svg></button>`;
            }).join('');
            return `<div class="tags-top"><span id="tags-top-pre">${esc(pre.trim())}</span>`
                + `<div class="tags-depth" role="radiogroup" aria-labelledby="tags-top-pre tags-top-post">${opts}</div>`
                + `<span id="tags-top-post">${esc(post.trim())}</span></div>`;
        }

        // The slider moved to a level, or its name clicked. A level other
        // than the stored one waits for its tick, as on the AI tab.
        _moveLevel(level) {
            if (!Number.isInteger(level) || level < LEVELS.OFF || level > LEVELS.HIGH) return;
            if (this._draft === level) return;
            this._endSaved();
            this._draft = level === this.level ? null : level;
            this._paint();
        }

        // The tick stores the level. Its floppy turns into a check mark, which
        // stays SAVED_MS and then goes with the button (popup_ai.js AiLevel._apply).
        _applyLevel() {
            if (this._draft === null) return;
            this.level = this._draft;
            this._draft = null;
            save({ [K.TAG_LEVEL]: this.level });
            this._endSaved();
            this._saved = true;
            this._paint();
            this.pane.querySelector('#tags-level-ok').classList.add('saved');
            this._savedTimer = setTimeout(() => {
                this._saved = false;
                this._paint();
                this._savedTimer = setTimeout(() => this._endSaved(), SAVED_FADE_MS);
            }, SAVED_MS);
        }

        _endSaved() {
            clearTimeout(this._savedTimer);
            this._saved = false;
            const ok = this.pane && this.pane.querySelector('#tags-level-ok');
            if (ok) ok.classList.remove('saved');
        }

        // The Tags tab shut, or the widget's panel. A level with no tick is
        // dropped, and so are the suggestions.
        dropDraft() {
            if (!this.pane || !this.pane.querySelector('#tags-search')) return;
            this._closeList();
            if (this._draft === null) return;
            this._draft = null;
            this._paint();
        }

        // A numbered tag clicked, or reached by the arrow keys.
        _setTop(top) {
            if (!Number.isInteger(top) || top < 1 || top > Settings.TAG_TOP_MAX || top === this.top) return;
            this.top = top;
            save({ [K.TAG_TOP]: top });
            this._paintTop(0);
        }

        // The arrow keys, Home and End move the depth and the focus with it.
        _depthKey(e) {
            const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
            const top = e.key === 'Home' ? 1 : e.key === 'End' ? Settings.TAG_TOP_MAX
                : step ? Math.min(Settings.TAG_TOP_MAX, Math.max(1, this.top + step)) : 0;
            if (!top) return;
            e.preventDefault();
            this._setTop(top);
            this.pane.querySelectorAll('.tags-depth-opt')[top - 1].focus();
        }

        // Tags 1 to the depth filled. `preview`, the one under the pointer:
        // the ones it adds half filled, the ones it drops faded.
        _paintTop(preview) {
            this.pane.querySelectorAll('.tags-depth-opt').forEach((el, i) => {
                const n = i + 1;
                el.classList.toggle('on', n <= this.top);
                el.classList.toggle('pv', n > this.top && n <= preview);
                el.classList.toggle('pv-off', preview > 0 && n > preview && n <= this.top);
                el.setAttribute('aria-checked', String(n === this.top));
                el.tabIndex = n === this.top && !el.disabled ? 0 : -1;
            });
        }

        _pick(id) {
            if (!Catalog.has(id) || this.excluded.has(id) || this.ids.includes(id) || this.ids.length >= Settings.MAX_TAGS) return;
            this.ids = this.ids.concat(id);
            save({ [K.TAG_IDS]: this.ids });
            this.pane.querySelector('#tags-search').value = '';
            this._closeList();
            this._repaint();
        }

        // The focus goes to the next tag's remove button, else the search.
        _remove(id) {
            const at = this.ids.indexOf(id);
            if (at < 0) return;
            this.ids = this.ids.filter(x => x !== id);
            save({ [K.TAG_IDS]: this.ids });
            this._repaint();
            const buttons = this.pane.querySelectorAll('.tags-chip-x');
            (buttons[Math.min(at, buttons.length - 1)] || this.pane.querySelector('#tags-search')).focus();
        }

        // A paint that may change the pane's height (a row of chips, the line
        // with none): the tab panel follows it with a motion (TabBar.resize).
        _repaint() {
            if (this.opts.resizePane) this.opts.resizePane(() => this._paint());
            else this._paint();
        }

        // The tags whose name has what the search says. None: the list says so
        // in its one row, once the search is long enough to look inside names
        // (TagCatalog.inside). A picked tag, and a tag the account excludes on
        // Steam, shows greyed (the latter with its tip), and Enter starts on
        // the first one that can be picked.
        _suggest() {
            const input = this.pane.querySelector('#tags-search');
            const query = input.value.trim();
            this._hits = query ? Catalog.search(query, this._lang, SUGGEST_MAX) : [];
            const pickable = this._hits.findIndex(id => !this.excluded.has(id) && !this.ids.includes(id));
            this._active = pickable >= 0 ? pickable : (this._hits.length ? 0 : -1);
            const list = this.pane.querySelector('#tags-suggest');
            this._stopFade(list);
            const none = !!query && !this._hits.length && Catalog.inside(query);
            // eslint-disable-next-line no-unsanitized/property -- our markup, its text through escapeHTML
            list.innerHTML = none ? `<li class="tags-nomatch" role="option" aria-disabled="true">${esc(t('tags_no_match'))}</li>`
                : this._hits.map(id => {
                    const have = this.excluded.has(id);
                    const added = !have && this.ids.includes(id);
                    return `<li class="tags-opt${have ? ' tags-have' : ''}${added ? ' tags-added' : ''}" role="option"`
                        + ` id="tags-opt-${id}" data-tag="${id}" aria-selected="false"${have || added ? ' aria-disabled="true"' : ''}>`
                        + esc(Catalog.name(id, this._lang))
                        + (have ? `<span class="tags-have-tip">${esc(t('tags_have'))}</span>` : '') + '</li>';
                }).join('');
            list.hidden = !this._hits.length && !none;
            input.setAttribute('aria-expanded', String(this._hits.length > 0));
            this._paintActive();
        }

        // The list fades out as it shuts. A search typed meanwhile takes it back.
        _closeList() {
            this._hits = [];
            this._active = -1;
            const list = this.pane.querySelector('#tags-suggest');
            const end = () => { list.hidden = true; list.innerHTML = ''; };
            if (this._fading) {
                // Already on its way out.
            } else if (list.hidden || !list.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
                end();
            } else {
                list.style.pointerEvents = 'none';
                const fade = this._fading = list.animate([{ opacity: 1 }, { opacity: 0 }],
                    { duration: LIST_OUT_MS, easing: 'ease-in', fill: 'forwards' });
                fade.finished.then(() => {
                    if (fade !== this._fading) return;
                    end();
                    this._stopFade(list);
                }).catch(() => {});
            }
            const input = this.pane.querySelector('#tags-search');
            input.setAttribute('aria-expanded', 'false');
            input.removeAttribute('aria-activedescendant');
        }

        _stopFade(list) {
            if (!this._fading) return;
            const fade = this._fading;
            this._fading = null;
            fade.cancel();
            list.style.pointerEvents = '';
        }

        // Up and Down walk the suggestions, Enter picks the one walked to,
        // Escape empties the search and keeps the panel open.
        _searchKey(e) {
            const n = this._hits.length;
            if (e.key === 'Escape' && (n || e.target.value)) {
                e.preventDefault();
                e.stopPropagation();
                e.target.value = '';
                this._closeList();
            } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && n) {
                e.preventDefault();
                this._active = (this._active + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
                this._paintActive();
            } else if (e.key === 'Enter' && this._active >= 0) {
                e.preventDefault();
                this._choose(this._hits[this._active]);
            }
        }

        // A suggestion clicked, or Enter on it. A tag the account excludes on
        // Steam shows its tip at once, a picked one blinks its chip, any
        // other is picked.
        _choose(id) {
            if (this.excluded.has(id)) {
                this.pane.querySelectorAll('.tags-have.tip-on').forEach(el => el.classList.remove('tip-on'));
                const opt = this.pane.querySelector(`#tags-opt-${id}`);
                if (opt) opt.classList.add('tip-on');
            } else if (this.ids.includes(id)) {
                this._blinkChip(id);
            } else {
                this._pick(id);
            }
        }

        // A chip whose name is cut short shows it in full above the chip, inside
        // the pane. Any other chip, or none, hides the tip.
        _chipTip(chip) {
            const tip = this.pane.querySelector('.tags-chip-tip');
            const name = chip && chip.querySelector('.tags-chip-name');
            if (!name || name.scrollWidth <= name.clientWidth) { tip.classList.remove('on'); return; }
            tip.textContent = name.textContent;
            const pad = parseFloat(getComputedStyle(this.pane).paddingLeft);
            tip.style.left = Math.max(pad, Math.min(chip.offsetLeft, this.pane.clientWidth - pad - tip.offsetWidth)) + 'px';
            tip.style.top = (chip.offsetTop - tip.offsetHeight - 2) + 'px';
            tip.classList.add('on');
        }

        // The chip of a tag already picked, blinked.
        _blinkChip(id) {
            const chip = this.pane.querySelector(`.tags-chip[data-tag="${id}"]`);
            if (!chip) return;
            chip.classList.remove('blink');
            void chip.offsetWidth;
            chip.classList.add('blink');
            chip.addEventListener('animationend', () => chip.classList.remove('blink'), { once: true });
        }

        _paintActive() {
            const input = this.pane.querySelector('#tags-search');
            input.removeAttribute('aria-activedescendant');
            this.pane.querySelectorAll('.tags-opt').forEach((el, i) => {
                const on = i === this._active;
                el.setAttribute('aria-selected', String(on));
                el.classList.toggle('active', on);
                if (on) input.setAttribute('aria-activedescendant', el.id);
            });
        }

        // The slider's colour, its name in bold and the hint for `level`. A
        // drag paints them as the thumb passes. The thumb and the fill are
        // the glide's (popup_ai.js), or the drag's.
        _paintSlider(level) {
            const slider = this.pane.querySelector('#tags-level');
            slider.setAttribute('aria-valuetext', t(LEVEL_NAMES[level]));
            this.pane.querySelector('.ai-level').dataset.level = String(level);
            this.pane.querySelectorAll('.ai-level-tick').forEach(el => {
                el.classList.toggle('on', Number(el.dataset.level) === level);
            });
            this.pane.querySelectorAll('.ai-level-hint').forEach(el => {
                el.classList.toggle('shown', Number(el.dataset.level) === level);
            });
        }

        // The slider, the hint, the tick and the picked tags, for the level
        // waiting for its tick or else the stored one.
        _paint() {
            if (!this.pane.querySelector('#tags-search')) return;
            const level = this._draft !== null ? this._draft : this.level;
            Slider.slide(this, this.pane.querySelector('#tags-level'), level, LEVELS.HIGH);
            this._paintSlider(level);
            const ok = this.pane.querySelector('#tags-level-ok');
            ok.classList.toggle('shown', this._draft !== null || this._saved);
            ok.disabled = this._draft === null;
            const high = level === LEVELS.HIGH;
            this.pane.querySelector('.tags-shot').classList.toggle('tags-dim', !high);
            const anim = this.pane.querySelector('#tags-shot-anim');
            anim.checked = this.shotAnim;
            anim.disabled = !high;
            // Off: the depth, the search and the picked tags stay as they are.
            const off = level === LEVELS.OFF;
            for (const sel of ['.tags-top', '.tags-find', '.tags-picked']) {
                this.pane.querySelector(sel).classList.toggle('tags-dim', off);
            }
            this.pane.querySelectorAll('.tags-depth-opt').forEach(el => { el.disabled = off; });
            this._paintTop(0);
            if (off) this._closeList();
            // Rebuilt only when the tags change, so a remove button keeps its focus.
            const picked = this.pane.querySelector('.tags-picked');
            if (picked.dataset.ids !== this.ids.join(',')) {
                picked.dataset.ids = this.ids.join(',');
                // eslint-disable-next-line no-unsanitized/property -- our markup, its text through escapeHTML
                picked.innerHTML = this.ids.map(id => {
                    const name = Catalog.name(id, this._lang);
                    return `<li class="tags-chip" data-tag="${id}"><span class="tags-chip-name">${esc(name)}</span>`
                        + `<button type="button" class="tags-chip-x" data-tag="${id}" aria-label="${esc(t('tags_remove', { name }))}">`
                        + `${window.ILAP_Icons.CLOSE}</button></li>`;
                }).join('');
                this._chipTip(null);
            }
            this.pane.querySelectorAll('.tags-chip-x').forEach(el => { el.disabled = off; });
            this.pane.querySelector('.tags-none').hidden = this.ids.length > 0;
            this._paintSteam();
            const search = this.pane.querySelector('#tags-search');
            const full = this.ids.length >= Settings.MAX_TAGS;
            // A field disabled under the focus drops it: the last tag's remove takes it.
            if ((full || off) && search.matches(':focus')) {
                const x = picked.querySelector('.tags-chip:last-child .tags-chip-x');
                if (x && !x.disabled) x.focus();
            }
            search.disabled = full || off;
            search.placeholder = full ? t('tags_full', { n: Settings.MAX_TAGS }) : t('tags_search');
            if (this.tab) this.tab.dataset.level = String(level);
        }
    }

    window.ILAP_TagsTab = { create: (root, opts) => new TagsTab(root, opts) };
})();
