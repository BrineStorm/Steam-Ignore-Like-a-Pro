// SPDX-License-Identifier: GPL-3.0-or-later
// Builds data/presets.json, the built-in ignore lists, from the store-page scan
// (results.jsonl: one JSON row per game, written by the scraper that reads each
// game's English store page).
//
//   node scripts/build-presets.js <results.jsonl> [--today YYYY-MM-DD] [--verdicts <file>] [--changes <file>] [--list <key>=<file>]... [--dlc-parents <file>] [--allow-loss]
//
// --verdicts: the reviewed answers for aikeep,
// one JSON row per game { appid, hash, t, l }, the last row per appid wins. A
// verdict stands while the game's disclosure text still has its hash, and
// takes the place of the word rules for that game.
//
// --changes: the scan's change log (changes.jsonl, one row per changed field).
// An AI game whose developer took the disclosure off stays in the AI lists, filed
// by its release date and sorted for aikeep by the last text it had, and goes in
// `airemoved`. The log rather than the scan's older rows, since compacting the
// scan drops those. A page the scan saw go away drops the game.
//
// --list: a list kept by reviewers, one JSON row per game { appid, in }, the last row per appid wins. The games
// whose last row is `in: true` and whose page the scan has as 'ok' make list
// <key>, or join it when the scan fills it too (anticheat). Repeatable.
//
// Output:
//   ai     { "upcoming_2026": [appid...], "upcoming_2027": [...], "upcoming_2028+": [...],
//            tba: [...], "2026": [...], "2025": [...], "2024": [...], "earlier_2023": [...] }
//          games whose page shows Steam's AI Generated Content Disclosure, by
//          release date (see bucketOf; the years move with --today)
//   aikeep { translation: [appid...], ingame: [appid...] }  AI games the AI tab's
//          checkboxes can keep out of the AI lists, by their disclosure's
//          words (src/ai-disclosure.js): AI only for translation, and live
//          AI inside the game
//   airemoved [appid...]  the --changes games in the AI lists, whose flag's tooltip on
//                         their page says the developer removed the disclosure
//   aidemos  { "<demo appid>": <game appid> }  the demos of the AI games (the
//            scan's `demos`). A demo follows its game in ai, aikeep and
//            airemoved, so ignoring it as an AI game reaches the game too.
//            A demo whose own page shows the disclosure counts as a game of its own.
//   denuvo   [appid...]  games whose page names Denuvo's DRM among its DRM notices
//   anticheat [appid...]  games whose page says they use kernel-level anti-cheat,
//                         Denuvo's among them
//   iap       [appid...]  games in Steam's In-App Purchases category
//   vr        [appid...]  games in Steam's VR Only category
//   <key>     [appid...]  each --list: bad (Known bad games), eula (invasive
//                         EULA), eularetro (EULA that can change at any time),
//                         overpriced (Overpriced games, a base price of 100 EUR or more)
//   lesser    [appid...]  the bad games under 200 reviews, with negative reviews
//                         or named a simulator, that no verdict marks `known: true`,
//                         and the ones a verdict marks `known: false`, out of bad
//                         (Lesser-known bad games). Also the Early Access games whose
//                         page says the developers made no update for STALE_MONTHS
//                         or more (the scan's `stale`), unless they are in bad
//   folders  { "<folder>": { lists: [key...], n: <games> } }  the lists tab's
//            folders (FOLDERS) with two lists or more that have games, and how
//            many games those have together, a game in two of them counted once
//   rev      { "<preset key>": "<hash>" }  one per list, see revOf
//
// Appids keep the scan's order (newest release first) and are numbers, to keep
// the file small. The popup reads `rev` to tell whether a list changed since
// the user ran it, so a list whose games did not change keeps its rev.
//
// Also writes data/dlc.json, { "<game appid>": [dlc appid...] }: the DLCs of each
// game the scan has as 'ok' (the scan's `dlc`), which follow their game when
// the user ignores it. A separate file, read only when a game is ignored. The
// scan reads DLCs since it was taught to, so a game last read before then has
// none in the file whatever it has, and the build says how many there are.
// --dlc-parents: { "<dlc appid>": <game appid> } from Steam's GetItems
// (related_items.parent_appid). Its DLCs join their game's, since the page and
// appdetails leave out part of them. A game outside the scan's 'ok' games gets none.
//
// The scan re-reads known pages and appends a row for each, so the LAST row of
// an appid is the page as it is now (a page that went away ends on a row that
// is not 'ok', which drops the game). The game keeps the place of its first row.
const fs = require('fs');
const path = require('path');
const { translationOnly, liveAI } = require('../src/ai-disclosure.js');

