// SPDX-License-Identifier: GPL-3.0-or-later
(function() {
    'use strict';

    // The AI tab's pane (ui/popup_tabs.js): the level slider and its apply
    // button, the shot picker of HIGH and MAX, and the three boxes that say
    // which kinds of AI games the AI lists have (data/presets.json → aikeep and
    // airemoved), the third on HIGH and MAX only. MAX shows its own pane: the
    // switch for its lists and the third box again. The lists drawer (popup_presets.js) counts and queues the AI
    // lists by the stored boxes, and so does MAX (src/ai-max.js).

    const t = window.ILAP.t;
    const esc = window.ILAP.Sanitizer.escapeHTML;
    const Settings = window.ILAP.Settings;
    const K = Settings.KEYS;

    // The AI tab's checkboxes, by their kind (presets.js aiGames).
    const KEEP_KEY = Settings.AI_KEEP_KEYS;
    // Whether a kind's box is ticked while the lists leave its games out
    // (`kept`), and the other way round. The first two boxes keep games, the
    // third goes on ignoring them, so it is ticked while they are not kept.
    const tickOf = (kind, kept) => (kind === 'removed' ? !kept : kept);
    const LEVELS = Settings.AI_LEVELS;
    // The AI tab's levels as the slider names them, in its order.
    const LEVEL_NAMES = ['off', 'ai_level_low', 'ai_level_medium', 'ai_level_high', 'ai_level_max'];
    const LEVEL_HINTS = ['ai_level_hint_off', 'ai_level_hint_low', 'ai_level_hint_medium', 'ai_level_hint_high', 'ai_level_hint_max'];
    // Each level's key points, one per line, in the tip its name opens.
    const LEVEL_TIPS = ['ai_level_tip_off', 'ai_level_tip_low', 'ai_level_tip_medium', 'ai_level_tip_high', 'ai_level_tip_max'];
    // How long the save button shows its check mark once the level is stored,
    // and how long it then takes to go (popup.css .level-ok).
    const SAVED_MS = 900;
    const SAVED_FADE_MS = 300;
    // How long the slider's thumb takes to glide to a level picked by its name.
    const GLIDE_MS = 200;
    // The HIGH level's shot styles (Settings.SHOTS): each one's name, and the
    // text its thumbnail shows (the rest are drawn in popup.css). The emoji
    // are the system's own, drawn by its emoji font. The emoji thumbnail shows
    // the picked one (Settings.SHOT_EMOJI), picked in a grid of its own. The
    // random one shows its name, as wide as the word takes.
    const SHOT_NAMES = {
        emoji: 'ai_shot_emoji', swipe: 'ai_shot_swipe', ai: 'ai_shot_ai',
        tomato: 'ai_shot_tomato', random: 'ai_shot_random',
    };
    // The emoji grid's columns, for the arrows' up and down.
    const EMOJI_COLS = 5;

    // A write nothing has to wait on, as TabBar keeps its tab (popup_tabs.js).
    // It settles once stored, or at once in a widget left behind by an update,
    // where storage throws and the click then does nothing with no error left
    // in the page's console.
    function save(obj) {
        return new Promise((resolve) => {
            try {
                chrome.storage.local.set(obj, () => { void chrome.runtime.lastError; resolve(); });
            } catch (e) { resolve(); /* no storage left in this tab */ }
        });
    }
    const SHOT_PICS = {
        // A still of shot.js's tomato: the splat, its seeds, a drip running down.
        tomato: '<svg viewBox="0 0 24 24"><path d="M10.6 13h2.2v6.2a1.1 1.1 0 0 1-2.2 0z" fill="#c41f13"/>'
            + '<circle cx="11.7" cy="19.6" r="1.6" fill="#c41f13"/>'
            + '<path d="m12 3.5 1.8 2.6 3-1.1-.4 3.2 3.1 1-2.3 2.2 1.9 2.6-3.2.3-.3 3.2-2.7-1.8L10 17.4 9 14.3l-3.2.2 1.2-3-2.8-1.5 2.8-1.7L5.8 5.3l3.2.6z"'
            + ' fill="#b8170e"/><circle cx="12" cy="10.6" r="4.6" fill="#e0392c"/>'
            + '<circle cx="4.6" cy="5" r=".9" fill="#c41f13"/><circle cx="19.8" cy="15.6" r="1" fill="#c41f13"/>'
            + '<g fill="#f7d36b" opacity=".85"><ellipse cx="10.4" cy="10" rx="1" ry=".6"/>'
            + '<ellipse cx="13.6" cy="11.4" rx="1" ry=".6" transform="rotate(40 13.6 11.4)"/>'
            + '<ellipse cx="11.8" cy="12.9" rx="1" ry=".6" transform="rotate(-30 11.8 12.9)"/></g>'
            + '<path d="m13.4 7.4.7-1.3 1.3.3-1 1 1.6.4-1.7.4-.5 1.2-.8-1-1.7-.2 1.5-.6z" fill="#3f8f2a"/></svg>',
    };

    // A level slider's thumb and its track's fill (--fill) glide to `level`
    // of `max` (GLIDE_MS, easing out), through any value on the way: a level
    // picked by its name or set from elsewhere. A drag or a key has already
    // put the thumb there. A new slider and reduced motion take the level at
    // once. `owner._glide` is the running glide. The AI tab's slider and the
    // Tags tab's (popup_tags.js) share it.
    function slideLevel(owner, slider, level, max) {
        // Read before the stop, which puts the thumb back on a whole step.
        // Under a preview (previewLevel) the glide starts at its ghost, so the
        // way the ghost has run is not run again.
        let from = Number(slider.value);
        const track = slider.parentElement;
        if (from !== level && track.classList.contains('previewing')) from = Number(track.style.getPropertyValue('--pv'));
        stopGlide(owner, slider);
        // On the track too, for the AI tab's flame on Max (popup.css .ai-flame).
        const fill = (v) => {
            slider.style.setProperty('--fill', String(v / max));
            slider.parentElement.style.setProperty('--fill', String(v / max));
        };
        const fresh = !('painted' in slider.dataset);
        slider.dataset.painted = '';
        if (fresh || from === level || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            slider.value = String(level);
            fill(level);
            return;
        }
        slider.step = 'any';
        const t0 = performance.now();
        const frame = (now) => {
            // A frame's time is when it began, which can be before the click.
            const p = Math.max(0, Math.min(1, (now - t0) / GLIDE_MS));
            const v = from + (level - from) * (1 - Math.pow(1 - p, 3));
            slider.value = String(v);
            fill(v);
            if (p < 1) { owner._glide = requestAnimationFrame(frame); return; }
            owner._glide = 0;
            slider.step = '1';
            slider.value = String(level);
        };
        owner._glide = requestAnimationFrame(frame);
    }

    // A glide stopped where it is, back on whole steps: a new level, or the
    // thumb taken in hand.
    function stopGlide(owner, slider) {
        if (!owner._glide) return;
        cancelAnimationFrame(owner._glide);
        owner._glide = 0;
        slider.step = '1';
    }

    // The level nearest the pointer over a slider's track, the slider or a
    // name (a name is its own level), previewed: .previewing, data-pv for
    // its colour and --pv for where it stands (popup.css). The preview starts
    // at the thumb and glides to each new nearest level as the thumb does.
    // Out of the track it stays where it stood while the ghost fades. A drag
    // or a touch shows its own level.
    function previewLevel(track, slider, max) {
        let at = 0, target = null, raf = 0;
        // Under the chosen level, the preview's colour lies over the chosen one's (popup.css).
        const put = (v) => {
            track.style.setProperty('--pv', String(v));
            track.classList.toggle('pv-under', v < Number(slider.value));
        };
        const glide = (level) => {
            target = level;
            track.dataset.pv = String(level);
            cancelAnimationFrame(raf);
            if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { at = level; put(at); return; }
            const from = at, t0 = performance.now();
            const frame = (now) => {
                const p = Math.max(0, Math.min(1, (now - t0) / GLIDE_MS));
                at = from + (level - from) * (1 - Math.pow(1 - p, 3));
                put(at);
                if (p < 1) raf = requestAnimationFrame(frame);
            };
            raf = requestAnimationFrame(frame);
        };
        const leave = () => {
            cancelAnimationFrame(raf);
            target = null;
            track.classList.remove('previewing');
        };
        track.addEventListener('pointermove', (e) => {
            if (e.buttons) { leave(); return; }
            const tick = e.target.closest('.ai-level-tick');
            const r = slider.getBoundingClientRect();
            const level = tick ? Number(tick.dataset.level)
                : Math.max(0, Math.min(max, Math.round((e.clientX - r.left - 7) / (r.width - 14) * max)));
            if (!track.classList.contains('previewing')) {
                at = Number(slider.value);
                put(at);
                track.classList.add('previewing');
            }
            if (level !== target) glide(level);
        });
        track.addEventListener('pointerleave', leave);
    }

    // The level slider with its save button and hints, and the boxes that go
    // with a level. The AI tab has one, and so has the block on Steam's search
    // page (src/ai-search.js). The host puts html() in `pane`, whose events are
    // listened to here, then calls built(), and read() on every change of the
    // stored settings.
    class AiLevel {
        // `opts.feedMax()`: MAX applied, once stored (ILAP.AiMax.feed queues
        // the next AI list). `opts.dropMax()`: a level under MAX stored
        // (ILAP.AiMax.drop takes MAX's lists off the queue).
        // `opts.onPaint(level, ticks, inResize)`: what the host shows for the
        // level waiting for its tick or else the stored one, `ticks` its boxes
        // by their kind.
        // `opts.t(key)`: the words, the panel's language by default.
        constructor(pane, opts) {
            for (const dep of ['feedMax', 'dropMax', 'onPaint']) {
                if (!opts || typeof opts[dep] !== 'function') throw new TypeError('[ILAP] AiLevel needs opts.' + dep);
            }
            this.pane = pane;
            this.opts = opts;
            this.t = opts.t || t;
            // The stored level and boxes, and the level the slider moved to
            // with the boxes it would set ({ level, keep }), until the tick
            // stores it. Null while the slider stands on the stored level.
            this.level = LEVELS.OFF;
            this.keep = { translation: false, ingame: false, removed: false };
            this._draft = null;
            // MAX's lists switched on, as last read (Settings.KEYS.AI_MAX_DRAIN).
            this.drain = true;
            // Real user input only, as for the master switch: the shadow root
            // is open to page script.
            pane.addEventListener('input', (e) => {
                if (e.isTrusted && e.target.id === 'ai-level') this._move(Number(e.target.value));
            });
            // Taken in hand mid-glide, the thumb moves by whole levels again.
            pane.addEventListener('pointerdown', (e) => {
                if (e.target.id === 'ai-level') stopGlide(this, e.target);
            });
            pane.addEventListener('click', (e) => {
                if (!e.isTrusted) return;
                const tick = e.target.closest('.ai-level-tick');
                if (tick) this._move(Number(tick.dataset.level));
                if (e.target.closest('#ai-level-ok')) this._apply();
            });
        }

        // The slider's markup.
        html() {
            // A level's name opens its tip after a hold (popup.css).
            const tip = (i) => `<span class="ai-level-tip"><ul>`
                + this.t(LEVEL_TIPS[i]).split('\n').map(line => `<li>${esc(line)}</li>`).join('') + '</ul></span>';
            const ticks = LEVEL_NAMES.map((key, i) =>
                `<span class="ai-level-tick" data-level="${i}" style="--i:${i}"><span class="ai-level-name">${esc(this.t(key))}</span>${tip(i)}</span>`).join('');
            // The hints share one cell, so the pane keeps the tallest one's
            // height.
            const hints = LEVEL_HINTS.map((key, i) => `<div class="ai-level-hint" data-level="${i}">${esc(this.t(key))}</div>`).join('');
            // Max's flame in parts, on its thumb and in the ghost (popup.css .ai-flame).
            const FLAME = '<span class="ai-flame-f"></span><span class="ai-flame-o"></span><span class="ai-flame-c"></span>'
                + '<span class="ai-flame-e"></span>'.repeat(3);
            return `<div class="ai-level"><div class="ai-level-row"><div class="ai-level-track">`
                + `<input type="range" id="ai-level" min="${LEVELS.OFF}" max="${LEVELS.MAX}" step="1" aria-label="${esc(this.t('ai_level'))}">`
                + `<span class="ai-flame" aria-hidden="true">${FLAME}</span>`
                + `<div class="ai-level-ticks" aria-hidden="true">${ticks}<span class="ai-level-ghost">${FLAME}</span></div></div>`
                + `<button type="button" id="ai-level-ok" class="level-ok" aria-label="${esc(this.t('ai_level_apply'))}">`
                + `<span class="ok-save">${window.ILAP_Icons.SAVE}</span><span class="ok-check">${window.ILAP_Icons.CHECK}</span></button></div>`
                + `<div class="ai-level-hints" aria-live="polite">${hints}</div></div>`;
        }

        // html() is in the pane.
        built() {
            previewLevel(this.pane.querySelector('.ai-level-track'), this.pane.querySelector('#ai-level'), LEVELS.MAX);
        }

        // The stored settings (`data`), which the slider follows unless a level waits for its tick.
        read(data) {
            this.drain = Settings.isOn(data[K.AI_MAX_DRAIN]);
            this.keep = Settings.aiKeepOf(data);
            this.level = Settings.normalizeAiLevel(data[K.AI_LEVEL]);
            if (this._draft && this._draft.level === this.level) this._draft = null;
            this.paint();
        }

        // A box ticked or cleared. One moved while a level waits for its tick
        // goes with that level.
        setTick(kind, on) {
            if (!Object.prototype.hasOwnProperty.call(KEEP_KEY, kind)) return;
            const kept = tickOf(kind, on);
            if (this._draft) this._draft.keep[kind] = kept;
            else save({ [KEEP_KEY[kind]]: kept });
        }

        // MAX's lists switched on queue the next one, and off take them off
        // the queue, as a lower level does.
        setDrain(on) {
            save({ [K.AI_MAX_DRAIN]: on })
                .then(() => (on && this.level === LEVELS.MAX ? this.opts.feedMax() : this.opts.dropMax()))
                .catch(err => console.warn('[ILAP] AI MAX lists not queued or taken off:', err));
        }

        // The slider moved to `level`. Back on the stored level it is as
        // stored. Another one waits for its tick, with its boxes as that level
        // sets them (Settings.AI_LEVEL_KEEP, the stored ones for OFF). The
        // removed box is not shown under HIGH, so there it is always on.
        _move(level) {
            if (!Number.isInteger(level) || level < LEVELS.OFF || level > LEVELS.MAX) return;
            if (this._draft && this._draft.level === level) return;
            this._endSaved();
            // HIGH and MAX share the boxes, so between them the stored ones stay.
            const shared = level >= LEVELS.HIGH && this.level >= LEVELS.HIGH;
            const keep = Object.assign({}, (!shared && Settings.AI_LEVEL_KEEP[level]) || this.keep);
            if (level < LEVELS.HIGH) keep.removed = false;
            this._draft = level === this.level ? null : { level, keep };
            this.paint();
        }

        // The tick stores the level and its boxes at once. The stored change
        // repaints the host (read), and MAX queues its first AI list. The
        // button turns into a check mark, stays SAVED_MS, then goes, and is the
        // save button again once out of sight.
        _apply() {
            const d = this._draft;
            if (!d) return;
            const write = { [K.AI_LEVEL]: d.level };
            for (const kind of Object.keys(KEEP_KEY)) write[KEEP_KEY[kind]] = d.keep[kind];
            // HIGH and MAX tick the search page's box (Settings.aiSearchHideOf).
            if (d.level >= LEVELS.HIGH) write[K.AI_SEARCH_HIDE] = null;
            // Off MAX, its lists leave the queue.
            save(write).then(() => (d.level === LEVELS.MAX ? this.opts.feedMax() : this.opts.dropMax()))
                .catch(e => console.warn('[ILAP] AI MAX lists not queued or taken off:', e));
            this._endSaved();
            this._saved = true;
            this.pane.querySelector('#ai-level-ok').classList.add('saved');
            this._savedTimer = setTimeout(() => {
                this._saved = false;
                this.paint();
                this._savedTimer = setTimeout(() => this._endSaved(), SAVED_FADE_MS);
            }, SAVED_MS);
        }

        // The check mark off at once: the slider moved again, or it has gone.
        _endSaved() {
            clearTimeout(this._savedTimer);
            this._saved = false;
            const ok = this.pane.querySelector('#ai-level-ok');
            if (ok) ok.classList.remove('saved');
        }

        // The host shut: a level with no tick is dropped.
        dropDraft() {
            if (!this._draft) return;
            this._draft = null;
            this.paint();
        }

        // The slider, its hint and the tick, then what the host shows with them.
        paint(inResize) {
            const slider = this.pane.querySelector('#ai-level');
            if (!slider) return;
            const d = this._draft;
            const level = d ? d.level : this.level;
            const keep = d ? d.keep : this.keep;
            slideLevel(this, slider, level, LEVELS.MAX);
            slider.setAttribute('aria-valuetext', this.t(LEVEL_NAMES[level]));
            this.pane.querySelector('.ai-level').dataset.level = String(level);
            this.pane.querySelectorAll('.ai-level-tick').forEach(el => {
                el.classList.toggle('on', Number(el.dataset.level) === level);
            });
            this.pane.querySelectorAll('.ai-level-hint').forEach(el => {
                el.classList.toggle('shown', Number(el.dataset.level) === level);
            });
            const ok = this.pane.querySelector('#ai-level-ok');
            const waiting = !!d;
            ok.classList.toggle('shown', waiting || !!this._saved);
            ok.disabled = !waiting;
            const ticks = {};
            for (const kind of Object.keys(KEEP_KEY)) ticks[kind] = tickOf(kind, keep[kind]);
            this.opts.onPaint(level, ticks, inResize);
        }
    }

    class AiTab {
        // `opts.onKeep(keep)`: the stored boxes, at every settings read.
        // `opts.feedMax()` and `opts.dropMax()`: AiLevel's.
        // `opts.resizePane(mutate)`: the pane rebuilt in a new language, the
        // tab panel follows its height (TabBar.resize).
        constructor(root, opts) {
            for (const dep of ['onKeep', 'feedMax', 'dropMax']) {
                if (!opts || typeof opts[dep] !== 'function') throw new TypeError('[ILAP] AiTab needs opts.' + dep);
            }
            this.opts = opts;
            this.pane = root.getElementById('ai-tab-pane');
            // The tab's glyph follows the level the slider shows (popup.css #tab-ai).
            this.tab = root.getElementById('tab-ai');
            this._lang = null;
            this.shotAnim = false;
            // The stored shot style and emoji, as last read.
            this.shot = Settings.DEFAULTS.AI_SHOT;
            this.emoji = Settings.DEFAULTS.AI_SHOT_EMOJI;
            // Real user input only, as for the master switch: the widget's
            // shadow root is open to page script.
            if (this.pane) {
                this.lvl = new AiLevel(this.pane, {
                    feedMax: opts.feedMax,
                    dropMax: opts.dropMax,
                    onPaint: (level, ticks, inResize) => this._paintOpts(level, ticks, inResize),
                });
                this.pane.addEventListener('click', (e) => {
                    if (!e.isTrusted) return;
                    const pick = e.target.closest('.ai-emoji-opt');
                    if (pick) { this._pickEmoji(pick.dataset.emoji, e.detail === 0); return; }
                    // The caret opens the grid and shuts it. So does a click on
                    // the emoji thumbnail while it is the picked style (a click
                    // that picks it only picks it).
                    const thumb = e.target.closest('.ai-shot-opt');
                    if (e.target.closest('.ai-emoji-btn')) this._showEmoji(!this._emojiOpen(), e.detail === 0);
                    else if (thumb && thumb.closest('.ai-shot-cell') && e.target.tagName !== 'INPUT' && this.shot === 'emoji') {
                        this._showEmoji(!this._emojiOpen(), false);
                    }
                });
                // The grid: one tab stop, on the picked emoji. The arrows move the
                // focus, Enter or Space picks. Escape shuts it and gives the focus
                // back to the caret, and so does the focus leaving it.
                this.pane.addEventListener('keydown', (e) => {
                    const opts = Array.from(this.pane.querySelectorAll('.ai-emoji-opt'));
                    const i = opts.indexOf(e.target);
                    if (i < 0) return;
                    if (e.key === 'Escape') {
                        e.stopPropagation();
                        this._showEmoji(false);
                        const btn = this.pane.querySelector('.ai-emoji-btn');
                        if (btn) btn.focus();
                        return;
                    }
                    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: EMOJI_COLS, ArrowUp: -EMOJI_COLS }[e.key];
                    const to = e.key === 'Home' ? 0 : e.key === 'End' ? opts.length - 1
                        : step === undefined ? -1 : Math.min(Math.max(i + step, 0), opts.length - 1);
                    if (to < 0) return;
                    e.preventDefault();
                    opts[i].tabIndex = -1;
                    opts[to].tabIndex = 0;
                    opts[to].focus();
                });
                this.pane.addEventListener('focusout', (e) => {
                    const grid = this.pane.querySelector('.ai-emoji-grid');
                    if (grid && grid.contains(e.target) && !grid.contains(e.relatedTarget)) this._showEmoji(false);
                });
                // A click anywhere else shuts the grid.
                root.addEventListener('click', (e) => {
                    const cell = this.pane.querySelector('.ai-shot-cell');
                    if (cell && !cell.contains(e.target)) this._showEmoji(false);
                });
                this.pane.addEventListener('change', (e) => {
                    const box = e.isTrusted && e.target.closest('input[data-keep]');
                    if (box) this.lvl.setTick(box.dataset.keep, box.checked);
                    if (e.isTrusted && e.target.name === 'ai-shot') {
                        save({ [K.AI_SHOT]: Settings.normalizeShot(e.target.value) });
                    }
                    if (e.isTrusted && e.target.id === 'ai-shot-anim') {
                        save({ [K.AI_SHOT_ANIM]: e.target.checked });
                    }
                    if (e.isTrusted && e.target.id === 'ai-max-drain') this.lvl.setDrain(e.target.checked);
                });
            }
        }

        // The pane, from the popup's settings read (`data`). Built once per
        // language, its slider and boxes then follow storage, unless a level
        // waits for its tick. The stored boxes go to opts.onKeep.
        render(data) {
            if (!this.pane) return;
            const lang = window.ILAP.i18n.getLang();
            if (this._lang !== lang) {
                // A language switch while the pane is out: the panel follows
                // the new strings' height (TabBar.resize) instead of jumping.
                const switched = !!this._lang;
                this._lang = lang;
                // The name in a span of its own, for the news dot after it (ui/popup_news.js).
                // A box's note is a tooltip over the row above it, tied to its switch.
                // `input`: the switch's own attribute, a keep box's by default.
                const box = (kind, text, tip, input = `data-keep="${kind}"`) => `<label class="ai-check"><span class="ai-check-text">`
                    + `<span class="ai-check-name" data-box="${kind}">${esc(text)}</span></span>`
                    + (tip ? `<span class="ai-check-tip" id="ai-check-tip-${kind}" role="tooltip" aria-hidden="true">${esc(tip)}</span>` : '')
                    + `<span class="switch"><input type="checkbox" ${input}${tip ? ` aria-describedby="ai-check-tip-${kind}"` : ''}>`
                    + '<span class="slider" aria-hidden="true"></span></span></label>';
                // Each thumbnail's name in a tooltip over it, the emoji's with how
                // to change it. The random one shows its name already, so no tip.
                const thumb = (v) => `<label class="ai-shot-opt">`
                    + `<input type="radio" name="ai-shot" value="${v}" aria-label="${esc(t(SHOT_NAMES[v]))}">`
                    + (v === 'random'
                        ? `<span class="ai-shot-pic" data-shot="${v}" aria-hidden="true">${esc(t(SHOT_NAMES.random))}</span>`
                        : `<span class="ai-shot-pic" data-shot="${v}" aria-hidden="true">${SHOT_PICS[v] || ''}</span>`
                            + `<span class="ai-opt-tip" role="tooltip" aria-hidden="true">${esc(t(v === 'emoji' ? 'ai_shot_emoji_tip' : SHOT_NAMES[v]))}</span>`)
                    + `</label>`;
                // The emoji thumbnail, with the caret that opens its grid over the panel.
                const emojiName = esc(t(SHOT_NAMES.emoji));
                const grid = Settings.SHOT_EMOJI.map(em => `<button type="button" class="ai-emoji-opt" role="radio"`
                    + ` aria-checked="false" tabindex="-1" data-emoji="${esc(em)}">${esc(em)}</button>`).join('');
                const shots = Settings.SHOTS.map(v => (v !== 'emoji' ? thumb(v)
                    : `<span class="ai-shot-cell">${thumb(v)}`
                        + `<button type="button" class="ai-emoji-btn" aria-haspopup="true" aria-expanded="false" aria-label="${emojiName}"></button>`
                        + `<div class="ai-emoji-grid" role="radiogroup" aria-label="${emojiName}">${grid}</div></span>`)).join('');
                // MAX's line with High's name in a span of its own (every
                // language's line names the level as its tick does).
                const fromHigh = () => {
                    const line = t('ai_max_from_high'), high = t('ai_level_high');
                    const at = line.indexOf(high);
                    return at < 0 ? esc(line) : esc(line.slice(0, at)) + `<span class="ai-max-high">${esc(high)}</span>` + esc(line.slice(at + high.length));
                };
                // eslint-disable-next-line no-unsanitized/property -- our markup, its text through escapeHTML
                const build = () => { this.pane.innerHTML = `<div class="list-title">${esc(t('ai_tab_title'))}</div>${this.lvl.html()}`
                    // HIGH's shot and boxes, and MAX's line in their place
                    // (one grid cell, so the pane keeps its height).
                    + `<div class="ai-opts"><div class="ai-high"><div class="ai-shot-row" role="radiogroup" aria-labelledby="ai-shot-label">`
                    + `<div class="ai-shot-head"><span id="ai-shot-label">${esc(t('ai_shot'))}</span><span id="ai-shot-name"></span>`
                    + `<span class="ai-shot-anim"><label class="switch switch-sm"><input type="checkbox" id="ai-shot-anim" aria-label="${esc(t('ai_shot_anim'))}">`
                    + `<span class="slider" aria-hidden="true"></span></label>`
                    + `<span class="ai-shot-tip" role="tooltip" aria-hidden="true">${esc(t('ai_shot_anim'))}</span></span></div>`
                    + `<div class="ai-shots">${shots}</div></div>`
                    + `<div class="ai-keep">${box('translation', t('ai_keep_translation'))}`
                    + box('ingame', t('ai_keep_ingame'), t('ai_keep_ingame_tip'))
                    + box('removed', t('ai_keep_removed')) + '</div></div>'
                    // MAX's line in a note box with a mark on its left, High's
                    // name in it in High's colour.
                    + `<div class="ai-max-info"><p><span class="ai-max-mark" aria-hidden="true">!</span><span>${fromHigh()}</span></p>`
                    + `<div class="ai-keep">${box('drain', t('ai_max_drain'), null, 'id="ai-max-drain"')}${box('removed', t('ai_keep_removed'))}</div></div></div>`;
                    this.lvl.built();
                };
                // Painted with the level and shot name it showed, so the new
                // height is measured whole.
                const paint = () => {
                    build();
                    this.pane.querySelector('#ai-shot-name').textContent = t(SHOT_NAMES[Settings.normalizeShot(data[K.AI_SHOT])]);
                    this.lvl.paint(true);
                };
                if (switched && this.opts.resizePane) this.opts.resizePane(paint);
                else {
                    build();
                    this._built = true;
                }
            }
            const shot = this.shot = Settings.normalizeShot(data[K.AI_SHOT]);
            for (const input of this.pane.querySelectorAll('input[name="ai-shot"]')) input.checked = input.value === shot;
            this.pane.querySelector('#ai-shot-name').textContent = t(SHOT_NAMES[shot]);
            this._paintEmoji(Settings.normalizeShotEmoji(data[K.AI_SHOT_EMOJI]));
            this.shotAnim = Settings.isOn(data[K.AI_SHOT_ANIM]);
            this.lvl.read(data);
            this.opts.onKeep(this.lvl.keep);
        }

        // The picked emoji on its thumbnail and in the grid.
        _paintEmoji(emoji) {
            this.emoji = emoji;
            const pic = this.pane.querySelector('.ai-shot-pic[data-shot="emoji"]');
            if (pic) pic.textContent = emoji;
            for (const opt of this.pane.querySelectorAll('.ai-emoji-opt')) {
                const on = opt.dataset.emoji === emoji;
                opt.classList.toggle('selected', on);
                opt.setAttribute('aria-checked', String(on));
                opt.tabIndex = on ? 0 : -1;
            }
        }

        _emojiOpen() {
            const grid = this.pane && this.pane.querySelector('.ai-emoji-grid');
            return !!grid && grid.classList.contains('open');
        }

        // The grid fades in over the panel, up from the emoji thumbnail, and
        // out again (popup.css). From the keyboard (`focus`) the focus goes to
        // the picked emoji.
        _showEmoji(open, focus) {
            const grid = this.pane && this.pane.querySelector('.ai-emoji-grid');
            const btn = this.pane && this.pane.querySelector('.ai-emoji-btn');
            if (!grid || !btn || (open && btn.disabled) || open === this._emojiOpen()) return;
            grid.classList.toggle('open', open);
            btn.setAttribute('aria-expanded', String(open));
            if (open && focus) {
                const sel = grid.querySelector('.ai-emoji-opt.selected');
                if (sel) sel.focus({ preventScroll: true });
            }
        }

        // An emoji picked: it is stored, and the emoji shot with it. The grid
        // shuts, and from the keyboard the focus goes back to the caret.
        _pickEmoji(emoji, byKey) {
            if (!Settings.SHOT_EMOJI.includes(emoji)) return;
            this._paintEmoji(emoji);
            save({ [K.AI_SHOT_EMOJI]: emoji, [K.AI_SHOT]: 'emoji' });
            this._showEmoji(false);
            const btn = byKey && this.pane.querySelector('.ai-emoji-btn');
            if (btn) btn.focus();
        }

        // The AI tab shut, or the widget's panel. A level with no tick is
        // dropped, and the emoji grid shuts.
        dropDraft() {
            this._showEmoji(false);
            if (this.lvl) this.lvl.dropDraft();
        }

        // The tab's glyph, the boxes and the shot row, for the level the slider
        // shows (AiLevel.paint). The shot and the third box are HIGH's and
        // MAX's. MAX's line is shorter than HIGH's shot and boxes, and the third
        // box is out under HIGH, so on the pane in sight the tab panel follows
        // the swap (TabBar.resize), unless `inResize` (a resize runs this paint
        // already) or on the first paint.
        _paintOpts(level, ticks, inResize) {
            if (this.tab) this.tab.dataset.level = String(level);
            const high = level >= LEVELS.HIGH;
            const opts = this.pane.querySelector('.ai-opts');
            const isMax = level === LEVELS.MAX;
            const swap = () => {
                opts.classList.toggle('ai-max', isMax);
                opts.classList.toggle('ai-under-high', !high);
            };
            const moved = opts.classList.contains('ai-max') !== isMax || opts.classList.contains('ai-under-high') === high;
            if (moved && !inResize && !this._built && !this.pane.hidden && this.opts.resizePane) this.opts.resizePane(swap);
            else swap();
            this._built = false;
            const shotRow = this.pane.querySelector('.ai-shot-row');
            shotRow.classList.toggle('ai-dim', !high);
            shotRow.setAttribute('aria-disabled', String(!high));
            // With the animation off, the styles have nothing to pick. Dimmed
            // only on HIGH and MAX, so off them the row is not dimmed twice.
            const anim = this.pane.querySelector('#ai-shot-anim');
            anim.checked = this.shotAnim;
            anim.disabled = !high;
            this.pane.querySelector('.ai-shots').classList.toggle('ai-dim', high && !this.shotAnim);
            for (const input of this.pane.querySelectorAll('input[name="ai-shot"]')) input.disabled = !high || !this.shotAnim;
            const emojiBtn = this.pane.querySelector('.ai-emoji-btn');
            emojiBtn.disabled = !high || !this.shotAnim;
            if (emojiBtn.disabled) this._showEmoji(false);
            for (const input of this.pane.querySelectorAll('input[data-keep]')) {
                input.checked = ticks[input.dataset.keep];
            }
            this.pane.querySelector('#ai-max-drain').checked = this.lvl.drain;
        }
    }

    window.ILAP_AiLevel = AiLevel;
    window.ILAP_AiTab = { create: (root, opts) => new AiTab(root, opts) };
    window.ILAP_LevelSlider = { slide: slideLevel, stop: stopGlide, preview: previewLevel };
})();
