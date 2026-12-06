// SPDX-License-Identifier: GPL-3.0-or-later
(function() {
    'use strict';

    window.ILAP = window.ILAP || {};
    window.ILAP.ManualIgnore = window.ILAP.ManualIgnore || {};

    // The three kinds of mark a tab paints for its gestures, each the model of
    // one kind (ignore-manager.js IgnoreManager drives them):
    //   BadgeMarks  the games this tab badged IGNORED, kept across reloads
    //   TintMarks   greyed capsules, whose mark is Steam's own flag, tinted
    //   BundleMarks finished bundles, badged under their key, and their games

    const SESSION_KEY = 'ilap_session_map_v2';

    // Each collaborator is checked as the model is built: a missing one would
    // fail at the first gesture, or, for BadgeMarks' storage, never (its reads
    // and writes swallow every error).
    function need(cls, what, dep, fns) {
        if (!dep || !fns.every(fn => typeof dep[fn] === 'function')) {
            throw new TypeError(`[ILAP] ${cls} needs ${what}`);
        }
    }
    // A finished bundle's key, and the links its capsules use (bundle.js).
    const BUNDLE_KEY_RE = /^(bundle|sub)_\d+$/;
    const BUNDLE_LINKS = 'a[href*="/bundle/"], a[href*="/sub/"]';

    // The games this tab badged: the reason each was queued with, when this tab
    // queued it, and whether a browsing switch did: the AI tab's (its badge
    // says AI) or the Tags tab's. When
    // is the cooldown, and what a cancel asks the queue for: an entry queued by
    // then contains this tab's swipe, a later one is somebody else's.
    // Persisted in the page's sessionStorage (`session`: get/set), rows
    // [appid, reason, ts?, auto?], auto 1 for the AI tab and 2 for the Tags
    // tab. A change is written by `save()`, once per batch.
    const AUTO_KINDS = { 1: 'ai', 2: 'tag' };

    class BadgeMarks {
        constructor(session) {
            need('BadgeMarks', 'session', session, ['get', 'set']);
            this.session = session;
            this.reasons = new Map();
            this.times = new Map();
            // appid → 'ai' | 'tag', the switch that shot it.
            this.auto = new Map();
            this._load();
        }

        _load() {
            try {
                const stored = this.session.get(SESSION_KEY);
                if (!stored) return;
                // sessionStorage is the Steam page's origin, so this is untrusted
                // input, not our own state read back. These appids go straight
                // into querySelectorAll and new RegExp (IgnoreManager
                // refreshBadgesForGame, ui.js render/unrender/syncMasks), where a
                // `"` or a `(` is not a wrong badge but a thrown DOMException
                // that kills the whole badge pass. A digit string is the only
                // thing this tab ever wrote (EventParser takes it from an /app/
                // href match).
                const rows = JSON.parse(stored)
                    .filter(([appid]) => typeof appid === 'string' && /^\d+$/.test(appid));
                // A swipe time from the future is no time of ours: it would hold
                // the cooldown shut for good and let a cancel claim another tab's
                // entry. Without one the cancel errs safe (a real rollback).
                const now = Date.now();
                for (const [appid, reason, ts, auto] of rows) {
                    this.reasons.set(appid, reason);
                    if (Number.isFinite(ts) && ts <= now) this.times.set(appid, ts);
                    if (auto === 1 || auto === 2) this.auto.set(appid, AUTO_KINDS[auto]);
                }
            } catch (e) { /* ignore */ }
        }

        save() {
            try {
                this.session.set(SESSION_KEY, JSON.stringify(Array.from(this.reasons, ([appid, reason]) => {
                    const row = [appid, reason, this.times.get(appid)];
                    if (this.auto.has(appid)) row.push(this.auto.get(appid) === 'tag' ? 2 : 1);
                    return row;
                })));
            } catch (e) { /* ignore */ }
        }

        has(appid) { return this.reasons.has(appid); }
        reason(appid) { return this.reasons.get(appid) || 0; }
        queuedAt(appid) { return this.times.get(appid); }
        isAuto(appid) { return this.auto.has(appid); }
        // 'ai' or 'tag' for a game a browsing switch shot, else null.
        autoKind(appid) { return this.auto.get(appid) || null; }
        get size() { return this.reasons.size; }
        appids() { return Array.from(this.reasons.keys()); }

        // `auto`: falsy for a swipe's, else the switch that shot it ('tag' for
        // the Tags tab's, any other for the AI tab's).
        add(appid, reason, ts, auto) {
            this.reasons.set(appid, reason);
            this.times.set(appid, ts);
            if (auto) this.auto.set(appid, auto === 'tag' ? 'tag' : 'ai');
            else this.auto.delete(appid);
        }

        // True when the game was badged here.
        delete(appid) {
            this.times.delete(appid);
            this.auto.delete(appid);
            return this.reasons.delete(appid);
        }
    }

    // A gesture on a capsule Steam already greys out (the game is on the
    // account's list) sets its reason, and Steam's flag takes the gesture's
    // colour instead of a badge of ours: such games stay out of BadgeMarks (no
    // badge click, no solo un-ignore). appid -> the reason queued.
    // Also the games un-ignored since this page loaded, in any tab (the
    // ilap_unignored pulse, reason 'undo'): Steam keeps its grey on them until
    // a reload, so its `ds_ignored` is stale for exactly these.
    // `renderer`: SteamFlagTint (ui.js), steamGreyed / tintSteamFlag / untintSteamFlag.
    class TintMarks {
        constructor(renderer) {
            need('TintMarks', 'renderer', renderer, ['steamGreyed', 'tintSteamFlag', 'untintSteamFlag']);
            this.renderer = renderer;
            this.reasons = new Map();
            this.unignored = new Set();
        }

        has(appid) { return this.reasons.has(appid); }
        reason(appid) { return this.reasons.get(appid); }
        get size() { return this.reasons.size; }

        // Steam's grey on the capsule, unless it is stale: the flag element, or null.
        greyed(link, appid) {
            return this.unignored.has(appid) ? null : this.renderer.steamGreyed(link);
        }

        // Anything that says the game is on Steam's list, or was, on this page.
        claims(link, appid) {
            return this.reasons.has(appid) || this.unignored.has(appid) || !!this.renderer.steamGreyed(link);
        }

        set(appid, reason) { this.reasons.set(appid, reason); }

        // True when the game had a tint, now gone.
        clear(appid) {
            if (!this.reasons.delete(appid)) return false;
            this.renderer.untintSteamFlag(appid);
            return true;
        }

        noteUnignored(appid) { this.unignored.add(appid); }

        // The tint on one link's flag, when the game has one and Steam greys it.
        paint(link, appid) {
            if (!this.reasons.has(appid)) return;
            const flag = this.renderer.steamGreyed(link);
            if (flag) this.renderer.tintSteamFlag(flag, appid, this.reasons.get(appid));
        }

        // Master off: the flags back to Steam's own colour. The model stays.
        hide() {
            for (const appid of this.reasons.keys()) this.renderer.untintSteamFlag(appid);
        }
    }

    // Bundles whose ignore job ran to its end ('<bundle|sub>_<id>', from
    // ilap_ignored_bundles): their capsules have the IGNORED badge too, and so
    // do the games the job left on Steam's list (the mark's `ignored`, appid →
    // reason), on any link to them. So does a package or bundle capsule whose
    // games are all among those, such as a package row on a bundle's page.
    // `renderer`: BadgeRenderer's render / unrender.
    class BundleMarks {
        constructor(renderer) {
            need('BundleMarks', 'renderer', renderer, ['render', 'unrender']);
            this.renderer = renderer;
            this.keys = new Set();
            this.apps = new Map();
            // Capsules badged for their games: key → the appids the page lists.
            this.covered = new Map();
        }

        has(key) { return this.keys.has(key) || this.covered.has(key); }
        get size() { return this.keys.size; }
        list() { return Array.from(new Set([...this.keys, ...this.covered.keys()])); }
        // A game's reason when a finished bundle ignored it, else undefined.
        reason(appid) { return this.apps.get(appid); }
        games() { return Array.from(this.apps.keys()); }

        // The finished bundles, as stored ({ key: mark }). A mark that went or
        // turned partial (a rollback of one of its games) takes its capsules'
        // badges with it.
        // Returns the games no mark has any more: their badges are the
        // caller's to take off, as a gesture may have badged one too.
        set(marks) {
            const all = marks && typeof marks === 'object' ? marks : {};
            const valid = Object.keys(all).filter(k => BUNDLE_KEY_RE.test(k) && all[k]);
            // A mark with a game rolled back out of it badges no capsule.
            const next = new Set(valid.filter(k => !all[k].partial));
            const apps = new Map();
            for (const key of valid) {
                const ignored = all[key] && all[key].ignored;
                if (!ignored || typeof ignored !== 'object') continue;
                for (const [appid, reason] of Object.entries(ignored)) {
                    if (/^\d+$/.test(appid)) apps.set(appid, reason === 2 ? 2 : 0);
                }
            }
            for (const key of this.keys) if (!next.has(key)) this.renderer.unrender(key);
            for (const [key, ids] of this.covered) {
                if (ids.every(a => apps.has(a))) continue;
                this.covered.delete(key);
                this.renderer.unrender(key);
            }
            const gone = Array.from(this.apps.keys()).filter(a => !apps.has(a));
            this.keys = next;
            this.apps = apps;
            return gone;
        }

        // A finished bundle's capsules, badged under its key in place of an appid,
        // and the capsules whose games it ignored. Only a link with art in it, as
        // only such a link takes the gesture (gestures.js _bundleIntent).
        paint(root) {
            if (!this.keys.size && !this.apps.size) return;
            for (const link of root.querySelectorAll(BUNDLE_LINKS)) {
                if (!link.querySelector || !link.querySelector('img, video')) continue;
                const m = (link.getAttribute('href') || '').match(/\/(bundle|sub)\/(\d+)([/?#]|$)/);
                if (!m) continue;
                const key = m[1] + '_' + m[2];
                if (this.keys.has(key)) {
                    this.renderer.render(link, key, 0);
                    continue;
                }
                const ids = this._gamesOf(link, m[1], m[2]);
                if (!ids || !ids.every(a => this.apps.has(a))) continue;
                this.covered.set(key, ids);
                this.renderer.render(link, key, ids.every(a => this.apps.get(a) === 2) ? 2 : 0);
            }
        }

        // The appids Steam lists on the link's capsule (data-ds-appid on the
        // element that has its package or bundle id), or null. Null too where
        // Steam greys the capsule itself, as for a bundle's games (IgnoreManager).
        _gamesOf(link, kind, id) {
            const attr = kind === 'sub' ? 'data-ds-packageid' : 'data-ds-bundleid';
            const item = !link.closest('.ds_ignored') && link.closest(`[${attr}="${id}"][data-ds-appid]`);
            const ids = item ? item.getAttribute('data-ds-appid').split(',') : [];
            return ids.length && ids.every(a => /^\d+$/.test(a)) ? ids : null;
        }

        hide() {
            for (const key of this.list()) this.renderer.unrender(key);
            for (const appid of this.apps.keys()) this.renderer.unrender(appid);
        }
    }

    Object.assign(window.ILAP.ManualIgnore, { BadgeMarks, TintMarks, BundleMarks, SESSION_KEY });
})();