var OUT = path.join(__dirname, '..', 'data', 'presets.json');
var DLC_OUT = path.join(__dirname, '..', 'data', 'dlc.json');
// The review count that makes a bad game a known one (user's call).
var KNOWN_REVIEWS = 200;
var NEGATIVE = ['Mostly Negative', 'Negative', 'Very Negative', 'Overwhelmingly Negative'];
// The months with no update that make an Early Access game abandoned, Steam's
// "over 2 years ago" (user's call, task 36).
var STALE_MONTHS = 24;

var MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
// "Feb 24, 2022" (the English page) and "24 Feb, 2022".
var MDY = /^([A-Za-z]{3})[a-z]*\.? (\d{1,2}), (\d{4})$/;
var DMY = /^(\d{1,2}) ([A-Za-z]{3})[a-z]*\.?, (\d{4})$/;
var YEAR = /\b(\d{4})\b/;

// The list a game's release date puts it in. A released game goes under its
// year, the last three years each in a list of their own and the older ones in
// 'earlier_<year>'. A game still ahead of `today` goes under
// 'upcoming_<year>', this year and the next each in a list of their own and the
// later ones in 'upcoming_<year>+'. A page with no year ("Coming soon", "To be
// announced") goes under 'tba'. A bare past year counts as released that year,
// a bare year from this one on ("2026", "Q1 2027") as upcoming.
function bucketOf(date, today) {
    var now = today.getUTCFullYear();
    var released = function (y) { return y >= now - 2 ? String(y) : 'earlier_' + (now - 3); };
    var upcoming = function (y) { return y >= now + 2 ? 'upcoming_' + (now + 2) + '+' : 'upcoming_' + y; };
    var s = String(date || '').trim();
    var m = MDY.exec(s);
    var day = m ? [m[3], m[1], m[2]] : null;
    if (!day) {
        m = DMY.exec(s);
        if (m) day = [m[3], m[2], m[1]];
    }
    if (day) {
        var month = MONTHS[day[1].toLowerCase()];
        if (month !== undefined) {
            var at = Date.UTC(+day[0], month, +day[2]);
            return at > today.getTime() ? upcoming(+day[0]) : released(+day[0]);
        }
    }
    var y = YEAR.exec(s);
    if (y) return +y[1] < now ? released(+y[1]) : upcoming(+y[1]);
    return 'tba';
}

// FNV-1a over the sorted list, as 8 hex digits. Sorted, so a rescan that
// lists the same games in another order keeps the rev.
function revOf(appids) {
    var h = 0x811c9dc5;
    var s = appids.slice().sort(function (a, b) { return a - b; }).join(',');
    for (var i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
    }
    return ('0000000' + h.toString(16)).slice(-8);
}

// FNV-1a over a disclosure text, as 8 hex digits: a verdict holds while the
// text it was given for is still the page's.
function textHash(text) {
    var h = 0x811c9dc5;
    var s = String(text || '');
    for (var i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
    }
    return ('0000000' + h.toString(16)).slice(-8);
}

// The last row per appid, in the order the appids first came.
function lastRows(rows) {
    var last = new Map();
    rows.forEach(function (row) {
        if (!row) return;
        // A row with no usable appid would ship as null and be POSTed as "null".
        var appid = Number(row.appid);
        if (!Number.isInteger(appid) || appid <= 0) return;
        last.set(appid, row);
    });
    return last;
}

// The games whose last AI change in the log took their disclosure off, as a Map
// appid → the text they last had.
function removedAi(changes) {
    var off = new Set();
    var text = new Map();
    changes.forEach(function (c) {
        if (!c) return;
        var appid = Number(c.appid);
        if (c.field === 'text' && c.was) text.set(appid, c.was);
        if (c.field !== 'ai') return;
        if (c.was === true && c.now === false) off.add(appid);
        else off.delete(appid);
    });
    var removed = new Map();
    off.forEach(function (appid) { removed.set(appid, text.get(appid) || ''); });
    return removed;
}

function strings(v) { return Array.isArray(v) ? v : []; }

// The lists that ship whole, each with the test a scanned row passes to join it.
var FLAT = {
    // Denuvo's DRM only. Its anti-cheat goes by the anti-cheat test below, so a
    // DRM notice that names nothing but "Denuvo Anti-Cheat" is left out.
    denuvo: function (row) { return strings(row.drm).some(function (d) { return /denuvo(?!\s*anti-?cheat)/i.test(d); }); },
    // The scan also keeps anti-cheat that runs outside the kernel.
    anticheat: function (row) { return strings(row.anticheat).some(function (a) { return /kernel level/i.test(a); }); },
    iap: function (row) { return strings(row.cats).indexOf('In-App Purchases') >= 0; },
    vr: function (row) { return strings(row.cats).indexOf('VR Only') >= 0; },
};

