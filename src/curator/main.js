// SPDX-License-Identifier: GPL-3.0-or-later
(function() {
    'use strict';

    // On a curator page: an icon button like the Options gear, before it in
    // `.nav_right_side > .curator_report`, with its own filter menu. Picking a
    // filter stages a job through the EnqueueService, which also resolves its app
    // list; a queued filter's row in the same menu has the cross that removes its
    // job (Pause lives in the queue applet). Draining is the drainer's (curator/drainer.js).
    // The button's look is in button-style.js, the menu's rows and keys in menu.js.

    const t = window.ILAP.t;

    const ButtonStyle = window.ILAP.Curator.ButtonStyle;
    const BTN_ID = ButtonStyle.BTN_ID;
    const ICON_URL = chrome.runtime.getURL('assets/icons/icon48.png');

    // Filter vocabulary + label colours are shared with the popup applet (see
    // src/curator/filters.js, loaded before this script).
    const Filters = window.ILAP_Filters;
    const Store = window.ILAP.Curator.Store;
    const typeStyle = (value) => Filters.colorStyle(value);

    // Shared HTML-escaper (src/escape.js, loaded before this script).
    const esc = window.ILAP.Sanitizer.escapeHTML;

    const Menu = window.ILAP.Curator.createButtonMenu({ t, esc, filters: Filters });

    // /curator/<id>-<slug>/ → numeric id, or null on any other store page.
    // Shared parser (src/curator/filters.js) so main.js and the popup applet agree.
    const curatorId = () => Filters.curatorIdFromPath(location.pathname);

    // Boundary normalizer: the curator name comes from a third-party page (or a
    // crafted URL slug) and is persisted, so reduce it to bounded plain text
    // before it reaches storage (src/escape.js, loaded before this script).
    const clean = window.ILAP.Sanitizer.sanitizeName;

    function curatorName(id) {
        const el = document.querySelector('.curator_name');
        const name = el && el.textContent ? el.textContent.trim() : '';
        if (name) return clean(name);
        // Fall back to the URL slug so the job always has a readable label.
        const m = location.pathname.match(/^\/curator\/\d+-(.+?)\/?$/);
        if (!m) return clean(id);
        let slug;
        try { slug = decodeURIComponent(m[1]); } catch (e) { slug = m[1]; }
        return clean(slug.replace(/-/g, ' '));
    }

    const filterKey = (value) => Filters.labelKey(value);

    // Message layer over the shared bottom-right push card (src/toast.js): when
    // the message has a "{type}" placeholder, the category name is highlighted
    // bold in its colour; everything else is plain text. `opts` as
    // showToast's.
    function showToast(msgKey, value, duration, opts) {
        const tpl = t(msgKey);
        let content = tpl;
        if (value != null && tpl.indexOf('{type}') !== -1) {
            const parts = tpl.split('{type}');
            const name = document.createElement('b');
            name.style.cssText = typeStyle(value);
            name.textContent = t(filterKey(value));
            content = [parts[0] || '', name, parts[1] || ''];
        }
        window.ILAP.showToast(content, duration, opts);
    }

    // What a resolve() answered: an empty result drops the job, so the user is
    // told instead of left with a silently vanished button state. A short one is
    // a job that covers only what was read, said out loud because its row would
    // otherwise look like a complete curator with a small catalogue, and re-adding
    // is what finishes it. `curator`: its name, for a job this page did not stage
    // (adoptOrphans): the page may be any page.
    function reportResolved(res, curator) {
        const say = (key, ms) => window.ILAP.showToast((curator ? curator + ': ' : '') + t(key), ms);
        if (res && res.error) say('curator_toast_error', 4500);
        else if (res && res.partial) say('curator_toast_partial', 5000);
    }

    // Pick a filter: add a job for what the queue lacks of it (with one review
    // type queued, the other one, EnqueueService.stage). The service owns staging
    // and resolution; this gathers the page inputs and answers with the toast and
    // the flash.
    function pick(service, value, btn) {
        const id = curatorId();
        if (!id) return;
        const name = curatorName(id);
        // Nothing awaits a pick: a rejected storage call (an extension update
        // leaves this page's script running with no storage) ends here as one
        // warn line.
        const swallow = (e) => console.warn('[ILAP] curator pick failed:', e);
        service.stage(id, name, value).then((outcome) => {
            if (!outcome) return;
            if (outcome.kind === 'full') { showToast('curator_toast_full', null, 4500); return; }
            Menu.flash(btn);
            showToast('curator_toast_added', outcome.filter, null, { queued: { from: btn } });
            // For the frame on the pages of the games it ignores (list-frame.js).
            window.ILAP.Curator.DoneMarks.noteListName(id, name).catch(swallow);
            return service.resolve(id, outcome.jobId, outcome.name, outcome.filter).then((res) => reportResolved(res));
        }).catch(swallow);
    }

    // Build the control and place it just before the Options gear (the first <a>
    // in the report). Returns the wrapper + button.
    function buildButton(report) {
        const wrap = document.createElement('span');
        wrap.className = 'ilap-curator-ctl';
        // eslint-disable-next-line no-unsanitized/property -- our markup, its text through escapeHTML
        wrap.innerHTML = Menu.buttonHtml(BTN_ID, ICON_URL, t('curator_add_to_queue'));

        const gear = report.querySelector('a');
        if (gear) report.insertBefore(wrap, gear);
        else report.appendChild(wrap);

        return { wrap, btn: wrap.querySelector('#' + BTN_ID) };
    }

    // Reflect already-queued state (the button's name and barber outline, moving
    // while one of this curator's jobs runs, + the menu's queued and locked rows)
    // now and whenever the queue or the curator's drain lease changes
    // (here, in the popup applet, in another tab/window, or a job that ran to its
    // end). The re-render also hits an
    // OPEN menu, so a queue change elsewhere swaps this droplist's variant live.
    // Every subscription is bound to `signal`, like the menu's listeners: aborting
    // the injection's controller is the whole unsubscribe, whatever channels this adds.
    function wireStorageSync(btn, menu, renderMenu, signal) {
        const Log = window.ILAP.IgnoreLog;
        // Recently-undone window for the soft re-stage warning.
        const WARN_WINDOW_MS = 48 * 3600000;
        // When this curator's ignores were last rolled back, null until read. The
        // whole log is read once, and again only as a rollback job leaves the
        // queue: every gesture in any tab writes the queue, and the log moves 1-3
        // times a second in a drain.
        let undoneAt = null;
        const readUndone = async () => {
            if (undoneAt === null) {
                undoneAt = Log.lastUndoneForCurator(await Log.getLog(), curatorId(), WARN_WINDOW_MS, Date.now());
            }
            return undoneAt;
        };
        // This curator's jobs and its live drain lease. The job the lease names
        // runs, unless paused (popup_queue_rows.js statusOf). A lock with no
        // jobId is from an older build: the button moves, no row does.
        let jobs = [];
        let lock = null;
        const runningFilter = () => {
            if (!lock || !jobs.length) return null;
            if (!lock.jobId) return '';
            const job = jobs.find(j => j.id === lock.jobId);
            return job && job.status !== 'paused' && job.status !== 'enumerating' ? job.filter : null;
        };
        // Aborted = injection removed. The subscriptions go with it; this guard
        // covers a read still in flight at that moment.
        const sync = () => chrome.storage.local.get([Store.QUEUE_KEY], async (res) => {
            let undone;
            // A read that fails, as it does once the extension is updated under
            // the page, leaves the button as it is.
            try { undone = await readUndone(); } catch (e) { return; }
            if (signal.aborted) return;
            const q = Array.isArray(res[Store.QUEUE_KEY]) ? res[Store.QUEUE_KEY] : [];
            const id = curatorId();
            const types = Filters.coveredTypes(q, id);
            jobs = Filters.curatorJobs(q, id);
            const queued = new Set(jobs.map(j => j.filter));
            Menu.name(btn, t(jobs.length ? 'curator_added_state' : 'curator_add_to_queue'));
            Menu.mark(btn, menu, jobs.length > 0, runningFilter());
            const ago = Date.now() - undone;
            renderMenu(queued, types, undone > 0 && ago <= WARN_WINDOW_MS ? ago : 0);
            // A language switch reflows the rows, so an open menu is placed again.
            if (menu.classList.contains('open')) Menu.place(btn, menu);
        });
        sync();
        const id = curatorId();
        if (id) {
            Menu.watchLock(window.ILAP.Curator.Lease.LOCK_PREFIX + id, signal, (l) => {
                lock = l;
                Menu.mark(btn, menu, jobs.length > 0, runningFilter());
            });
        }
        // Not keyed on the log: the drainer writes it 1-3 times a second mid-drain
        // and each sync re-measures the menu. The warning's input changes when an
        // undo job finishes, which removes the job from the queue and lands here.
        const onChanged = (changes, area) => {
            if (area !== 'local' || !changes[Store.QUEUE_KEY]) return;
            if (Store.undoJobLeft(changes[Store.QUEUE_KEY])) undoneAt = null;
            sync();
        };
        chrome.storage.onChanged.addListener(onChanged);
        // A language change re-derives the same things a queue change does
        // (button label + menu option labels), so it rides the same sync.
        window.ILAP.i18n.onLangChange(sync);
        // Re-injected on every master flip, so these must not leak.
        signal.addEventListener('abort', () => {
            chrome.storage.onChanged.removeListener(onChanged);
            window.ILAP.i18n.offLangChange(sync);
        }, { once: true });
    }

    // Owns the injected curator-button lifecycle: the injection handle plus the
    // two gates that decide whether it's shown — the login gate and the master
    // toggle. The button is deliberately NOT surface-gated: the queue is
    // stageable and manageable from either surface, drained by the SW too (the
    // popup hosts the same applet), so the mode only decides where the UI lives,
    // not what is allowed.
    function createButtonController(service) {
        // The live injection ({ wrap, menu, ac }), or null.
        let handle = null;
        let obs = null;
        let loggedIn = false;
        let masterOn = null;   // unknown until the first storage read — inject nothing yet

        function inject(report) {
            if (report.querySelector('#' + BTN_ID)) return;
            ButtonStyle.inject();
            const { wrap, btn } = buildButton(report);
            const { menu, render } = Menu.build();
            const ac = new AbortController();
            // The menu is drawn as it opens, from the queue as it is then, and
            // live while it is open. Shut or fading, a change waits: a pick
            // never stamps "In queue" on the row it fades out with.
            let last = null;
            const draw = (...args) => {
                last = args;
                if (Menu.isShown(menu)) render(...args);
            };
            Menu.wire({
                wrap, btn, menu, signal: ac.signal,
                redraw: () => { if (last) render(...last); },
                onPick: (value) => pick(service, value, btn),
                onRemove: (value) => {
                    const id = curatorId();
                    if (!id) return;
                    service.removeQueued(id, value)
                        .catch((err) => console.warn('[ILAP] curator job removal failed:', err));
                },
            });
            wireStorageSync(btn, menu, draw, ac.signal);
            handle = { wrap, menu, ac };
        }

        function tryInject() {
            const report = document.querySelector('.nav_right_side > .curator_report');
            if (!report) return false;
            inject(report);
            return true;
        }

        // Takes the observer to stop, so a give-up timer from an EARLIER start
        // (master flipped off and on inside the window) can't clear the current one.
        function stopObserver(o = obs) {
            if (!o) return;
            o.disconnect();
            if (obs === o) obs = null;
        }

        function start() {
            if (handle || obs) return;
            if (tryInject()) return;
            // The curator chrome can render after load; watch briefly, then give up.
            const o = new MutationObserver(() => { if (tryInject()) stopObserver(o); });
            obs = o;
            o.observe(document.documentElement, { childList: true, subtree: true });
            setTimeout(() => stopObserver(o), 10000);
        }

        function remove() {
            stopObserver();
            if (!handle) return;
            handle.ac.abort();   // every listener and subscription of the injection
            handle.wrap.remove();
            handle.menu.remove();   // lives on <body>, not inside the wrapper
            ButtonStyle.remove();   // inject() puts it back with the button
            handle = null;
        }

        function apply() {
            if (loggedIn && masterOn === true) start();
            else remove();
        }

        return {
            // Login gate settled positive: inject.
            onLogin() { loggedIn = true; apply(); },
            // The global master toggle: off removes the control, on puts it back.
            // Already-staged jobs are untouched.
            setMaster(on) { masterOn = on; apply(); }
        };
    }

    function boot() {
        const C = window.ILAP.Curator;
        const service = new C.EnqueueService({
            store: C.Store, cache: C.Cache, enumerator: C.Enumerator, filters: Filters, dlc: window.ILAP.Dlc,
            maxJobs: C.Store.MAX_JOBS
        });

        // Any store page takes over a job a closed tab left without its list.
        // With the master off or signed out, Steam is not asked.
        service.adoptOrphans(async () => !(await window.ILAP.IgnoreGate.stopVerdict()))
            .then(answers => answers.forEach(a => reportResolved(a.res, a.name)))
            .catch((e) => console.warn('[ILAP] curator job adoption failed:', e));

        if (!curatorId()) return;          // the button is a curator page's alone

        const ctl = createButtonController(service);

        // Login gate: staging an ignore job makes no sense without a Steam
        // session, so the control isn't injected at all on a logged-out page
        // (same SteamAuth policy as the widget lock — header DOM first, live
        // probe only when there is no header to read).
        window.ILAP.SteamAuth.resolveLogin().then((ok) => { if (ok) ctl.onLogin(); });

        // Master gate, resolved and then followed live (no reload needed).
        const setMaster = (on) => ctl.setMaster(on);
        window.ILAP.MasterSwitch.watch({ onInit: setMaster, onChange: setMaster });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
    } else {
        boot();
    }
})();
