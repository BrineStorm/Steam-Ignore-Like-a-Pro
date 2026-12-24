const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// Install/update surface migration (src/migrate.js) as a Node unit — no browser.
// The script is the only background context and the --test build swaps it out,
// so E2E never exercises it; this unit drives the captured onInstalled listener
// directly and guards the default-picking contract:
//   - fresh install persists 'widget' (explicitly, so later updates see the key)
//     plus the ilap_intro_glow new-install chevron beacon;
//   - update with the key ABSENT = pre-surface-switch profile → 'popup' plus the
//     one-shot ilap_update_glow popup highlight;
//   - update with the key PRESENT = user's choice → untouched (so LATER updates
//     never re-arm the glow);
//   - any other reason (chrome_update, …) → no write;
//   - onStartup re-asserts 'widget' when the key is absent (a lost onInstalled
//     write), no glow flags, and YIELDS to an install/update event fired in the
//     same lifetime (the update-while-browser-closed race).
// The update branch also writes the news table, kept out of `sets` so the
// surface tests read the surface writes only. The same file also reaps the worker's sessionid cache where no worker exists
// (second describe): `opts.alarms` is what stands in for the platform, since
// chrome.alarms is the API the Chromium drain runs on and Firefox has no right
// to it.

const NEWS = 'ilap_news_seen';
const HOLIDAY = 'ilap_holiday_seen';

function loadMigrate(initial, opts) {
    const src = (f) => fs.readFileSync(path.join(__dirname, '..', '..', 'src', f), 'utf8');
    let data = { ...(initial || {}) };
    const sets = [];
    const removes = [];
    let onInstalled = null;
    let onStartup = null;
    const runtime = {
        onInstalled: { addListener: (fn) => { onInstalled = fn; } },
        onStartup: { addListener: (fn) => { onStartup = fn; } },
    };
    const local = {
        get: (key, cb) => setTimeout(() => {
            if (opts && opts.failGet) {
                // A transient storage error: callback fires with an empty
                // result while chrome.runtime.lastError is set (real chrome
                // clears it after the callback returns).
                runtime.lastError = { message: 'storage unavailable' };
                cb({});
                delete runtime.lastError;
                return;
            }
            const keys = Array.isArray(key) ? key : [key];
            cb(Object.fromEntries(keys.filter(k => k in data).map(k => [k, data[k]])));
        }, 0),
        set: (obj, cb) => setTimeout(() => {
            Object.assign(data, obj);
            sets.push({ ...obj });
            if (cb) cb();
        }, 0),
        remove: (keys, cb) => setTimeout(() => {
            const list = Array.isArray(keys) ? keys : [keys];
            for (const k of list) delete data[k];
            removes.push([...list]);
            if (cb) cb();
        }, 0),
    };
    const chrome = { runtime, storage: { local } };
    // The Chromium background drain's own API, and the one thing that tells the
    // two platforms apart from inside this script. Absent = Firefox.
    if (opts && opts.alarms) chrome.alarms = { create() {}, clear() {} };
    const sandbox = {
        chrome,
        // The onStartup re-assert delays 3 s in product; collapse every sandbox
        // timer to a 0 ms macrotask so the unit is instant AND deterministic
        // (the race-guard contract rides the installEventSeen flag, not wall time).
        setTimeout: (fn) => setTimeout(fn, 0),
    };
    sandbox.window = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(src('news.js'), sandbox);
    vm.runInContext(src('migrate.js'), sandbox);
    // Deterministic flush: the deepest callback chain (startup delay → get → set)
    // is three timer hops; eight sequential macrotask turns always cover it,
    // where a fixed wall-clock sleep was flaky under load.
    const flush = async () => {
        for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
    };
    return {
        fire: (details) => onInstalled(details),
        fireStartup: () => onStartup(),
        flush, removes, data: () => data,
        // The table as the sandbox sees it, plain.
        allSeen: () => JSON.parse(JSON.stringify(sandbox.ILAP.News.allSeen())),
        get sets() { return sets.filter(s => !(NEWS in s) && !(HOLIDAY in s)); },
        get newsSets() { return sets.filter(s => NEWS in s); },
        get holidaySets() { return sets.filter(s => HOLIDAY in s); },
    };
}