// The lists tab's folders (ui/popup_presets.js names them), each with its lists.
var FOLDERS = { bad: ['bad', 'lesser', 'overpriced'], drm: ['denuvo', 'anticheat'], eula: ['eularetro', 'eula'] };

// out.folders from the lists in `out`: the lists of each folder that have
// games, and their games counted once. A folder left with one list has none.
function foldersOf(out) {
    var folders = {};
    Object.keys(FOLDERS).forEach(function (f) {
        var lists = FOLDERS[f].filter(function (k) { return Array.isArray(out[k]) && out[k].length > 0; });
        if (lists.length < 2) return;
        var games = new Set();
        lists.forEach(function (k) { out[k].forEach(function (a) { games.add(a); }); });
        folders[f] = { lists: lists, n: games.size };
    });
    return folders;
}

// `verdicts`: an optional Map appid → { hash, t, l } (see --verdicts).
// `lists`: an optional { key: Map appid → { in } } (see --list).
// `removed`: an optional Map appid → text (removedAi, see --changes).
function buildPresets(rows, today, verdicts, lists, removed) {
    var last = lastRows(rows);
    var ai = {};
    var aikeep = { translation: [], ingame: [] };
    var airemoved = [];
    var flat = {};
    Object.keys(FLAT).forEach(function (k) { flat[k] = []; });
    var aidemos = {};
    var placed = new Set();
    last.forEach(function (row, appid) {
        if (row.status !== 'ok') return;
        var off = row.ai !== true && !!removed && removed.has(appid);
        if ((row.ai === true || off) && !placed.has(appid)) {
            var text = off ? removed.get(appid) : row.text;
            var bucket = bucketOf(row.date, today);
            var v = verdicts && verdicts.get(appid);
            if (v && v.hash !== textHash(text)) v = null;   // given for an older text
            var t = v ? v.t : translationOnly(text, row.name);
            var l = v ? v.l : liveAI(text);
            // The game's demos count as the game: they follow it in its list
            // and its kinds, and `aidemos` names the game a demo belongs to.
            var own = [appid].concat(strings(row.demos).map(Number).filter(function (d) {
                return Number.isInteger(d) && d > 0 && !placed.has(d) && !(last.has(d) && last.get(d).ai === true);
            }));
            own.forEach(function (a) {
                placed.add(a);
                (ai[bucket] = ai[bucket] || []).push(a);
                if (t) aikeep.translation.push(a);
                if (l) aikeep.ingame.push(a);
                if (off) airemoved.push(a);
                if (a !== appid) aidemos[a] = appid;
            });
        }
        Object.keys(FLAT).forEach(function (k) {
            if (FLAT[k](row)) flat[k].push(appid);
        });
    });
    Object.keys(lists || {}).forEach(function (k) {
        var list = flat[k] = flat[k] || [];
        last.forEach(function (row, appid) {
            var v = lists[k].get(appid);
            if (v && v.in === true && row.status === 'ok' && list.indexOf(appid) < 0) list.push(appid);
        });
    });
    // Known bad games keeps the games picked by hand (`known: true`) and the ones
    // with KNOWN_REVIEWS reviews or more, unless their reviews are negative or
    // they are simulators. The rest make Lesser-known bad games (user's call),
    // and so does a game a verdict marks `known: false` by hand. Abandoned Early
    // Access games join them in the scan's order.
    var lesser = new Set();
    if (flat.bad) {
        flat.bad = flat.bad.filter(function (appid) {
            var row = last.get(appid);
            var pick = lists.bad.get(appid).known;
            var known = pick === true || (pick !== false && (row.nrev || 0) >= KNOWN_REVIEWS
                && NEGATIVE.indexOf(row.reviews) < 0 && !/simulator/i.test(row.name || ''));
            if (!known) lesser.add(appid);
            return known;
        });
    }
    var inBad = new Set(flat.bad || []);
    last.forEach(function (row, appid) {
        if (row.status === 'ok' && row.stale >= STALE_MONTHS && !inBad.has(appid)) lesser.add(appid);
    });
    if (flat.bad || lesser.size) flat.lesser = Array.from(last.keys()).filter(function (a) { return lesser.has(a); });

    // No key order here: JSON keys that look like integers come back sorted
    // ascending whatever the order written, so the popup orders the menu itself.
    var rev = {};
    Object.keys(ai).forEach(function (k) { rev['ai_' + k] = revOf(ai[k]); });
    var out = { ai: ai, aikeep: aikeep, airemoved: airemoved, aidemos: aidemos };
    Object.keys(flat).forEach(function (k) {
        out[k] = flat[k];
        rev[k] = revOf(flat[k]);
    });
    out.folders = foldersOf(out);
    out.rev = rev;
    return out;
}

