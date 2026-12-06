// SPDX-License-Identifier: GPL-3.0-or-later
(function() {
    'use strict';

    window.ILAP = window.ILAP || {};
    window.ILAP.ManualIgnore = window.ILAP.ManualIgnore || {};

    // Which games on a store page count for the Tags tab's picked tags. A game
    // counts for a tag when the tag is among its first `top` tags on Steam (the
    // Tags tab's depth, Settings.normalizeTagTop), the ones most players voted
    // for. The tags come from Steam's store lookup, one read per batch of games
    // the page shows (fetchTopTags), as deep as the depth goes, and are kept for the
    // page: a page that grows, a scan that follows or a new depth asks only for
    // the games it has not seen. The Tags tab's level (ai-browse.js, a second
    // AiBrowse) flags, blurs or queues the games that count.

    // A failed read is tried again on a later scan, no sooner than this.
    const RETRY_MS = 60000;

    class TagLookup {
        // deps:
        //   fetchTop(appids) → Promise<Map appid string → [tag id] | null>, each
        //     game's tags by votes, at most `batch` games at a time (SteamNet.fetchTopTags)
        //   pace() → Promise, the read's turn in the ignores' stream (IgnoreGate.paceRead)
        //   active() → bool: the reads are still wanted (the master switch and
        //     the Tags tab on), asked before each batch
        //   batch: how many games one read asks for
        constructor(deps) {
            if (!deps || typeof deps.fetchTop !== 'function') throw new TypeError('[ILAP] TagLookup needs deps.fetchTop');
            if (typeof deps.pace !== 'function') throw new TypeError('[ILAP] TagLookup needs deps.pace');
            if (typeof deps.active !== 'function') throw new TypeError('[ILAP] TagLookup needs deps.active');
            if (!Number.isInteger(deps.batch) || deps.batch < 1) throw new TypeError('[ILAP] TagLookup needs deps.batch');
            this.d = deps;
            // appid string → its top tag ids, [] for a game Steam had no answer for.
            this.top = new Map();
            this._failedAt = 0;
            // One read run at a time: a scan's two asks (its games and their
            // kinds) and a scan that follows wait for it and find it all known.
            this._run = Promise.resolve();
        }

        // Reads the tags of the games of `appids` not read yet. Asks made
        // together share one run.
        read(appids) {
            return this._fill(this._missing(appids));
        }

        // Whether read would ask Steam about some of `appids`: one is not read
        // yet, and no failed read is waiting out its RETRY_MS.
        lacks(appids) {
            return this._missing(appids).length > 0 && Date.now() - this._failedAt >= RETRY_MS;
        }

        // The games of `appids` that count for one of `tagIds` among their
        // first `top` tags, from the reads made so far: Map appid string → the
        // tag id it counts for, its highest of them. A game not read yet
        // counts for none.
        known(appids, tagIds, top) {
            const want = new Set([].concat(tagIds || []).map(Number));
            const out = new Map();
            if (!want.size) return out;
            for (const appid of new Set([].concat(appids || []).map(String))) {
                const tags = this.top.get(appid);
                const hit = tags && tags.slice(0, top).find(id => want.has(id));
                if (hit !== undefined) out.set(appid, hit);
            }
            return out;
        }

        // Where `tagId` stands among the game's tags by votes, from 1, as the
        // last read found them: 0 when it has none of them or is not read yet.
        place(appid, tagId) {
            const tags = this.top.get(String(appid));
            return tags ? tags.indexOf(Number(tagId)) + 1 : 0;
        }

        _missing(appids) {
            return Array.from(new Set([].concat(appids || []).map(String)))
                .filter(appid => /^\d+$/.test(appid) && !this.top.has(appid));
        }

        _fill(games) {
            const run = this._run.then(() => this._fetchMissing(games));
            this._run = run.catch(() => {});
            return run;
        }

        async _fetchMissing(games) {
            // What a run before this one read is not read again.
            const missing = games.filter(appid => !this.top.has(appid));
            if (!missing.length || Date.now() - this._failedAt < RETRY_MS) return;
            for (let i = 0; i < missing.length; i += this.d.batch) {
                const slice = missing.slice(i, i + this.d.batch);
                await this.d.pace();
                if (!this.d.active()) return;
                const got = await this.d.fetchTop(slice).catch(() => null);
                if (!got) {
                    this._failedAt = Date.now();
                    return;
                }
                for (const appid of slice) this.top.set(appid, got.get(appid) || []);
            }
        }
    }

    window.ILAP.ManualIgnore.TagLookup = TagLookup;
})();
