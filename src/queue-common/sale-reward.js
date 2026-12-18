// SPDX-License-Identifier: GPL-3.0-or-later
(function() {
    'use strict';

    // The Discovery Queue sale reward: the stickers a Steam sale hands out for
    // going through a queue. Steam's Subscriber Agreement (4.C) rules out
    // earning rewards or progress without genuine user input, so the queue
    // automators ask here before they advance a queue on their own, and while
    // the reward is still unearned, advancing stays the user's.
    //
    // Read the way Steam's own end-of-queue card reads it (verified live): one
    // GetClaimedSaleRewards call through the store's own /um/ route, which
    // runs on the session cookies with no token. Its answer has the sale's
    // definition (window, items per queue) and the account's progress. One
    // finished queue grants every item of the definition at once, the Classic
    // Discovery Queue included.
    //
    // Asked only when an automator is about to advance a queue itself: a DQ
    // Start and every advance of the DQ loop after it, or a Classic Discovery
    // Queue advance after an ignore. Never on a page load, and never by the
    // curator drain.
    //
    // check() resolves to one of:
    //   'allowed' — no sale reward is running, this account has earned it, or
    //               the answer could not be read (signed out, Steam down, a
    //               changed shape). An unreadable answer lets the run go on;
    //   'pending' — a reward is running and not yet earned.
    // Callers refuse on 'pending'. check({ fresh: true }) is for a Start the
    // user clicked: it reuses no short-lived answer, so a run never starts on
    // an answer from before a sale began. A click is the only throttle it needs.

    window.ILAP = window.ILAP || {};

    const STATUS = Object.freeze({ ALLOWED: 'allowed', PENDING: 'pending' });

    const ENDPOINT = 'https://store.steampowered.com/um/SaleItemRewards/GetClaimedSaleRewards/';
    // The request message: sale_def_type (1) = 2, the Discovery Queue reward,
    // and language (2) = 'english'. Protobuf, as Steam's own page sends it.
    const REQUEST = btoa(String.fromCharCode(0x08, 2, 0x12, 7) + 'english');
    // Steam's result code for "OK". The HTTP status is 200 either way.
    const ERESULT_OK = '1';

    // The last answer, for every tab: { status, until, account } (`until` in
    // epoch ms). Only the answers that let an automated run go on are reused,
    // inside `until`, so one advance per game costs nothing:
    //   'done'    — up to 6 h, never past the sale's end: nothing can un-earn
    //               the reward. One account's progress, so reused only for that
    //               account: signing into another one in the same browser asks
    //               again. The account is the one the page loaded with, and the
    //               answer comes from the live cookies. A tab left open on
    //               account A after a switch to B can write B's 'done' as A's.
    //               Accepted, since no cheap source ties the two together. The
    //               6 h cap bounds how long such an answer lasts;
    //   'none'    — no reward running: a minute, or until one is due to start.
    //               A sale can begin inside it, so it is short: an automated run
    //               goes at most that long into a new sale on an old answer;
    //   'unknown' — unreadable: a minute too, so a Steam outage costs one
    //               request a minute and no request per game.
    // 'pending' is written (it replaces a stale answer) but never reused: it is
    // asked again only at a human pace — a refused Start is clicked again, a
    // locked Classic Discovery Queue moves when the user presses Next, the
    // Discovery Queue loop stops at its first refusal — so a queue just
    // finished by hand counts at the next check.
    // An unreadable answer within 10 min of this account's 'pending' keeps the
    // refusal and writes nothing. One failed request must not open a queue
    // whose reward is still unearned: the Discovery Queue loop finishes a queue
    // in about 30 s. The record is read again after the request, so a
    // 'pending' another tab wrote meanwhile counts too.
    const CACHE_KEY = 'ilap_sale_reward';
    const TTL = Object.freeze({ none: 60000, pending: 0, unknown: 60000 });
    // A record further out than any sale lasts is corruption, not an answer.
    const MAX_AHEAD = 31 * 86400000;
    const PENDING_HOLD = 10 * 60000;
    const DONE_TTL = 6 * 3600000;
    const CALL_TIMEOUT_MS = 5000;
    const VERDICT = Object.freeze({
        done: STATUS.ALLOWED, none: STATUS.ALLOWED, unknown: STATUS.ALLOWED, pending: STATUS.PENDING,
    });

    // Storage shim, duplicated per world on purpose (see src/curator/store.js).
    const get = (query) => new Promise(r => chrome.storage.local.get(query, r));
    const set = (obj) => new Promise(r => chrome.storage.local.set(obj, r));

    // One protobuf message's fields: { field number: value }, the last one
    // winning. A varint is a number, a length-delimited field its bytes (a
    // nested message is read with another call). Throws on bytes that do not
    // parse.
    function readMessage(bytes) {
        const out = {};
        let i = 0;
        const varint = () => {
            let v = 0, mul = 1, b;
            do {
                if (i >= bytes.length || mul > 2 ** 63) throw new Error('bad varint');
                b = bytes[i++];
                v += (b & 0x7f) * mul;
                mul *= 128;
            } while (b & 0x80);
            return v;
        };
        while (i < bytes.length) {
            const key = varint();
            const field = Math.floor(key / 8), wire = key % 8;
            if (wire === 0) out[field] = varint();
            else if (wire === 2) {
                const len = varint();
                if (i + len > bytes.length) throw new Error('bad length');
                out[field] = bytes.subarray(i, i + len);
                i += len;
            } else if (wire === 1) i += 8;
            else if (wire === 5) i += 4;
            else throw new Error('bad wire type');
        }
        if (i > bytes.length) throw new Error('truncated');
        return out;
    }

    // A count or a time from the answer: a number, or NaN for a field of the
    // wrong type. Protobuf leaves zeros out, so a missing field is 0.
    const num = (v) => (v === undefined ? 0 : typeof v === 'number' ? v : NaN);

    // The answer's fields, or null on any failure.
    async function call() {
        try {
            const res = await window.ILAP.SteamNet.fetchWithTimeout(
                ENDPOINT + '?input_protobuf_encoded=' + encodeURIComponent(REQUEST),
                { credentials: 'include', headers: { Accept: 'application/octet-stream' } },
                CALL_TIMEOUT_MS);
            if (!res.ok || res.headers.get('x-eresult') !== ERESULT_OK) return null;
            // Copied into this world's own buffer. In Firefox the fetched buffer
            // is the page's, and subarray() on it throws through the Xray wrapper.
            return readMessage(Uint8Array.from(new Uint8Array(await res.arrayBuffer())));
        } catch (e) {
            return null;
        }
    }

    // The signed-in SteamID from the store page's own config, or null.
    function readAccount() {
        try {
            const info = JSON.parse(document.getElementById('application_config').dataset.userinfo);
            const id = info && info.logged_in && String(info.steamid);
            return id && /^\d+$/.test(id) ? id : null;
        } catch (e) {
            return null;
        }
    }

    // Ask Steam. Resolves the record to cache: { status, until } (run() adds
    // whose it is).
    async function ask(now) {
        const brief = (status) => ({ status, until: now + TTL[status] });
        const claimed = await call();
        if (!claimed) return brief('unknown');
        // No definition: no Discovery Queue reward is running.
        if (claimed[3] === undefined) return brief('none');
        let def;
        try { def = readMessage(claimed[3]); } catch (e) { return brief('unknown'); }
        const start = num(def[4]) * 1000, end = num(def[5]) * 1000;
        if (!(start > 0) || !(end > 0)) return brief('unknown');
        if (now >= end) return brief('none');
        if (now < start) return { status: 'none', until: Math.min(start, now + TTL.none) };
        const need = num(def[6]);
        const earned = num(claimed[2]);
        if (!(need > 0) || !Number.isFinite(earned)) return brief('unknown');
        if (earned < need) return brief('pending');
        return { status: 'done', until: Math.min(end, now + DONE_TTL) };
    }

    async function run(fresh) {
        const now = Date.now();
        const account = readAccount();
        const cached = (await get({ [CACHE_KEY]: null }))[CACHE_KEY];
        const reusable = cached && Number.isFinite(cached.until)
            && now < cached.until && cached.until <= now + MAX_AHEAD
            && ((cached.status === 'done' && account && cached.account === account)
                || ((cached.status === 'none' || cached.status === 'unknown') && !fresh));
        if (reusable) return VERDICT[cached.status];
        const record = Object.assign(await ask(now), { account });
        if (record.status === 'unknown' && account) {
            const latest = (await get({ [CACHE_KEY]: null }))[CACHE_KEY];
            if (latest && latest.status === 'pending' && latest.account === account
                && Number.isFinite(latest.until) && Math.abs(now - latest.until) < PENDING_HOLD) {
                return STATUS.PENDING;
            }
        }
        await set({ [CACHE_KEY]: record });
        return VERDICT[record.status];
    }

    // Checks made while one is in flight in this tab share its answer. A fresh
    // one runs on its own: the one in flight may be answered from the cache.
    let inFlight = null;
    function check(opts) {
        if (opts && opts.fresh) return run(true);
        if (!inFlight) inFlight = run(false).finally(() => { inFlight = null; });
        return inFlight;
    }

    window.ILAP.SaleReward = Object.freeze({ check, STATUS, CACHE_KEY, TTL });
})();