// data/dlc.json from the scan, and how many 'ok' games were last read before the
// scan learned DLCs (`stale`). The first row with `dlc` or `demos` marks the
// day it did (`since`, unix seconds, null with no such row): both came in the same
// change of the scan. `parents`: an optional { "<dlc>": <game> } (see --dlc-parents).
function buildDlc(rows, parents) {
    var last = lastRows(rows);
    var since = null;
    rows.forEach(function (row) {
        if (row && (row.dlc || row.demos) && Number.isFinite(row.ts) && (since === null || row.ts < since)) since = row.ts;
    });
    var dlc = {};
    var stale = 0;
    last.forEach(function (row, appid) {
        if (row.status !== 'ok') return;
        if (since === null || !(row.ts >= since)) stale++;
        var own = strings(row.dlc).map(Number).filter(function (d, i, all) {
            return Number.isInteger(d) && d > 0 && d !== appid && all.indexOf(d) === i;
        });
        if (own.length) dlc[appid] = own;
    });
    Object.keys(parents || {}).forEach(function (k) {
        var d = Number(k);
        var game = Number(parents[k]);
        var row = last.get(game);
        if (!Number.isInteger(d) || d <= 0 || d === game || !row || row.status !== 'ok') return;
        var own = dlc[game] = dlc[game] || [];
        if (own.indexOf(d) < 0) own.push(d);
    });
    return { dlc: dlc, since: since, stale: stale };
}

function parseRow(line) {
    if (!line.trim()) return null;
    try { return JSON.parse(line); } catch (e) { return null; } // a half-written last line
}

// Read in chunks, line by line: the scan outgrew the longest string V8 can make.
function readRows(file) {
    var fd = fs.openSync(file, 'r');
    var buf = Buffer.alloc(1 << 24);
    var rest = Buffer.alloc(0);
    var rows = [];
    var n;
    try {
        while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
            var chunk = Buffer.concat([rest, buf.subarray(0, n)]);
            var start = 0;
            var nl;
            while ((nl = chunk.indexOf(10, start)) >= 0) {
                rows.push(parseRow(chunk.toString('utf8', start, nl)));
                start = nl + 1;
            }
            rest = chunk.subarray(start);
        }
    } finally {
        fs.closeSync(fd);
    }
    rows.push(parseRow(rest.toString('utf8')));
    return rows;
}

// A scan that read part of the store as failed ships shorter lists, and every
// profile with ⟳ or MAX then un-ignores the missing games by itself
// (src/preset-run.js). So the build refuses to write a list that lost more than
// LOSS_MAX of its games (and at least LOSS_FLOOR) against the data/presets.json
// it replaces, unless --allow-loss. Past releases lost at most 1.1%. Gains are
// only printed, since a release legitimately grows the AI lists by a third.
// The AI lists count as one: a game moving between years is no loss.
var LOSS_MAX = 0.02;
var LOSS_FLOOR = 10;

function listSets(presets) {
    var out = { ai: new Set() };
    Object.keys(presets.ai || {}).forEach(function (b) { presets.ai[b].forEach(function (a) { out.ai.add(a); }); });
    Object.keys(presets.rev || {}).forEach(function (k) {
        if (!k.startsWith('ai_') && Array.isArray(presets[k])) out[k] = new Set(presets[k]);
    });
    return out;
}

// Per list of `prev` or `next`: { key, was, lost, gained, over }, where `over`
// says the loss is past the limit. A list new in `next` has nothing to lose.
function listDeltas(prev, next) {
    var a = listSets(prev);
    var b = listSets(next);
    var keys = Object.keys(a).concat(Object.keys(b).filter(function (k) { return !(k in a); }));
    return keys.map(function (k) {
        var was = a[k] || new Set();
        var now = b[k] || new Set();
        var lost = 0;
        var gained = 0;
        was.forEach(function (x) { if (!now.has(x)) lost++; });
        now.forEach(function (x) { if (!was.has(x)) gained++; });
        return { key: k, was: was.size, lost: lost, gained: gained, over: lost > Math.max(LOSS_FLOOR, was.size * LOSS_MAX) };
    });
}