test.describe('surface install-default migration (unit)', () => {

    test('fresh install persists widget explicitly, with the intro glow armed', async () => {
        const m = loadMigrate({});
        m.fire({ reason: 'install' });
        await m.flush();
        expect(m.sets).toEqual([{ ilap_surface_mode: 'widget', ilap_intro_glow: true }]);
    });

    test('update from a pre-surface-key build (key absent) lands on popup, glow armed once', async () => {
        const m = loadMigrate({ ilap_ignored_count: 42 }); // old profile, no surface key
        m.fire({ reason: 'update' });
        await m.flush();
        expect(m.sets).toEqual([{ ilap_surface_mode: 'popup', ilap_update_glow: true }]);

        // The NEXT update finds the key present → nothing re-arms the glow.
        m.fire({ reason: 'update' });
        await m.flush();
        expect(m.sets).toHaveLength(1);
    });

    test('update with the key already present leaves it untouched', async () => {
        for (const mode of ['widget', 'popup']) {
            const m = loadMigrate({ ilap_surface_mode: mode });
            m.fire({ reason: 'update' });
            await m.flush();
            expect(m.sets).toEqual([]);
            expect(m.data().ilap_surface_mode).toBe(mode);
        }
    });

    test('a transient storage error on update writes nothing (widget profile not mis-migrated)', async () => {
        // The profile HAS the key, but the get errors and reports {} — without
        // the lastError guard that read as "key absent" and migrated a widget
        // user to 'popup'.
        const m = loadMigrate({ ilap_surface_mode: 'widget' }, { failGet: true });
        m.fire({ reason: 'update' });
        await m.flush();
        expect(m.sets).toEqual([]);
        expect(m.data().ilap_surface_mode).toBe('widget');
    });

    test('other reasons (chrome_update) write nothing', async () => {
        const m = loadMigrate({});
        m.fire({ reason: 'chrome_update' });
        await m.flush();
        expect(m.sets).toEqual([]);
    });

    test('onStartup re-asserts widget when the key is absent — no glow flags', async () => {
        // Models a LOST onInstalled write: the profile runs with the key absent.
        // Without the re-assert, a later update would mis-migrate it to popup.
        const m = loadMigrate({ ilap_ignored_count: 7 });
        m.fireStartup();
        await m.flush();
        expect(m.sets).toEqual([{ ilap_surface_mode: 'widget' }]);
    });

    test('onStartup leaves a present key untouched (and survives a failing get)', async () => {
        for (const mode of ['widget', 'popup']) {
            const m = loadMigrate({ ilap_surface_mode: mode });
            m.fireStartup();
            await m.flush();
            expect(m.sets).toEqual([]);
            expect(m.data().ilap_surface_mode).toBe(mode);
        }
        const failing = loadMigrate({ ilap_surface_mode: 'popup' }, { failGet: true });
        failing.fireStartup();
        await failing.flush();
        expect(failing.sets).toEqual([]);
    });

    test('onStartup yields to an install/update event in the same lifetime (race guard)', async () => {
        // Update-while-browser-closed: both events fire at the same launch. The
        // re-assert must NOT beat the update branch to the key, or the legacy
        // popup migration would see 'widget' present and skip itself.
        const m = loadMigrate({ ilap_ignored_count: 42 }); // pre-surface-key profile
        m.fireStartup();
        m.fire({ reason: 'update' });
        await m.flush();
        expect(m.sets).toEqual([{ ilap_surface_mode: 'popup', ilap_update_glow: true }]);
        expect(m.data().ilap_surface_mode).toBe('popup');
    });
});

test.describe('service-worker sessionid reap (unit)', () => {

    test('no alarms API: the cached token and its halt flag go, with no event fired', async () => {
        // Firefox. Nothing is fired here on purpose: the reap runs at load, and
        // an upgraded profile whose onInstalled this lifetime never sees is
        // exactly the case where the copy would otherwise outlive everything
        // able to read or clear it.
        const m = loadMigrate({
            ilap_sw_sid: 'abc123', ilap_sw_halt: false, ilap_surface_mode: 'widget',
        });
        await m.flush();
        expect(m.removes).toEqual([['ilap_sw_sid', 'ilap_sw_halt']]);
        expect('ilap_sw_sid' in m.data()).toBe(false);
        expect('ilap_sw_halt' in m.data()).toBe(false);
        // Nothing else is collateral: the surface key is not this migration's.
        expect(m.data().ilap_surface_mode).toBe('widget');
        expect(m.sets).toEqual([]);
    });

    test('with the alarms API the worker keeps its own cache', async () => {
        // Chromium, where the token is live state the drain reads on every POST.
        const m = loadMigrate({ ilap_sw_sid: 'abc123', ilap_sw_halt: true }, { alarms: true });
        await m.flush();
        expect(m.removes).toEqual([]);
        expect(m.data().ilap_sw_sid).toBe('abc123');
        expect(m.data().ilap_sw_halt).toBe(true);
    });
});

