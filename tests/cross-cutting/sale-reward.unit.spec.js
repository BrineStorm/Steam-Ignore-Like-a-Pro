// SPDX-License-Identifier: GPL-3.0-or-later
const { test, expect } = require('@playwright/test');
const { loadSaleReward, encodeClaimed, claimedResponse, ENDPOINT } = require('../_sale-reward.js');

// SaleReward (src/queue-common/sale-reward.js) as a Node unit — no browser, no Steam. What it
// decides is whether a queue automator may advance a queue on its own, so the
// contract is about which answers unlock and which do not:
//   - no sale reward running, or an earned one → 'allowed';
//   - a running one not yet earned → 'pending';
//   - an answer that cannot be read (signed out, Steam down, a changed shape)
//     → 'allowed' too, unless this account read 'pending' within 10 minutes.
// And about what it costs: the answers that let a run go on are cached for
// every tab, each for as long as it can hold, so one advance per game sends
// next to nothing; 'pending' is asked again each time, which only ever happens
// at a human pace.
// And about whose answer it is: an account's progress is never reused for
// another account signed into the same browser.
// The answers have the shape Steam returned live (Winter Sale): an account at
// 0/3 and one at 3/3, zeros left out.

const NOW = 1798000000;   // seconds, inside the window below
const DEF = {
    sale_reward_def_id: 11, appid: 5612210, virtual_item_reward_event_id: 70,
    rtime_start_time: 1797529500, rtime_end_time: 1799085600,
    num_items_per_def: 3, reward_def_type: 2,
};
const claimed = (earned, def = DEF) => encodeClaimed({
    granted: earned || undefined, earned: earned || undefined, def,
});
const NO_SALE = encodeClaimed({});
const ME = '76561198000000001';
const OTHER = '76561198000000002';

// `answer`: the bytes Steam sends, or a { bytes, eresult, status } override, or
// null for a failed request. `account` as loadSaleReward takes it (undefined
// given = no config element). `clock.ms` is the time the module sees.
function load({ answer = claimed(0), store = {}, ...rest } = {}) {
    const account = 'account' in rest ? rest.account : ME;
    const requests = [];
    const loaded = loadSaleReward({
        fetchWithTimeout: async (url, opts) => {
            requests.push({ url, opts });
            if (rest.onFetch) rest.onFetch();
            if (answer === null) throw new TypeError('Failed to fetch');
            if (Buffer.isBuffer(answer)) return claimedResponse(answer);
            return claimedResponse(answer.bytes, answer);
        },
        account, store, nowMs: 'nowMs' in rest ? rest.nowMs : NOW * 1000,
    });
    const { SaleReward } = loaded;
    return Object.assign(loaded, { requests, cached: () => store[SaleReward.CACHE_KEY] });
}

