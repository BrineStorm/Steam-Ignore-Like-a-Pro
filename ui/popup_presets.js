// SPDX-License-Identifier: GPL-3.0-or-later
(function() {
    'use strict';

    // The built-in ignore lists (data/presets.json, built by
    // scripts/build-presets.js): the AI and lists tabs' panes (ui/popup_tabs.js).
    // One + queues one list as a job of its own. A list is offered while it is
    // neither in the queue nor run to its end in this build's version of it,
    // and one run at an older version has a blue dot (DoneMarks.presetMarks)
    // until it runs again. The lists button and the folders it is in show a
    // dot too, until they are opened once. A list's ⟳ turns its auto-update on
    // and off (src/preset-run.js). A list with it on runs again by itself, so
    // its dot lights no button or folder.

    const t = window.ILAP.t;
    const esc = window.ILAP.Sanitizer.escapeHTML;

    const AI = 'ai';
    const DENUVO = 'denuvo';
    // The AI list's buckets besides the plain years (scripts/build-presets.js
    // bucketOf): 'upcoming_2027', 'upcoming_2028+', 'tba', 'earlier_2023'.
    const UPCOMING_RE = /^upcoming_(\d{4}\+?)$/;
    const EARLIER_RE = /^earlier_(\d{4})$/;
    const TBA = 'tba';
    const YEAR_RE = /^\d{4}$/;
    // The lists that ship whole, in the lists tab's order: by their English
    // names (Denuvo DRM, EULA can change at any time, Every VR game, In-App
    // Purchases, Invasive EULA terms, Kernel access, Known bad games,
    // Lesser-known bad games, Overpriced games), the same in every language.
    const FLAT = [DENUVO, 'eularetro', 'vr', 'iap', 'eula', 'anticheat', 'bad', 'lesser', 'overpriced'];
    // The lists tab's folders under the AI one, by their English names (Bad
    // games, DRM, EULA), each with the lists data.folders gives it
    // (scripts/build-presets.js FOLDERS). The lists in none stand alone under them.
    const FOLDERS = ['bad', 'drm', 'eula'];
    const FOLDER_NAME = { [AI]: 'preset_ai', bad: 'preset_folder_bad', drm: 'preset_folder_drm', eula: 'preset_folder_eula' };
    // The "…" row that stands for everything under the open AI folder.
    const MORE = 'more';
    // A folder's key, on its row and its dot.
    const folderKey = (f) => 'folder_' + f;
    // The open folder, kept for the next drawer ('' for none).
    const FOLDER_KEY = 'ilap_lists_folder';
    // What the user has seen open, each with its own seen set of updated
    // lists (DoneMarks.markListsSeen): the drawer and each folder.
    const TAB = 'tab';
    const SCOPES = [TAB, AI, ...FOLDERS];
    const FOLDER_SVG = '<svg class="folder-ico" viewBox="0 0 16 16" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" '
        + 'd="M1.5 4.2c0-.7.5-1.2 1.2-1.2h3.4l1.5 1.6h5.7c.7 0 1.2.5 1.2 1.2v6.3c0 .7-.5 1.2-1.2 1.2H2.7c-.7 0-1.2-.5-1.2-1.2z"/></svg>';
    const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // The widget's lists window stops this far over the viewport's bottom,
    // as the panel does (src/widget/main.js #popup-root max-height).
    const VIEWPORT_MARGIN = 12;
    // The gap between the queue's window and the lists' one under it, and how
    // long the lists take to move out from under the queue or back (the
    // queue's own slide, popup_tabs.js SLIDE_MS).
    const QUEUE_GAP = 6;
    const MOVE_MS = 260;

    // The upcoming years soonest first, then 'tba', then the released years
    // newest first, then the older ones together.
    function bucketRank(b) {
        const up = UPCOMING_RE.exec(b);
        if (up) return [0, parseInt(up[1], 10)];
        if (b === TBA) return [1, 0];
        if (YEAR_RE.test(b)) return [2, -b];
        return [3, 0];
    }
    function aiBuckets(data) {
        return Object.keys((data && data.ai) || {}).sort((a, b) => {
            const ra = bucketRank(a), rb = bucketRank(b);
            return ra[0] - rb[0] || ra[1] - rb[1];
        });
    }

    function bucketLabel(bucket) {
        const up = UPCOMING_RE.exec(bucket);
        if (up) return t('preset_upcoming', { year: up[1] });
        const earlier = EARLIER_RE.exec(bucket);
        if (earlier) return t('preset_earlier', { year: earlier[1] });
        if (bucket === TBA) return t('preset_tba');
        return bucket;
    }
    const hasList = (data, key) => Array.isArray(data[key]) && data[key].length > 0;
    // A whole list's name, in the menu and on its job. Denuvo DRM is a brand name.
    const FLAT_NAME = {
        anticheat: 'preset_anticheat', iap: 'preset_iap', vr: 'preset_vr',
        bad: 'preset_bad', lesser: 'preset_lesser', overpriced: 'preset_overpriced', eula: 'preset_eula', eularetro: 'preset_eularetro',
    };
    const flatName = (key) => (key === DENUVO ? 'Denuvo DRM' : t(FLAT_NAME[key]));
    // A list whose name alone does not say all it covers has a tip over it.
    const FLAT_TIP = { anticheat: 'preset_anticheat_tip', bad: 'preset_bad_tip', lesser: 'preset_lesser_tip', overpriced: 'preset_overpriced_tip' };
    // The long names, on one line with the whole name on hover. No tip on these.
    const FLAT_CUT = new Set(['eula', 'eularetro']);
    const tipId = (key) => 'list-tip-' + key;
    const dotTipId = (key) => 'list-dot-tip-' + key;
    const autoTipId = (key) => 'list-auto-tip-' + key;
    // The ⟳ on a list's row: two arrows chasing round a circle.
    const AUTO_SVG = '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">'
        + '<path d="M13.2 6.4A5.4 5.4 0 0 0 3.3 5"/><path d="M2.8 9.6A5.4 5.4 0 0 0 12.7 11"/>'
        + '<path d="M3 2.2v3h3"/><path d="M13 13.8v-3h-3"/></g></svg>';

    // The name a list's job shows in the queue ("AI games 2025"). Keys:
    // 'ai_2025', 'ai_upcoming_2027', 'ai_tba', 'ai_earlier_2023', and FLAT's.
    function label(key) {
        key = String(key || '');
        if (FLAT.includes(key)) return flatName(key);
        if (!key.startsWith(AI + '_')) return key;
        const bucket = key.slice(AI.length + 1);
        const up = UPCOMING_RE.exec(bucket);
        if (up) return t('preset_ai_job_upcoming', { when: up[1] });
        if (bucket === TBA) return t('preset_ai_job_tba');
        return t('preset_ai_job', { when: bucketLabel(bucket) });
    }

    // The ✓ of a list in the queue, on its row.
    function queuedMark(cls, fresh) {
        return `<span class="${cls} is-queued${fresh ? ' fresh' : ''}" role="img" aria-label="${esc(t('curator_in_queue'))}">${window.ILAP_Icons.CHECK}</span>`;
    }

    // The folder the last drawer had open, '' for none. In a widget left on a
    // page by an extension update storage is gone, and no folder is open.
    function readFolder() {
        return new Promise((resolve) => {
            try {
                chrome.storage.local.get(FOLDER_KEY, (res) => {
                    void chrome.runtime.lastError;
                    resolve(String((res && res[FOLDER_KEY]) || ''));
                });
            } catch (e) { resolve(''); }
        });
    }

    // The lists drawer: the button in the tab line's left corner slides it out
    // of the panel's left side, as tall as the panel, and back. The AI folder
    // on top, a list per year in it, the other folders and the lists in none
    // under it. One folder is open at a time. While the AI one is, all under
    // it folds into one "…" row that shuts it. A folder's row has its name and
    // how many games its lists have together. A list's row has its name, how
    // many games it has and, while it is on offer, a + that queues it as a job
    // of its own. A list in the queue says so in place of the +, and so does
    // one run to its end in this build's version of it.
    class ListPanes {
        // `opts.holdCount()` keeps the queue's job count at its old number and
        // returns its release (popup_queue.js holdCount). `opts.onOpen()`: the
        // drawer is about to slide out (the queue's drawer shuts).
        // `opts.queueFoot()`: the lower edge of the queue's window out beside
        // the widget's panel, or null (popup_queue.js foot).
        // Given by popup_main.js as well:
        //   store            src/curator/store.js (getQueue)
        //   marks            src/curator/done-marks.js (presetMarks, seenMark, markListsSeen,
        //                    autoLists, setAuto)
        //   stage(key)       queues a run of the list (src/preset-run.js)
        //   loadPresets()    the lists, read once per page (src/presets.js)
        //   aiGames(data, keep)  the AI games the ticked boxes leave in (src/presets.js)
        //   listGames(data, key, keep)  a list's games as a + would queue them (src/presets.js)
        //   aiDoneRevs(data, keep)  the revs each list counts as done at (src/presets.js)
        constructor(root, opts) {
            for (const dep of ['holdCount', 'store', 'marks', 'stage', 'loadPresets', 'aiGames', 'listGames', 'aiDoneRevs']) {
                if (!opts || !opts[dep]) throw new TypeError('[ILAP] ListPanes needs opts.' + dep);
            }
            this.root = root;
            this.opts = opts;
            this.store = opts.store;
            this.marks = opts.marks;
            this.btn = root.getElementById('lists-btn');
            this.drawer = root.getElementById('lists-drawer');
            this.panes = { ai: root.getElementById('ai-pane'), lists: root.getElementById('lists-pane') };
            // The AI tab's boxes as stored: AI games of a ticked kind stay
            // out of the AI lists.
            this.keep = { translation: false, ingame: false, removed: false };
            this.data = null;
            this.queued = new Set();   // list keys with a job in the queue
            this.done = new Set();     // list keys run to their end at this rev
            this.updated = new Set();  // list keys run at an older rev: the blue dot
            this.auto = new Set();     // list keys with their ⟳ on
            this.seen = {};            // SCOPES' seen sets (DoneMarks.presetMarks)
            // The drawer's and folders' dots on show since they opened (TAB,
            // folderKey): they go as their drawer or folder shuts.
            this._stay = new Set();
            this.folder = null;        // the open folder, '' for none, null until read
            this.msg = { ai: '', lists: '' };
            this.isOpen = false;
            // The extension is off: it takes no new jobs, so the drawer stays shut.
            this.masterOff = false;
            this._anim = null;
            this._moveAnim = null;
            // A + is dead from its press until the list's job is in the queue.
            this._staging = new Set();
            if (this.drawer) {
                this.drawer.addEventListener('click', (e) => {
                    if (!e.isTrusted) return;
                    const add = e.target.closest('.list-add');
                    const auto = e.target.closest('.list-auto');
                    const head = e.target.closest('.folder-row');
                    const more = e.target.closest('.more-row');
                    const pane = (el) => (el.closest('.list-pane') === this.panes.ai ? 'ai' : 'lists');
                    if (add) { if (!add.disabled) this._stage(pane(add), add.dataset.key); }
                    else if (auto) { if (!auto.disabled) this._toggleAuto(pane(auto), auto.dataset.key); }
                    else if (head) {
                        const f = head.parentElement.dataset.folder;
                        this._setFolder(f === this._openFolder() ? '' : f);
                    } else if (more) {
                        // The "…" row folds away: from the keyboard the focus goes to the AI folder.
                        this._setFolder('');
                        const ai = e.detail === 0 && this.panes.ai && this.panes.ai.querySelector('.folder-row');
                        if (ai) ai.focus({ preventScroll: true });
                    }
                });
                // A fold clips its rows while it moves, and lets their tips out
                // over its edges once open.
                this.drawer.addEventListener('transitionend', (e) => {
                    const fold = e.target;
                    if (e.propertyName === 'grid-template-rows' && fold.classList.contains('fold') && fold.classList.contains('on')) {
                        fold.classList.add('open-done');
                    }
                });
                // A name shows whole on hover only where it was cut, judged at
                // hover time (popup_queue.js does the same for job names).
                this.drawer.addEventListener('mouseover', (e) => {
                    const dot = e.target.closest && e.target.closest('.list-dot');
                    if (dot) this._placeDotTip(dot);
                    const auto = e.target.closest && e.target.closest('.list-auto');
                    if (auto) this._placeTip(auto.closest('.list-row'), auto.nextElementSibling);
                    const box = e.target.closest && e.target.closest('.list-namebox');
                    if (!box) return;
                    const name = box.querySelector('.list-name');
                    box.classList.toggle('is-cut', !!name && name.scrollWidth > name.clientWidth);
                });
                // A + in the keyboard's focus shows its row's dot tip, a ⟳ its own.
                this.drawer.addEventListener('focusin', (e) => {
                    if (e.target.classList.contains('list-auto')) this._placeTip(e.target.closest('.list-row'), e.target.nextElementSibling);
                    const row = e.target.classList.contains('list-add') && e.target.closest('.list-row');
                    const dot = row && row.querySelector(':scope > .list-dot');
                    if (dot) this._placeDotTip(dot, true);
                });
                // Escape shuts the drawer, which hands focus back to its button.
                this.drawer.addEventListener('keydown', (e) => {
                    if (e.key !== 'Escape' || !this.isOpen) return;
                    e.stopPropagation();
                    this.toggle(false);
                    if (this.btn) this.btn.focus();
                });
            }
            if (this.btn) {
                // Opened from the keyboard (a click with no pointer, detail 0),
                // the drawer takes the focus: it sits before the panel in the
                // tab order, out of reach of a Tab from its button.
                this.btn.addEventListener('click', (e) => {
                    // Still reading its rows: a click again leaves it opening,
                    // as a tab's does (popup_tabs.js _opening).
                    if (!e.isTrusted || this._opening) return;
                    const byKey = e.detail === 0;
                    this.toggle(!this.isOpen).then(() => {
                        const first = byKey && this.isOpen && this.drawer.querySelector('button:not([disabled]):not([inert] *)');
                        if (first) first.focus({ preventScroll: true });
                    });
                });
            }
            // The panel changes height as a tab's pane opens or shuts under
            // the line, or a hint line comes or goes over it: the block
            // follows the line. Its rows grow and shrink as a message comes
            // or goes: the block follows them. So it does the queue's window
            // over it, as a strip comes or goes there.
            const panel = root.getElementById('popup-root');
            const queueInner = root.querySelector('#queue-drawer > .drawer-inner');
            if (panel && this.drawer && typeof ResizeObserver === 'function') {
                const ro = new ResizeObserver(() => { if (this.isOpen) this._place(); });
                ro.observe(panel);
                for (const p of Object.values(this.panes)) if (p) ro.observe(p);
                if (queueInner) ro.observe(queueInner);
            }
        }

        // In the widget the lists are a window of their own, framed all round,
        // its right edge on the panel's left one and its foot on the tab
        // line's lower edge, so it stays by its button whatever opens under
        // the line. With no pane open the line is the panel's lower edge.
        // With a pane open its foot is as far under the line as the panel's
        // own lower frame, so its height stays the same as the pane opens and
        // shuts. Rows taller than the room over the foot take the window's
        // top up to the panel's top and its foot down under the line, as far
        // as the panel's own margin over the viewport's bottom, so they show
        // whole. With the queue's window out over the panel's top, the
        // window's top stays under it and its foot goes down as far as its
        // rows need, the rest scrolling inside. In the toolbar popup the lists
        // drop down under the line in the window's flow and need no placing.
        _place() {
            const inner = this.drawer && this.drawer.firstElementChild;
            const line = this.root.getElementById('tabline');
            const pane = this.root.getElementById('tab-panel');
            const panel = this.root.getElementById('popup-root');
            const shell = this.root.getElementById('ilap-shell');
            if (!inner || !line || !panel || !shell) return;
            if (window.ILAP_Tabs.inWindow(this.drawer)) {
                inner.style.maxHeight = '';
                return;
            }
            // Moving out from under the queue's window or back (follow): it
            // lands placed, and catches up on anything that moved meanwhile.
            if (this._moveAnim) return;
            const s = shell.getBoundingClientRect();
            const frame = parseFloat(getComputedStyle(panel).borderBottomWidth) || 0;
            const below = pane && pane.getBoundingClientRect().height
                ? Math.max(0, s.bottom - line.getBoundingClientRect().bottom - frame) : 0;
            const queueFoot = this.opts.queueFoot ? this.opts.queueFoot() : null;
            const top = queueFoot === null ? s.top : queueFoot + QUEUE_GAP;
            // The rows' whole height, read uncapped.
            inner.style.maxHeight = 'none';
            const need = inner.getBoundingClientRect().height;
            const foot = Math.max(s.bottom - below, Math.min(top + need, window.innerHeight - VIEWPORT_MARGIN));
            this.drawer.style.right = panel.offsetWidth + 'px';
            this.drawer.style.bottom = (s.bottom - foot) + 'px';
            inner.style.maxHeight = Math.max(0, foot - top) + 'px';
            // Rows that fit show whole, so the block clips instead of
            // scrolling: rows that grow (a longer translation) cannot flash a
            // scrollbar in the frame before this runs again.
            inner.style.overflowY = need > foot - top ? '' : 'hidden';
        }

        // The queue's window opened or shut over the widget's open lists: the
        // lists' window slides down out from under it, or back up, as the
        // queue unrolls or rolls up. It clips while it moves, so no scrollbar
        // shows on the way.
        follow() {
            const inner = this.drawer && this.drawer.firstElementChild;
            if (!inner || !this.drawer.classList.contains('open') || window.ILAP_Tabs.inWindow(this.drawer)) return;
            // Still unrolling: it goes on unrolling in its new place.
            if (this._anim) { this._place(); return; }
            // Measured mid-move too, so a reversal starts where the window is.
            const from = inner.getBoundingClientRect();
            if (this._moveAnim) { this._moveAnim.cancel(); this._moveAnim = null; }
            this._place();
            const to = inner.getBoundingClientRect();
            if ((from.bottom === to.bottom && from.height === to.height) || reduceMotion() || !inner.animate) {
                inner.classList.remove('moving');
                return;
            }
            inner.classList.add('moving');
            const anim = this._moveAnim = inner.animate([
                { transform: `translateY(${from.bottom - to.bottom}px)`, height: from.height + 'px', maxHeight: from.height + 'px' },
                { transform: 'none', height: to.height + 'px', maxHeight: to.height + 'px' },
            ], { duration: MOVE_MS, easing: 'ease' });
            anim.finished.catch(() => {}).then(() => {
                if (anim !== this._moveAnim) return;
                this._moveAnim = null;
                inner.classList.remove('moving');
                this._place();
            });
        }

        // In the widget the window unrolls from its lower right corner, by the
        // lists button, as its rows fade in, and rolls back into it. In the
        // toolbar popup it drops down. Its rows are read before it opens. `onOpen`
        // may answer the height a pane it folded at once left under the line
        // (the toolbar popup): the drawer starts from that height, so the
        // window makes one move from the pane's height to the lists'.
        async toggle(open) {
            if (!this.drawer || (open && this.masterOff) || open === this.isOpen) return;
            this.isOpen = open;
            if (this.btn) this.btn.setAttribute('aria-expanded', String(open));
            if (!open) this._unstay();
            const lent = open && this.opts.onOpen ? this.opts.onOpen() : 0;
            if (lent) this.drawer.style.height = lent + 'px';
            this._opening = open;
            await window.ILAP_Tabs.slideDrawer(this.drawer, open, this, open
                ? () => this.refresh().catch((e) => console.warn('[ILAP] built-in lists unavailable:', e))
                    .then(() => { this._opening = false; this._place(); })
                : null, window.ILAP_Tabs.inWindow(this.drawer) ? 'height' : 'unroll-up-left');
        }

        // Shut at once, for a tab's pane that takes its place under the line
        // and grows from its height, and for the widget's panel opening again
        // after a click elsewhere hid it. Answers the height it had.
        foldNow() {
            if (!this.drawer || (!this.isOpen && !this._anim)) return 0;
            const h = this.drawer.getBoundingClientRect().height;
            this.isOpen = false;
            if (this.btn) this.btn.setAttribute('aria-expanded', 'false');
            this._unstay();
            if (this._anim) { this._anim.cancel(); this._anim = null; }
            this.drawer.classList.remove('open', 'shown', 'sliding');
            this.drawer.style.height = '';
            return h;
        }

        // The extension went off or on. An open drawer slides shut.
        setMasterOff(off) {
            this.masterOff = off;
            if (this.btn) {
                this.btn.classList.toggle('master-dim', off);
                this.btn.setAttribute('aria-disabled', String(off));
            }
            if (off) this.toggle(false);
        }

        // The AI tab's boxes as stored (popup_ai.js). A box that changes
        // redraws an open drawer: the AI lists' counts and done marks move.
        setKeep(keep) {
            const moved = Object.keys(this.keep).some(kind => keep[kind] !== this.keep[kind]);
            this.keep = { translation: keep.translation, ingame: keep.ingame, removed: keep.removed };
            if (moved && this.isOpen) this.refresh().catch((e) => console.warn('[ILAP] built-in lists unavailable:', e));
        }

        // The revs each list counts as done at (ILAP.aiDoneRevs): a list run
        // with a box ticked that is now clear is offered again.
        _doneRevs() {
            return this.opts.aiDoneRevs(this.data, this.keep);
        }

        // Reads the lists and what is queued, done or seen.
        async _read() {
            this.data = await this.opts.loadPresets();
            const [marks, queue, auto] = await Promise.all([this.marks.presetMarks(this._doneRevs(), SCOPES),
                this.store.getQueue(), this.marks.autoLists(Object.keys(this.data.rev || {}))]);
            this.queued = new Set(queue.map(j => String(j.curatorId || ''))
                .filter(id => id.startsWith('preset_')).map(id => id.slice('preset_'.length)));
            this.done = new Set([...marks.blocked].filter(k => !this.queued.has(k)));
            this.updated = marks.updated;
            this.seen = marks.seen;
            this.auto = auto;
        }

        // Reads the lists and what is queued or done, and redraws both panes.
        // Called as the drawer opens and whenever the queue or a done mark
        // changes, so it never offers a list another tab has just taken. The
        // open drawer and its open folder have now shown their updated lists.
        // `read` false: syncDot has just read.
        async refresh(read = true) {
            if (read) await this._read();
            if (this.folder === null) this.folder = await readFolder();
            if (this.isOpen) {
                this._see(TAB, [...this.updated]);
                const open = this._openFolder();
                if (open) this._see(open, this._folderLists(open));
            }
            this._render();
            this._showBtnDot();
        }

        // The lists button's dot, read afresh: at start, and as the queue or
        // a mark changes. An open drawer redraws as well, only when what it
        // shows changed: most queue writes are a job's progress or status.
        async syncDot() {
            const before = this.isOpen ? this._shown() : null;
            await this._read();
            if (this.isOpen && this._shown() !== before) return this.refresh(false);
            this._showBtnDot();
        }

        // What the drawer draws from _read, as one string.
        _shown() {
            const sorted = (set) => [...set].sort();
            const seen = Object.keys(this.seen).sort().map(k => [k, sorted(this.seen[k])]);
            return JSON.stringify([sorted(this.queued), sorted(this.done), sorted(this.updated), sorted(this.auto), seen]);
        }

        // `marks` stored as `scope`'s seen set are the ones this surface has.
        knowsSeen(scope, marks) {
            const have = this.seen[scope];
            return !!have && Array.isArray(marks) && marks.length === have.size && marks.every(m => have.has(m));
        }

        // The button's dot grows in as it fades in, and back out (popup.css).
        _showBtnDot() {
            if (this.btn && this.data) this.btn.classList.toggle('has-dot', this._stay.has(TAB) || this._news(TAB, [...this.updated]).length > 0);
        }

        // A list's mark in the seen sets.
        _seenMark(key) {
            return this.marks.seenMark(key, this.data.rev[key]);
        }

        // An updated list that waits on the user: its ⟳ is off.
        _nags(key) {
            return this.updated.has(key) && !this.auto.has(key);
        }

        // The updated lists among `lists` that `scope` has not shown open,
        // less those whose ⟳ is on.
        _news(scope, lists) {
            const seen = this.seen[scope] || new Set();
            return lists.filter(k => this._nags(k) && !seen.has(this._seenMark(k)));
        }

        // `scope` shows open with `lists` in it: its updated lists are seen
        // there, on both surfaces. A dot it had stays on until it shuts.
        _see(scope, lists) {
            if (!this._news(scope, lists).length) return;
            this._stay.add(scope === TAB ? TAB : folderKey(scope));
            const marks = lists.filter(k => this.updated.has(k)).map(k => this._seenMark(k));
            this.seen[scope] = new Set(marks);
            this.marks.markListsSeen(scope, marks).catch((e) => console.warn('[ILAP] list dots not stored:', e));
        }

        // The drawer shut: its dots on show go with it. The button's shrinks
        // out, the folders' are gone on its next opening.
        _unstay() {
            this._stay.clear();
            this._showBtnDot();
        }

        _state(key) {
            return this.queued.has(key) ? 'queued' : this.done.has(key) ? 'done' : '';
        }

        // A folder's lists: the AI folder's years, MORE's every list under it.
        _folderLists(f) {
            const data = this.data;
            if (f === AI) return aiBuckets(data).map(b => AI + '_' + b);
            if (f === MORE) return FLAT.filter(k => hasList(data, k));
            const folder = FOLDERS.includes(f) && data.folders && data.folders[f];
            return (folder && folder.lists) || [];
        }

        // The open folder, when the lists still have it, or ''.
        _openFolder() {
            const f = this.folder || '';
            return (f === AI || FOLDERS.includes(f)) && this._folderLists(f).length ? f : '';
        }

        // The lists in no folder, under the folders.
        _singles() {
            const foldered = new Set(FOLDERS.flatMap(f => this._folderLists(f)));
            return FLAT.filter(k => hasList(this.data, k) && !foldered.has(k));
        }

        // A list's dot is on while it is updated. A folder's is on while it
        // has an updated list it has not shown open, and while it is open
        // after that. The "…" row's is on while a folder or list under it has one.
        _lit(key) {
            if (!key.startsWith('folder_')) return this.updated.has(key);
            const f = key.slice('folder_'.length);
            if (f === MORE) return FOLDERS.some(g => this._lit(folderKey(g))) || this._singles().some(k => this._nags(k));
            return this._stay.has(key) || this._news(f, this._folderLists(f)).length > 0;
        }

        // A list run to its end at an older version than this build's: a blue
        // dot by its name, a picture with a tip on hover. The row's + names
        // the tip as its description and shows it in the keyboard's focus. A
        // folder's dot has no tip. `kept`: it was on screen before this
        // redraw, so it does not come in again.
        _dot(key, kept) {
            if (!this._lit(key)) return '';
            const tip = key.startsWith('folder_') ? ''
                : `<span class="list-dot-tip" id="${esc(dotTipId(key))}" role="tooltip">${esc(t('preset_updated_tip'))}</span>`;
            return `<span class="list-dot${kept ? ' kept' : ''}" data-key="${esc(key)}"${tip ? '' : ' aria-hidden="true"'}>`
                + `<span class="list-dot-in"></span>${tip}</span>`;
        }

        // A row's dot comes or goes in place, its row staying as it is (a
        // folder opened or shut).
        _syncDot(key) {
            const row = this.drawer.querySelector(`.list-row[data-key="${CSS.escape(key)}"]`);
            const dot = row && row.querySelector(':scope > .list-dot:not(.leaving)');
            if (!row || !!dot === this._lit(key)) return;
            if (dot) this._foldDot(dot);
            // eslint-disable-next-line no-unsanitized/method -- our markup, its text through escapeHTML
            else row.querySelector(':scope > .list-name').insertAdjacentHTML('afterend', this._dot(key, false));
        }

        // A list's ⟳: on, it stays in sight and its list runs again by itself
        // as an update changes it. Off, it shows on the row's hover and in the
        // keyboard's focus. Its tip says which and what a press does.
        _autoBtn(key, name) {
            const on = this.auto.has(key);
            return `<button type="button" class="list-auto${on ? ' on' : ''}" data-key="${esc(key)}" aria-pressed="${on}"`
                + ` aria-label="${esc(t('preset_auto') + ': ' + name)}" aria-describedby="${esc(autoTipId(key))}"${this.masterOff ? ' disabled' : ''}>`
                + `${AUTO_SVG}</button><span class="list-auto-tip" id="${esc(autoTipId(key))}" role="tooltip">`
                + `${esc(t(on ? 'preset_auto_tip_on' : 'preset_auto_tip_off'))}</span>`;
        }

        // The end of a row: its list's state, or the + while it is on offer. A
        // list in the queue shows a ✓ in the +'s place, named for screen
        // readers. A list run to its end shows a green ✓ there, its name in
        // its tip. `fresh`: it was not on screen before this redraw, so it
        // draws itself in.
        _tail(key, name, fresh) {
            const state = this._state(key);
            if (state === 'queued') return queuedMark('list-state', fresh);
            if (state === 'done') return `<span class="list-state is-done" role="img" tabindex="0" aria-label="${esc(t('ignored_by'))}">`
                + `${window.ILAP_Icons.CHECK}<span class="list-done-tip" aria-hidden="true">${esc(t('ignored_by'))}</span></span>`;
            const off = this.masterOff || this._staging.has(key);
            const tips = [FLAT_TIP[key] && tipId(key), this._lit(key) && dotTipId(key)].filter(Boolean);
            const described = tips.length ? ` aria-describedby="${esc(tips.join(' '))}"` : '';
            return `<button type="button" class="list-add" data-key="${esc(key)}" aria-label="${esc(t('curator_add_to_queue') + ': ' + name)}"${described}${off ? ' disabled' : ''}>+</button>`;
        }

        _render() {
            if (!this.data) return;
            const data = this.data;
            const lang = window.ILAP.i18n.getLang();
            const count = (appids) => (appids || []).length.toLocaleString(lang);
            // A message the pane shows already stays as it is through the redraw,
            // one that goes folds away after it (_foldMsg).
            const shownMsg = (name) => this.panes[name] && this.panes[name].querySelector(':scope > .list-msg');
            const msg = (name) => {
                if (!this.msg[name]) return '';
                const old = shownMsg(name);
                const kept = old && !old.classList.contains('leaving') && old.textContent === this.msg[name] ? ' kept' : '';
                return `<div class="list-msg${kept}">${esc(this.msg[name])}</div>`;
            };
            const going = { ai: !this.msg.ai && shownMsg('ai'), lists: !this.msg.lists && shownMsg('lists') };
            // The dots on screen: one whose list still has it stays as it is
            // through the redraw, one that went (its list queued or run, its
            // folder seen on the other surface) folds away where it was.
            const oldDots = this.drawer && this.drawer.classList.contains('shown')
                ? Array.from(this.drawer.querySelectorAll('.list-dot')) : [];
            const shownDots = new Set(oldDots.filter(d => !d.classList.contains('leaving')).map(d => d.dataset.key));
            // A row's ✓ on screen stays still through the redraw. One that
            // comes while the drawer is out draws itself in.
            const shown = this.drawer && this.drawer.classList.contains('shown');
            const shownChecks = new Set(shown ? Array.from(this.drawer.querySelectorAll('.list-row > .list-state.is-queued'))
                .map(m => m.parentElement.dataset.key) : []);
            const fresh = (key) => shown && !shownChecks.has(key);
            // The focus on a row's button stays on that button through the redraw.
            const active = this.drawer && this.drawer.contains(this.root.activeElement) ? this.root.activeElement : null;
            const focusRow = active && active.closest('.list-row');
            // On a folder's row the focus is on the row itself ('').
            const focusOn = !focusRow ? undefined : active === focusRow ? ''
                : active.classList.contains('list-add') ? 'list-add'
                : active.classList.contains('list-auto') ? 'list-auto' : undefined;
            const open = this._openFolder();
            // A fold open or shut as the folder is. One drawn open lets its
            // rows' tips out at once (the transitionend handler).
            const fold = (on, body, cls) => `<div class="fold${cls ? ' ' + cls : ''}${on ? ' on open-done' : ''}"${on ? '' : ' inert'}><div class="fold-in">${body}</div></div>`;
            // A list's row.
            const row = (key, name, appids) => {
                const state = this._state(key);
                const tip = FLAT_TIP[key] ? `<span class="list-tip" id="${esc(tipId(key))}" role="tooltip">${esc(t(FLAT_TIP[key]))}</span>` : '';
                // A long name keeps to one line and shows whole over itself where it is cut, as in the queue.
                const nameHtml = !FLAT_CUT.has(key) ? `<span class="list-name${tip ? ' has-tip' : ''}">${esc(name)}</span>`
                    : `<span class="list-namebox"><span class="list-name">${esc(name)}</span>`
                        + `<span class="list-name-full" role="tooltip">${esc(name)}</span></span>`;
                return `<div class="list-row${state ? ' is-' + state : ''}" data-key="${esc(key)}">
                    ${nameHtml}${tip}${this._dot(key, shownDots.has(key))}
                    <span class="list-count">${count(appids)}</span>${this._autoBtn(key, label(key))}${this._tail(key, label(key), fresh(key))}</div>`;
            };
            // A folder: its row, a button, and its lists' rows in a fold under it.
            const folder = (f, games, rows) => {
                const key = folderKey(f);
                return `<div class="folder${f === open ? ' open' : ''}" data-folder="${esc(f)}">`
                    + `<button type="button" class="list-row folder-row" data-key="${esc(key)}" aria-expanded="${f === open}">`
                    + `<span class="caret" aria-hidden="true"></span>${FOLDER_SVG}<span class="list-name">${esc(t(FOLDER_NAME[f]))}</span>`
                    + `${this._dot(key, shownDots.has(key))}<span class="list-count">${games.toLocaleString(lang)}</span></button>`
                    + `${fold(f === open, rows)}</div>`;
            };
            if (this.panes.ai) {
                // The kept AI games are in no year's list, and a game is in one year only.
                const rows = aiBuckets(data).map(b => row(AI + '_' + b, bucketLabel(b), this.opts.listGames(data, AI + '_' + b, this.keep))).join('');
                // eslint-disable-next-line no-unsanitized/property -- our markup, its text through escapeHTML
                this.panes.ai.innerHTML = !rows ? '' : folder(AI, this.opts.aiGames(data, this.keep).size, rows) + msg('ai');
            }
            if (this.panes.lists) {
                const folders = FOLDERS.filter(f => this._folderLists(f).length);
                const rest = folders.map(f => folder(f, data.folders[f].n,
                    this._folderLists(f).map(k => row(k, flatName(k), data[k])).join(''))).join('')
                    + this._singles().map(k => row(k, flatName(k), data[k])).join('');
                const moreKey = folderKey(MORE);
                const more = `<button type="button" class="list-row more-row" data-key="${esc(moreKey)}" aria-label="${esc(t('preset_more'))}">`
                    + `<span class="list-name" aria-hidden="true">…</span>${this._dot(moreKey, shownDots.has(moreKey))}</button>`;
                // No title: the lists button's tooltip names them.
                // eslint-disable-next-line no-unsanitized/property -- our markup, its text through escapeHTML
                this.panes.lists.innerHTML = (rest ? fold(open === AI, more, 'more-fold') + fold(open !== AI, rest, 'rest-fold') : '') + msg('lists');
            }
            for (const name of ['ai', 'lists']) if (going[name]) this._foldMsg(this.panes[name], going[name]);
            for (const dot of oldDots) {
                const leaving = dot.classList.contains('leaving');
                if ((leaving || !this._lit(dot.dataset.key)) && this._putBackDot(dot) && !leaving) this._foldDot(dot);
            }
            const refocus = focusOn !== undefined && this.drawer.querySelector(
                `.list-row[data-key="${CSS.escape(focusRow.dataset.key)}"]` + (focusOn ? ` .${focusOn}:not(.leaving)` : ''));
            if (refocus && refocus !== active) refocus.focus({ preventScroll: true });
        }

        // A dot gone with the redraw, back in its place in its list's new row,
        // after the name (and the name's tip). False when the row is gone or
        // has a dot of its own.
        _putBackDot(dot) {
            const row = this.drawer.querySelector(`.list-row[data-key="${CSS.escape(dot.dataset.key)}"]`);
            if (!row || row.querySelector('.list-dot')) return false;
            const after = row.querySelector(':scope > .list-tip') || row.querySelector(':scope > :is(.list-name, .list-namebox)');
            if (!after) return false;
            after.after(dot);
            return true;
        }

        // The dot shrinks as it fades (reduced motion: it fades), out of
        // reach, and goes. It gives its room back to the name as it shrinks,
        // so a cut name opens out instead of jumping.
        _foldDot(dot) {
            dot.classList.add('leaving');
            const gone = () => { if (dot.isConnected) dot.remove(); };
            if (!dot.animate) { gone(); return; }
            const timing = { duration: 200, easing: 'ease-in', fill: 'forwards' };
            const still = reduceMotion();
            const w = dot.getBoundingClientRect().width + 'px';
            const anim = dot.animate(still ? [{ opacity: 1 }, { opacity: 0 }]
                : [{ opacity: 1, width: w }, { opacity: 0, width: '0px' }], timing);
            if (!still && dot.firstElementChild) dot.firstElementChild.animate([{ transform: 'scale(1)' }, { transform: 'scale(0)' }], timing);
            anim.finished.catch(() => {}).then(gone);
        }

        // A dot's tip shows over its row, or under it where the row's own tip
        // shows over it in the +'s focus (`byAdd`).
        _placeDotTip(dot, byAdd) {
            const row = dot.closest('.list-row');
            this._placeTip(row, dot.querySelector('.list-dot-tip'), byAdd && !!row && !!row.querySelector(':scope > .list-tip'));
        }

        // A row's tip (its dot's, its ⟳'s) shows over the row, or under it
        // where the block has too little room over the row (its top rows) or
        // `under` asks for it.
        _placeTip(row, tip, under) {
            const inner = this.drawer.firstElementChild;
            if (!tip || !row || !inner) return;
            const room = row.getBoundingClientRect().top - inner.getBoundingClientRect().top;
            tip.classList.toggle('below', !!under || room < tip.getBoundingClientRect().height + 4);
        }

        // A message gone with the redraw is put back at the pane's foot and
        // folds away as it fades, as it came in.
        _foldMsg(pane, el) {
            if (reduceMotion() || !el.animate) return;
            // Folding already: back in its place, its motion goes on.
            if (el.classList.contains('leaving')) { pane.appendChild(el); return; }
            el.classList.add('kept', 'leaving');
            pane.appendChild(el);
            const h = el.getBoundingClientRect().height;
            el.animate([
                { height: h + 'px', paddingTop: getComputedStyle(el).paddingTop, opacity: 1 },
                { height: '0px', paddingTop: '0px', opacity: 0 },
            ], { duration: 200, easing: 'ease-in' }).finished.catch(() => {}).then(() => el.remove());
        }

        // Opens folder `f` and shuts the one open ('' shuts it). The AI
        // folder's opening folds all under it into the "…" row, and back.
        // The pick is kept for the next drawer.
        // A folder that opens has shown its updated lists, and its dot goes as it shuts.
        _setFolder(f) {
            const was = this._openFolder();
            this.folder = f;
            try {
                chrome.storage.local.set({ [FOLDER_KEY]: f }, () => void chrome.runtime.lastError);
            } catch (e) { /* no storage left in this tab */ }
            const open = this._openFolder();
            if (was && was !== open) this._stay.delete(folderKey(was));
            if (open) this._see(open, this._folderLists(open));
            for (const el of this.drawer.querySelectorAll('.folder')) {
                const on = el.dataset.folder === open;
                el.classList.toggle('open', on);
                el.querySelector(':scope > .folder-row').setAttribute('aria-expanded', String(on));
                this._fold(el.querySelector(':scope > .fold'), on);
            }
            this._fold(this.drawer.querySelector('.more-fold'), open === AI);
            this._fold(this.drawer.querySelector('.rest-fold'), open !== AI);
            for (const g of [AI, ...FOLDERS, MORE]) this._syncDot(folderKey(g));
        }

        // A fold opens or shuts (popup.css .fold), out of reach while shut.
        // It clips its rows until it is open (the transitionend handler).
        _fold(el, on) {
            if (!el || el.classList.contains('on') === on) return;
            el.classList.remove('open-done');
            el.classList.toggle('on', on);
            el.inert = !on;
            if (on && reduceMotion()) el.classList.add('open-done');
        }

        // A list just added: a copy of its row shrinks into the job count on
        // the queue's icon, speeding up as it goes, the way a window minimizes into the
        // taskbar. The copy is an inert picture (its attributes stripped, so
        // nothing finds or answers it) laid in the shell, out of reach.
        // Resolves once it has landed.
        _flyToQueue(row, from) {
            return this.opts.flyToQueue ? this.opts.flyToQueue(row, from) : Promise.resolve();
        }

        async _stage(name, key) {
            // The extension went off while the drawer was open: it takes no new jobs.
            if (this.masterOff || !this.data || this._staging.has(key)) return;
            const row = this.panes[name].querySelector(`.list-row[data-key="${CSS.escape(key)}"]`);
            const from = row && row.getBoundingClientRect();
            const copy = row && row.cloneNode(true);
            this._staging.add(key);
            this.msg[name] = '';
            const btn = row && row.querySelector('.list-add');
            if (btn) btn.disabled = true;
            const release = this.opts.holdCount();
            let outcome = null;
            try {
                outcome = await this.opts.stage(key);
            } catch (e) {
                console.warn('[ILAP] built-in list staging failed:', e);
            }
            const added = !!outcome && outcome.kind === 'added';
            if (added) await this._flyToQueue(copy, from);
            release(added);
            this._staging.delete(key);
            if (outcome && outcome.kind === 'full') this.msg[name] = t('undo_msg_full');
            await this.refresh().catch((e) => console.warn('[ILAP] built-in lists unavailable:', e));
        }

        // The ⟳ pressed. Turned on for a list on offer, it queues the list
        // at once, as its + would. One in the queue or run at this version
        // waits for the update that changes it.
        async _toggleAuto(name, key) {
            if (this.masterOff || !this.data) return;
            // Flipped before the write, so a second press reads the first.
            const on = !this.auto.has(key);
            if (on) this.auto.add(key); else this.auto.delete(key);
            try {
                await this.marks.setAuto(key, on);
            } catch (e) {
                console.warn('[ILAP] list auto-update not stored:', e);
                if (on) this.auto.delete(key); else this.auto.add(key);
                return;
            }
            if (on && !this._state(key)) {
                await this._stage(name, key);
                return;
            }
            await this.refresh().catch((e) => console.warn('[ILAP] built-in lists unavailable:', e));
        }
    }

    window.ILAP_Presets = { create: (root, opts) => new ListPanes(root, opts), label };

})();