test.describe('settings fold state (unit)', () => {

    test('an update drops the fold state of the settings sections, an install leaves it', async () => {
        const fold = { ilap_dq_open: true, ilap_mi_open: false };
        const updated = loadMigrate({ ...fold, ilap_surface_mode: 'widget' }, { alarms: true });
        updated.fire({ reason: 'update' });
        const installed = loadMigrate({ ...fold }, { alarms: true });
        installed.fire({ reason: 'install' });
        await Promise.all([updated.flush(), installed.flush()]);
        expect(updated.removes).toEqual([['ilap_dq_open', 'ilap_mi_open']]);
        expect('ilap_dq_open' in updated.data()).toBe(false);
        expect('ilap_mi_open' in updated.data()).toBe(false);
        expect(installed.removes).toEqual([]);
        expect(installed.data()).toMatchObject(fold);
    });
});

test.describe('removed-disclosure box (unit)', () => {

    test('an update clears the stored box under High, where it is not shown, and keeps it at High and Max', async () => {
        const run = async (level, reason = 'update', opts = {}) => {
            const m = loadMigrate({ ilap_surface_mode: 'widget', ilap_ai_keep_ingame: true, ilap_ai_keep_removed: true,
                ...(level === undefined ? {} : { ilap_ai_level: level }) }, { alarms: true, ...opts });
            m.fire({ reason });
            await m.flush();
            expect(m.data().ilap_ai_keep_ingame).toBe(true);
            return m.data().ilap_ai_keep_removed;
        };
        // No stored level is Low.
        for (const level of [undefined, 0, 1, 2]) expect(await run(level), `level ${level}`).toBeUndefined();
        for (const level of [3, 4]) expect(await run(level), `level ${level}`).toBe(true);
        expect(await run(0, 'chrome_update')).toBe(true);
        expect(await run(0, 'update', { failGet: true })).toBe(true);
    });
});

test.describe('news dots seen marks (unit)', () => {

    test('an install writes every menu seen, so a new user sees no dots', async () => {
        const m = loadMigrate({});
        m.fire({ reason: 'install' });
        await m.flush();
        expect(Object.keys(m.allSeen())).toEqual(['gear', 'ai']);
        expect(m.newsSets).toEqual([{ [NEWS]: m.allSeen() }]);
    });

    test('an update arms the dots where the key is absent and keeps a stored value', async () => {
        const old = loadMigrate({ ilap_surface_mode: 'widget' });
        old.fire({ reason: 'update' });
        const kept = loadMigrate({ [NEWS]: { gear: '1.4.0' } });
        kept.fire({ reason: 'update' });
        const failing = loadMigrate({}, { failGet: true });
        failing.fire({ reason: 'update' });
        await Promise.all([old.flush(), kept.flush(), failing.flush()]);
        expect(old.newsSets).toEqual([{ [NEWS]: {} }]);
        expect(kept.newsSets).toEqual([]);
        expect(failing.newsSets).toEqual([]);
    });
});

test.describe('holiday greeting mark (unit)', () => {

    test('an install writes its time, an update writes nothing', async () => {
        const before = Date.now();
        const fresh = loadMigrate({});
        fresh.fire({ reason: 'install' });
        const old = loadMigrate({ ilap_surface_mode: 'widget' });
        old.fire({ reason: 'update' });
        await Promise.all([fresh.flush(), old.flush()]);
        expect(fresh.holidaySets).toHaveLength(1);
        expect(fresh.holidaySets[0][HOLIDAY]).toBeGreaterThanOrEqual(before);
        expect(old.holidaySets).toEqual([]);
    });
});