test.describe('SaleReward.check — the verdict (unit)', () => {

    test('running and unearned (0/3) → pending', async () => {
        const { SaleReward } = load({ answer: claimed(0) });
        expect(await SaleReward.check()).toBe('pending');
    });

    test('running and partly earned (2/3) → pending', async () => {
        const { SaleReward } = load({ answer: claimed(2) });
        expect(await SaleReward.check()).toBe('pending');
    });

    test('running and earned (3/3) → allowed', async () => {
        const { SaleReward, cached } = load({ answer: claimed(3) });
        expect(await SaleReward.check()).toBe('allowed');
        expect(cached().status).toBe('done');
    });

    test('no definition in the answer (no sale reward running) → allowed', async () => {
        const { SaleReward, cached } = load({ answer: NO_SALE });
        expect(await SaleReward.check()).toBe('allowed');
        expect(cached().status).toBe('none');
    });

    test('a definition outside its window → allowed', async () => {
        const ended = Object.assign({}, DEF, { rtime_end_time: NOW - 1 });
        const { SaleReward, cached } = load({ answer: claimed(0, ended) });
        expect(await SaleReward.check()).toBe('allowed');
        expect(cached().status).toBe('none');
    });

    test('reward items after the definition are read past', async () => {
        // A grant: communityitemid (a 64-bit varint), time, a nested definition.
        const item = Buffer.from([0x08, 0x95, 0xa3, 0xb5, 0xe1, 0x96, 0x01, 0x10, 0xbd, 0xc5, 0x8e, 0xd8, 0x06,
            0x1a, 0x04, 0x08, 0x01, 0x10, 0x09]);
        const answer = encodeClaimed({ granted: 3, earned: 3, def: DEF, items: [item, item, item] });
        expect(await load({ answer }).SaleReward.check()).toBe('allowed');
    });

    test('the request goes to the store\'s own /um/ route, with the session and no token', async () => {
        const { SaleReward, requests } = load();
        await SaleReward.check();
        expect(requests).toHaveLength(1);
        const { url, opts } = requests[0];
        expect(url.startsWith(ENDPOINT + '?input_protobuf_encoded=')).toBe(true);
        // sale_def_type 2 (Discovery Queue), language 'english'.
        const sent = Buffer.from(decodeURIComponent(url.split('=')[1]), 'base64');
        expect([...sent]).toEqual([0x08, 2, 0x12, 7, ...Buffer.from('english')]);
        expect(url).not.toContain('token');
        expect(opts.credentials).toBe('include');
    });

    const UNREADABLE = [
        ['the request fails', { answer: null }],
        ['Steam answers an HTTP error', { answer: { bytes: claimed(0), status: 500 } }],
        // What a signed-out page gets (seen live).
        ['Steam answers eresult 8', { answer: { bytes: [], eresult: '8' } }],
        ['the answer has no result code', { answer: { bytes: claimed(0), eresult: null } }],
        ['the bytes do not parse', { answer: Buffer.from([0x1a, 0x40, 0x08]) }],
        ['the definition does not parse', { answer: Buffer.from([0x1a, 0x02, 0x08, 0x80]) }],
        ['the definition has no window',
            { answer: claimed(0, Object.assign({}, DEF, { rtime_start_time: undefined, rtime_end_time: undefined })) }],
        ['the definition has no item count', { answer: claimed(0, Object.assign({}, DEF, { num_items_per_def: undefined })) }],
        // A count sent with the wrong wire type is a shape we do not know.
        ['the earned count is not a number',
            { answer: Buffer.concat([Buffer.from([0x12, 0x01, 0x00]), claimed(0)]) }],
    ];
    for (const [name, opts] of UNREADABLE) {
        test(`while a sale runs, ${name} → allowed, recorded as unknown`, async () => {
            const { SaleReward, cached } = load(opts);
            expect(await SaleReward.check()).toBe('allowed');
            expect(cached().status).toBe('unknown');
        });
    }

    test('an unreadable answer right after this account\'s pending keeps the refusal', async () => {
        const store = {};
        await load({ answer: claimed(0), store }).SaleReward.check();
        const failed = load({ answer: null, store, nowMs: NOW * 1000 + 5 * 60000 });
        expect(await failed.SaleReward.check({ fresh: true })).toBe('pending');
        expect(failed.requests).toHaveLength(1);
        expect(store.ilap_sale_reward.status).toBe('pending');
    });

    test('a pending another tab wrote while the request was out keeps the refusal', async () => {
        const store = {};
        const failed = load({ answer: null, store,
            onFetch: () => { store.ilap_sale_reward = { status: 'pending', until: NOW * 1000 + 2000, account: ME }; } });
        expect(await failed.SaleReward.check()).toBe('pending');
        expect(store.ilap_sale_reward.status).toBe('pending');
    });

    test('a clock set back a little keeps the refusal too', async () => {
        const store = {};
        await load({ answer: claimed(0), store }).SaleReward.check();
        const failed = load({ answer: null, store, nowMs: NOW * 1000 - 2000 });
        expect(await failed.SaleReward.check()).toBe('pending');
    });

    test('the refusal is kept only for ten minutes and only for the same account', async () => {
        for (const [account, minutes] of [[ME, 11], [OTHER, 1], [null, 1]]) {
            const store = {};
            await load({ answer: claimed(0), store, account: ME }).SaleReward.check();
            const failed = load({ answer: null, store, account, nowMs: NOW * 1000 + minutes * 60000 });
            expect(await failed.SaleReward.check()).toBe('allowed');
            expect(store.ilap_sale_reward.status).toBe('unknown');
        }
    });
});

