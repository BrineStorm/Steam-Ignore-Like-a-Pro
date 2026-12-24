const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// A game's DLCs that follow its ignore (src/dlc.js): the list a job is staged
// with, and the job a single game's DLCs go into. The real settings schema and
// a stub Store with the real item format. Node unit.

const ROOT = path.join(__dirname, '..', '..');
const TABLE = { 10: [20, 21], 11: [22], 12: Array.from({ length: 51 }, (_, i) => 100 + i) };

// The DLCs the log has following each game, as IgnoreLog.followersOf gives them.
const LOGGED = { 10: ['20'], 11: ['22'] };

function load({ stored = {}, table = TABLE, followers = 'added', logged = LOGGED } = {}) {
    const calls = { followers: [], staged: [] };
    const sandbox = {
        console: { warn: () => { calls.warned = true; } },
        Promise, Object, Array, String, Set, Date,
        chrome: {
            runtime: { getURL: (f) => 'ext://' + f },
            storage: { local: { get: (q, cb) => cb(Object.assign({}, q, stored)) } },
        },
        fetch: async () => (table ? { json: async () => table } : Promise.reject(new Error('offline'))),
        window: { ILAP: {
            IgnoreLog: {
                getLog: async () => [],
                followersOf: (log, games) => new Map(games.filter(g => logged[g]).map(g => [g, logged[g]])),
            },
            Curator: { Store: {
            followerItem: (dlc, game) => dlc + '>' + game,
            enqueueFollowers: async (o) => { calls.followers.push(o); return { kind: followers }; },
            stageDlc: async (o) => { calls.staged.push(o); return { kind: 'added' }; },
        } } } },
    };
    vm.createContext(sandbox);
    for (const f of ['src/settings-schema.js', 'src/dlc.js']) {
        vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), sandbox);
    }
    return { Dlc: sandbox.window.ILAP.Dlc, calls };
}

test.describe('DLCs that follow their game (unit)', () => {
    test('a list gets each game\'s DLCs after it, once, and none the list names itself', async () => {
        const { Dlc } = load();
        const list = JSON.parse(JSON.stringify(await Dlc.inline([10, 21, 11, 13])));
        expect(list).toEqual(['10', '20>10', '21', '11', '22>11', '13']);
    });

    test('with the switch off, a list stays as it is and a game takes no DLCs', async () => {
        const { Dlc, calls } = load({ stored: { ilap_dlc_follow: false } });
        expect(JSON.parse(JSON.stringify(await Dlc.inline([10])))).toEqual(['10']);
        await Dlc.follow('10', 'A', 5);
        expect(calls.followers).toEqual([]);
        expect(calls.staged).toEqual([]);
    });

    test('a few DLCs go into the gesture job, many get a job of their own', async () => {
        const { Dlc, calls } = load();
        await Dlc.follow('10', 'A', 5);
        await Dlc.unfollow('11', 'B');
        await Dlc.follow('12', 'C', 6);
        await Dlc.follow('13', 'D', 7);
        expect(calls.followers.map(o => [o.undo, o.game, o.dlcs.join()])).toEqual([
            [false, '10', '20,21'], [true, '11', '22'],
        ]);
        expect(calls.staged.map(o => [o.undo, o.game, o.name, o.dlcs.length, o.since])).toEqual([
            [false, '12', 'C', 51, 6],
        ]);
    });

    test('a rollback takes off only the DLCs the log has following the game, with the switch off too', async () => {
        const { Dlc, calls } = load({ stored: { ilap_dlc_follow: false } });
        const list = JSON.parse(JSON.stringify(await Dlc.inlineLogged([10, 20, 11, 13])));
        expect(list).toEqual(['10', '20', '11', '22>11', '13']);
        await Dlc.unfollow('10', 'A');
        await Dlc.unfollow('13', 'D');
        expect(calls.followers.map(o => [o.undo, o.game, o.dlcs.join()])).toEqual([[true, '10', '20']]);
    });

    test('a full gesture job sends the DLCs to a job of their own', async () => {
        const { Dlc, calls } = load({ followers: 'full' });
        await Dlc.follow('10', 'A', 5);
        expect(calls.staged.map(o => o.game)).toEqual(['10']);
    });

    test('a failed read never fails the game\'s own ignore', async () => {
        const { Dlc, calls } = load({ table: null });
        await expect(Promise.resolve(Dlc.follow('10', 'A', 5))).resolves.toBeUndefined();
        expect(calls.warned).toBe(true);
    });
});