// A verdicts or --list file as a Map appid → its last row, with the same
// appid check as the scan's rows: a hand-written row is no safer.
function readVerdicts(file) {
    return lastRows(readRows(file));
}

function main(argv) {
    var file = argv[0];
    if (!file) {
        console.error('Usage: node scripts/build-presets.js <results.jsonl> [--today YYYY-MM-DD] [--verdicts <file>] [--changes <file>] [--list <key>=<file>]... [--dlc-parents <file>] [--allow-loss]');
        process.exit(1);
    }
    var at = argv.indexOf('--today');
    var today = at >= 0 ? new Date(argv[at + 1] + 'T00:00:00Z') : new Date();
    // An unreadable date would put every game in 'tba' without a word.
    if (isNaN(today.getTime())) {
        console.error('--today wants YYYY-MM-DD, got: ' + argv[at + 1]);
        process.exit(1);
    }
    var vat = argv.indexOf('--verdicts');
    var verdicts = vat >= 0 ? readVerdicts(argv[vat + 1]) : null;
    var cat = argv.indexOf('--changes');
    var removed = cat >= 0 ? removedAi(readRows(argv[cat + 1])) : null;
    var lists = {};
    argv.forEach(function (a, i) {
        if (a !== '--list') return;
        var m = /^([a-z]+)=(.+)$/.exec(argv[i + 1] || '');
        if (!m) {
            console.error('--list wants <key>=<file>, got: ' + argv[i + 1]);
            process.exit(1);
        }
        lists[m[1]] = readVerdicts(m[2]);
    });
    var rows = readRows(file);
    var out = buildPresets(rows, today, verdicts, lists, removed);
    if (fs.existsSync(OUT)) {
        var deltas = listDeltas(JSON.parse(fs.readFileSync(OUT, 'utf8')), out);
        deltas.forEach(function (d) {
            console.log('Since the last build, ' + d.key + ': ' + d.was + ' games, -' + d.lost + ' +' + d.gained + (d.over ? '  <-- too many lost' : ''));
        });
        if (deltas.some(function (d) { return d.over; }) && argv.indexOf('--allow-loss') < 0) {
            console.error('Not written: a list lost more than ' + (LOSS_MAX * 100) + '% of its games. Check the scan, or pass --allow-loss if the loss is real.');
            process.exit(1);
        }
    }
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, JSON.stringify(out) + '\n');
    var counts = Object.keys(out.ai).map(function (k) { return k + ' ' + out.ai[k].length; });
    console.log('AI: ' + counts.join(', '));
    console.log('AI only for translation: ' + out.aikeep.translation.length + ', live AI inside the game: ' + out.aikeep.ingame.length);
    console.log('Disclosure removed, kept in the AI lists: ' + out.airemoved.length);
    console.log('Demos of AI games, in the AI lists with their game: ' + Object.keys(out.aidemos).length);
    Object.keys(FLAT).concat(Object.keys(lists), out.lesser ? ['lesser'] : []).forEach(function (k, i, all) {
        if (all.indexOf(k) === i) console.log(k + ': ' + out[k].length);
    });
    Object.keys(out.folders).forEach(function (f) { console.log('Folder ' + f + ': ' + out.folders[f].n + ' games'); });
    console.log('Wrote ' + path.relative(process.cwd(), OUT) + ' (' + fs.statSync(OUT).size + ' bytes)');
    var pat = argv.indexOf('--dlc-parents');
    var dlc = buildDlc(rows, pat >= 0 ? JSON.parse(fs.readFileSync(argv[pat + 1], 'utf8')) : null);
    fs.writeFileSync(DLC_OUT, JSON.stringify(dlc.dlc) + '\n');
    if (dlc.stale) console.warn('WARNING: ' + dlc.stale + ' games were last read before the scan read DLCs, their DLCs are missing');
    var ndlc = Object.keys(dlc.dlc).reduce(function (n, g) { return n + dlc.dlc[g].length; }, 0);
    console.log('Games with DLCs: ' + Object.keys(dlc.dlc).length + ', DLCs: ' + ndlc);
    console.log('Wrote ' + path.relative(process.cwd(), DLC_OUT) + ' (' + fs.statSync(DLC_OUT).size + ' bytes)');
}

if (require.main === module) main(process.argv.slice(2));

module.exports = {
    bucketOf: bucketOf, revOf: revOf, textHash: textHash, lastRows: lastRows, removedAi: removedAi,
    buildPresets: buildPresets, foldersOf: foldersOf, buildDlc: buildDlc, readRows: readRows, readVerdicts: readVerdicts,
    listDeltas: listDeltas,
};
