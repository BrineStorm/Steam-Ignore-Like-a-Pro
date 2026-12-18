// SPDX-License-Identifier: GPL-3.0-or-later
//
// src/queue-common/sale-reward.js in a `vm` sandbox, for the unit spec and the live setup alike:
// both run the product's own code rather than a copy of its rules. The caller
// supplies the network (`fetchWithTimeout`, as SteamNet's), the page's account
// (`account`: a SteamID, null = signed out, undefined = no config element at
// all), the shared storage (`store`) and the clock (`nowMs`, movable through
// the returned `clock`).
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = path.join(__dirname, '..', 'src', 'queue-common', 'sale-reward.js');
const ENDPOINT = 'https://store.steampowered.com/um/SaleItemRewards/GetClaimedSaleRewards/';

function loadSaleReward({ fetchWithTimeout, account, store = {}, nowMs = Date.now() }) {
    const clock = { ms: nowMs };
    const userinfo = account === null ? { logged_in: false } : { logged_in: true, steamid: account };
    const sandbox = {
        window: { ILAP: { SteamNet: { fetchWithTimeout } } },
        document: {
            getElementById: (id) => (id === 'application_config' && account !== undefined
                ? { dataset: { userinfo: JSON.stringify(userinfo) } }
                : null),
        },
        chrome: {
            storage: {
                local: {
                    get: (query, cb) => {
                        const out = {};
                        for (const [k, dflt] of Object.entries(query)) out[k] = k in store ? store[k] : dflt;
                        cb(out);
                    },
                    set: (obj, cb) => { Object.assign(store, obj); cb && cb(); },
                },
            },
        },
        Date: { now: () => clock.ms },
        JSON, Math, Number, Object, Promise, String, Error, Uint8Array, encodeURIComponent, btoa,
    };
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(SRC, 'utf8'), sandbox, { filename: 'sale-reward.js' });
    return { SaleReward: sandbox.window.ILAP.SaleReward, store, clock };
}

// --- the answer's protobuf, both ways ---------------------------------------
// CSaleItemRewards_GetClaimedSaleRewards_Response: 1 num_items_granted,
// 2 num_items_earned, 3 current_def (CSteamItemRewardDefinition: 1 id, 2 appid,
// 3 event id, 4 rtime_start_time, 5 rtime_end_time, 6 num_items_per_def,
// 7 reward_def_type), 4 reward_items (repeated). A field left undefined is left
// out, as Steam leaves out zeros.
function varint(n) {
    const out = [];
    do {
        let b = n % 128;
        n = Math.floor(n / 128);
        if (n > 0) b |= 0x80;
        out.push(b);
    } while (n > 0);
    return out;
}
function field(no, v) {
    if (v === undefined) return [];
    if (typeof v === 'number') return [...varint(no * 8), ...varint(v)];
    const bytes = [...v];
    return [...varint(no * 8 + 2), ...varint(bytes.length), ...bytes];
}
const DEF_FIELDS = ['sale_reward_def_id', 'appid', 'virtual_item_reward_event_id',
    'rtime_start_time', 'rtime_end_time', 'num_items_per_def', 'reward_def_type'];
function encodeDef(def) {
    return Buffer.from(DEF_FIELDS.flatMap((name, i) => field(i + 1, def[name])));
}
// `items`: raw bytes of each reward_items entry, for a test that needs some.
function encodeClaimed({ granted, earned, def, items = [] }) {
    return Buffer.from([
        ...field(1, granted), ...field(2, earned),
        ...(def ? field(3, encodeDef(def)) : []),
        ...items.flatMap(item => field(4, item)),
    ]);
}
// The fields a test or a log needs back, from an answer's bytes.
function decodeClaimed(bytes) {
    const read = (buf) => {
        const out = {};
        let i = 0;
        const v = () => { let n = 0, m = 1, b; do { b = buf[i++]; n += (b & 0x7f) * m; m *= 128; } while (b & 0x80); return n; };
        while (i < buf.length) {
            const key = v(), no = Math.floor(key / 8), wire = key % 8;
            if (wire === 0) out[no] = v();
            else if (wire === 2) { const len = v(); out[no] = buf.subarray(i, i + len); i += len; }
            else if (wire === 1) i += 8;
            else if (wire === 5) i += 4;
            else break;
        }
        return out;
    };
    const top = read(bytes);
    const def = top[3] ? read(top[3]) : null;
    return {
        earned: top[2] || 0,
        fields: Object.keys(top).map(Number),
        def: def && { start: def[4], end: def[5], perDef: def[6] },
    };
}

// The answer as a fetch Response the product reads: `eresult` in its header.
function claimedResponse(bytes, { eresult = '1', status = 200 } = {}) {
    return {
        ok: status >= 200 && status < 300,
        status,
        headers: { get: (h) => (h.toLowerCase() === 'x-eresult' ? eresult : null) },
        arrayBuffer: async () => Uint8Array.from(bytes || []).buffer,
    };
}