test.describe('SaleReward.check — what it costs (unit)', () => {

    // The answers that let a run go on are reused, each for as long as it
    // holds; a check inside sends nothing, one past it asks again.
    const HOLDS = [
        // 6 h: the sale ends later. The cap bounds an answer under the wrong account.
        ['earned', claimed(3), 6 * 3600000],
        // Short: a sale can begin inside it, and a run on an old "no sale" would
        // be advancing on its own into that sale.
        ['no sale', NO_SALE, 60000],
        // A minute too: an outage costs a request a minute, not one per game.
        ['unreadable', null, 60000],
    ];
    for (const [name, answer, holdsMs] of HOLDS) {
        test(`an ${name} answer is reused for ${holdsMs} ms, then asked again`, async () => {
            const { SaleReward, requests, clock } = load({ answer });
            expect(await SaleReward.check()).toBe('allowed');

            clock.ms += holdsMs - 1;
            expect(await SaleReward.check()).toBe('allowed');
            expect(requests).toHaveLength(1);

            clock.ms += 1;
            await SaleReward.check();
            expect(requests).toHaveLength(2);
        });
    }

    // A refusal is asked again every time: only ever at a human pace (a Start
    // clicked again, a Next pressed by hand), so a queue finished by hand counts
    // at once.
    test('an unearned answer is never reused', async () => {
        const { SaleReward, requests } = load({ answer: claimed(0) });
        expect(await SaleReward.check()).toBe('pending');
        expect(await SaleReward.check()).toBe('pending');
        expect(requests).toHaveLength(2);
    });

    test('a queue finished by hand counts at the next check', async () => {
        const store = {};
        expect(await load({ answer: claimed(0), store }).SaleReward.check()).toBe('pending');
        expect(await load({ answer: claimed(3), store }).SaleReward.check()).toBe('allowed');
    });

    test('a refusal replaces a "no sale" another tab cached: no tab keeps advancing on it', async () => {
        const store = {};
        await load({ answer: NO_SALE, store }).SaleReward.check();
        // A Start clicked as the sale begins asks fresh and is refused...
        expect(await load({ answer: claimed(0), store }).SaleReward.check({ fresh: true })).toBe('pending');
        // ...and a running loop in another tab, asking from the cache, is too.
        expect(await load({ answer: claimed(0), store }).SaleReward.check()).toBe('pending');
    });

    test('a sale due to start is not cached past its start', async () => {
        const upcoming = Object.assign({}, DEF, { rtime_start_time: NOW + 30, rtime_end_time: NOW + 86400 });
        const { SaleReward, cached } = load({ answer: claimed(0, upcoming) });
        expect(await SaleReward.check()).toBe('allowed');
        expect(cached()).toEqual({ status: 'none', until: (NOW + 30) * 1000, account: ME });
    });

    test('the answer is shared through storage: another tab asks nothing', async () => {
        const store = {};
        await load({ answer: claimed(3), store }).SaleReward.check();
        const second = load({ answer: claimed(3), store });
        expect(await second.SaleReward.check()).toBe('allowed');
        expect(second.requests).toHaveLength(0);
    });

    test('checks made while one is in flight share it: one request', async () => {
        const { SaleReward, requests } = load({ answer: claimed(0) });
        const verdicts = await Promise.all([SaleReward.check(), SaleReward.check(), SaleReward.check()]);
        expect(verdicts).toEqual(['pending', 'pending', 'pending']);
        expect(requests).toHaveLength(1);
    });

    test('a record from an ended sale, or one implausibly far out, is not trusted', async () => {
        for (const record of [{ status: 'done', until: NOW * 1000 - 10, account: ME },
            { status: 'done', until: NOW * 1000 + 400 * 86400000, account: ME },
            { status: 'bogus', until: NOW * 1000 + 1000, account: ME }]) {
            const { SaleReward } = load({ answer: claimed(0), store: { ilap_sale_reward: record } });
            expect(await SaleReward.check()).toBe('pending');
        }
    });
});

test.describe('SaleReward.check — whose answer it is (unit)', () => {

    test('an earned reward is not reused for another account in the same browser', async () => {
        const store = {};
        await load({ answer: claimed(3), store, account: ME }).SaleReward.check();
        expect(store.ilap_sale_reward.account).toBe(ME);

        const other = load({ answer: claimed(0), store, account: OTHER });
        expect(await other.SaleReward.check()).toBe('pending');
        expect(other.requests).toHaveLength(1);
        expect(store.ilap_sale_reward.account).toBe(OTHER);
    });

    test('a page whose account cannot be read reuses no earned answer', async () => {
        for (const account of [undefined, null, 'not-a-steamid']) {
            const store = {};
            await load({ answer: claimed(3), store, account }).SaleReward.check();
            const again = load({ answer: claimed(0), store, account });
            expect(await again.SaleReward.check()).toBe('pending');
            expect(again.requests).toHaveLength(1);
        }
    });

    test('"no sale running" holds for every account', async () => {
        const store = {};
        await load({ answer: NO_SALE, store, account: ME }).SaleReward.check();
        const other = load({ answer: claimed(0), store, account: OTHER });
        expect(await other.SaleReward.check()).toBe('allowed');
        expect(other.requests).toHaveLength(0);
    });
});

test.describe('SaleReward.check — a Start the user clicked (unit)', () => {

    for (const [name, answer] of [['no sale', NO_SALE], ['unreadable', null]]) {
        test(`a fresh check asks again over a cached "${name}": a run never starts on an answer from before a sale`, async () => {
            const store = {};
            await load({ answer, store }).SaleReward.check();
            // The sale has begun since.
            const after = load({ answer: claimed(0), store });
            expect(await after.SaleReward.check({ fresh: true })).toBe('pending');
            expect(after.requests).toHaveLength(1);
        });
    }

    test('a fresh check still reuses an earned answer', async () => {
        const store = {};
        await load({ answer: claimed(3), store }).SaleReward.check();
        const again = load({ answer: claimed(3), store });
        expect(await again.SaleReward.check({ fresh: true })).toBe('allowed');
        expect(again.requests).toHaveLength(0);
    });
});
