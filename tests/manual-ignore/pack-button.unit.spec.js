const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// What a pick of the DLC or bundle page button stages (appsOf in
// src/manual-ignore/pack-button.js) and Steam's DLC list behind it
// (SteamNet.fetchAppDlcs). No browser and no Steam. The live button runs in
// tests/manual-ignore/pack-button.spec.js.

const ROOT = path.join(__dirname, '..', '..');

function load(fetchImpl) {
    const sandbox = {
        window: { ILAP: {} }, console, fetch: fetchImpl || (() => Promise.reject(new Error('no fetch'))),
        AbortController, setTimeout, clearTimeout, Date, Math, JSON, Promise, Set, Array, String, Object,
    };
    vm.createContext(sandbox);
    const run = (file) => vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), sandbox);
    run('src/steam-net.js');
    run('src/curator/picks.js');
    run('src/manual-ignore/pack-button.js');
    return sandbox.window.ILAP;
}

const DLC_PAGE = { kind: 'dlcs', id: '10', menu: 'dlcs', dlc: '11', game: '10', name: 'Game' };
const ids = (apps) => apps.map(a => a.appid);

test.describe('Page button — the apps a pick stages (unit)', () => {
    test('a game\'s DLCs are the shipped table\'s and Steam\'s together, the page\'s DLC first', async () => {
        const { appsOf } = load().ManualIgnore.PackButton;
        const apps = await appsOf(DLC_PAGE, 'dlc', {
            dlcTable: async () => ({ 10: [12, 13] }),
            fetchDlcs: async () => ['13', '14'],
        });
        expect(ids(apps)).toEqual(['11', '12', '13', '14']);
    });

    test('"All DLC + game" puts the game first, with its name', async () => {
        const { appsOf } = load().ManualIgnore.PackButton;
        const apps = await appsOf(DLC_PAGE, 'dlc_game', {
            dlcTable: async () => ({}),
            fetchDlcs: async () => ['14'],
        });
        expect(apps[0]).toEqual({ appid: '10', name: 'Game' });
        expect(ids(apps)).toEqual(['10', '11', '14']);
    });

    test('with neither source the page\'s DLC alone is no "all DLC"', async () => {
        const { appsOf } = load().ManualIgnore.PackButton;
        expect(await appsOf(DLC_PAGE, 'dlc', {
            dlcTable: () => Promise.reject(new Error('no table')),
            fetchDlcs: () => Promise.reject(new Error('down')),
        })).toBeNull();
        // The table alone is enough when Steam does not answer.
        const apps = await appsOf(DLC_PAGE, 'dlc', {
            dlcTable: async () => ({ 10: [12] }),
            fetchDlcs: async () => null,
        });
        expect(ids(apps)).toEqual(['11', '12']);
    });

    test('a bundle stages its apps, an empty or unread one nothing', async () => {
        const { appsOf } = load().ManualIgnore.PackButton;
        const page = { kind: 'bundle', id: '5', menu: 'bundle', name: 'B' };
        const apps = [{ appid: '1', name: 'a' }];
        expect(await appsOf(page, 'bundle', { fetchBundle: async () => ({ name: 'B', apps }) })).toEqual(apps);
        expect(await appsOf(page, 'bundle', { fetchBundle: async () => ({ name: 'B', apps: [] }) })).toBeNull();
        expect(await appsOf(page, 'bundle', { fetchBundle: async () => null })).toBeNull();
    });
});

test.describe('SteamNet.fetchAppDlcs (unit)', () => {
    const answer = (body, ok = true) => async () => ({ ok, json: async () => body });

    test('returns the game\'s DLC ids as strings, digits only', async () => {
        const net = load(answer({ 10: { success: true, data: { dlc: [12, 13, '<x>'] } } })).SteamNet;
        expect(await net.fetchAppDlcs('10')).toEqual(['12', '13']);
    });

    test('a game with no DLC gives an empty list, a failed read null', async () => {
        expect(await load(answer({ 10: { success: true, data: {} } })).SteamNet.fetchAppDlcs('10')).toEqual([]);
        expect(await load(answer({ 10: { success: false } })).SteamNet.fetchAppDlcs('10')).toBeNull();
        expect(await load(answer({}, false)).SteamNet.fetchAppDlcs('10')).toBeNull();
        expect(await load().SteamNet.fetchAppDlcs('10')).toBeNull();
    });

    test('a 429 is told to the caller, with Steam\'s wait', async () => {
        const told = [];
        const net = load(async () => ({ ok: false, status: 429, headers: { get: () => '7' } })).SteamNet;
        expect(await net.fetchAppDlcs('10', { onRateLimited: async (ms) => { told.push(ms); } })).toBeNull();
        expect(await net.fetchAppName('10', { onRateLimited: async (ms) => { told.push(ms); } })).toBeNull();
        expect(await net.checkAppUnavailable('10', { onRateLimited: async (ms) => { told.push(ms); } })).toBeNull();
        expect(told).toEqual([7000, 7000, 7000]);
    });
});