// The live suites walk Steam's real Discovery Queue: the Explore Queue specs
// navigate /explore/next/ and press Next, and merely opening the Discovery
// Queue modal makes Steam's page skip a card. During a sale that rewards going
// through the queue (stickers) that earns the reward with no human input —
// exactly what the product refuses to do.
// So the run asks the product's own check up front (global-setup), and every
// entry into a live queue skips unless the answer is 'allowed'. The product
// lets an unreadable answer through; the suite does not.
const VERDICT_ENV = 'ILAP_SALE_REWARD';
const STORE = 'https://store.steampowered.com';
const VERDICT_OF = { done: 'allowed', none: 'allowed', pending: 'pending', unknown: 'unknown' };

// The saved session's verdict: 'allowed' | 'pending' | 'unknown', from the
// product's check run against live Steam. Asked from a real store page, as the
// content script asks: a saved session whose login cookie has lapsed reads
// signed-out to a bare request, while the page renews it on load (the queue
// specs run in a browser, so that is the session they act as).
// Resolves { verdict, account, detail }: `account` is the page's SteamID or
// null signed out (undefined with no config), `detail` is for the setup log — whose session
// it was and what Steam answered — so an 'allowed' on an account that earned
// the reward days ago reads as that, not as a guard that let the run through.
async function liveSaleRewardVerdict(page) {
    await page.goto(STORE + '/', { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    const account = await page.evaluate(() => {
        try {
            const info = JSON.parse(document.getElementById('application_config').dataset.userinfo);
            return info.logged_in ? String(info.steamid) : null;
        } catch (e) {
            return undefined;
        }
    });
    let answer = null;
    const { SaleReward, store } = loadSaleReward({
        account,
        fetchWithTimeout: async (url, opts, timeoutMs) => {
            answer = null;
            const r = await page.evaluate(async ([u, o, ms]) => {
                const ctl = new AbortController();
                setTimeout(() => ctl.abort(), ms);
                const res = await fetch(u, Object.assign(o, { signal: ctl.signal }));
                return { status: res.status, eresult: res.headers.get('x-eresult'),
                    bytes: Array.from(new Uint8Array(await res.arrayBuffer())) };
            }, [url, { credentials: opts.credentials, headers: opts.headers }, timeoutMs || 10000]);
            answer = r;
            return claimedResponse(r.bytes, { eresult: r.eresult, status: r.status });
        },
    });
    // Signed in, an unreadable answer is asked again twice: one blip is no verdict.
    let record = null;
    for (let attempt = 0; attempt < 3; attempt++) {
        if (attempt) await page.waitForTimeout(2000);
        await SaleReward.check({ fresh: true });
        record = store[SaleReward.CACHE_KEY];
        if (!account || (record && record.status !== 'unknown')) break;
    }
    let status = record && record.status;
    // 'none' from an answer with a field the known shape lacks may be a moved
    // definition, so the suite reads it as unknown. The product allows either way.
    if (status === 'none' && answer && answer.eresult === '1' && unknownFields(answer).length) status = 'unknown';
    return { verdict: VERDICT_OF[status] || 'unknown', account, detail: describeAnswer(account, answer) };
}

// The answer's top-level fields outside the known 1–4, or ['?'] for bytes that
// do not decode.
function unknownFields(answer) {
    try {
        return decodeClaimed(Uint8Array.from(answer.bytes)).fields.filter(n => ![1, 2, 3, 4].includes(n));
    } catch (e) {
        return ['?'];
    }
}

// "account …1234, sale until YYYY-MM-DD, earned 3/3". Total: a log line must
// never throw on the very shape it is there to report.
function describeAnswer(account, answer) {
    const day = (sec) => (Number.isFinite(sec) && sec > 0 ? new Date(sec * 1000).toISOString().slice(0, 10) : '?');
    const parts = [account ? `account …${account.slice(-4)}` : 'signed out'];
    if (!answer) parts.push('no answer');
    else if (answer.eresult !== '1') parts.push(`HTTP ${answer.status}, eresult ${answer.eresult}`);
    else {
        const extra = unknownFields(answer);
        if (extra.length) parts.push(`unknown fields ${extra.join(',')}`);
        try {
            const { earned, def } = decodeClaimed(Uint8Array.from(answer.bytes));
            if (!def) parts.push('no sale reward definition');
            else parts.push(`sale until ${day(def.end)}`, `earned ${earned}/${def.perDef}`);
        } catch (e) {
            parts.push(`${answer.bytes.length} bytes that do not decode`);
        }
    }
    return parts.join(', ');
}

// The verdict global-setup records when a signed-in check still reads
// 'unknown' after its retries: the product's check is broken, and
// sale-reward-account.spec.js turns that red.
const UNREADABLE = 'unreadable';

// Call first thing in a helper that enters a live queue, inside the test.
// No verdict at all (global-setup did not run) counts as not allowed.
function skipUnlessQueueRewardSafe() {
    const { test } = require('@playwright/test');
    const verdict = process.env[VERDICT_ENV] || 'unknown';
    test.skip(verdict !== 'allowed', verdict === 'pending'
        ? 'A Steam sale queue reward is not earned on this account yet: go through one Discovery Queue by hand, then rerun'
        : 'Could not tell whether a Steam sale queue reward is pending, so the live queue is left alone');
}

module.exports = {
    loadSaleReward, liveSaleRewardVerdict, skipUnlessQueueRewardSafe, VERDICT_ENV, UNREADABLE,
    ENDPOINT, encodeClaimed, decodeClaimed, claimedResponse,
};
