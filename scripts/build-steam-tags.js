// SPDX-License-Identifier: GPL-3.0-or-later
// Builds data/steam-tags.json, the Steam tags the Tags tab offers, with Steam's
// own name for each in every panel language, from the store's list of popular
// user tags (store.steampowered.com/tagdata/populartags/<language>, no login).
//
//   node scripts/build-steam-tags.js [--from <dir>]
//
// --from: read <dir>/<steam language>.json (english.json, german.json, ...)
// saved earlier, instead of asking the store.
//
// Output:
//   ids    [tagid...]  ascending
//   names  { <panel language>: [name...] }  aligned with ids. Serbian has no
//          Steam store, so the panel reads English there (src/tag-catalog.js).
'use strict';

const fs = require('fs');
const path = require('path');

// Panel language (src/i18n.js) → the store's language name.
const STEAM_LANGS = {
    en: 'english', 'zh-CN': 'schinese', 'zh-TW': 'tchinese', ja: 'japanese', ko: 'koreana', th: 'thai',
    id: 'indonesian', cs: 'czech', de: 'german', es: 'spanish', 'es-419': 'latam', el: 'greek', fr: 'french',
    it: 'italian', hu: 'hungarian', nl: 'dutch', pl: 'polish', 'pt-BR': 'brazilian', ro: 'romanian',
    ru: 'russian', vi: 'vietnamese', tr: 'turkish', uk: 'ukrainian',
};

function parseArgs(argv) {
    const args = { from: null };
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === '--from') args.from = argv[++i];
        else throw new Error('Unknown argument: ' + argv[i]);
    }
    return args;
}

async function readList(steamLang, from) {
    if (from) return JSON.parse(fs.readFileSync(path.join(from, steamLang + '.json'), 'utf8'));
    const res = await fetch('https://store.steampowered.com/tagdata/populartags/' + steamLang);
    if (!res.ok) throw new Error(steamLang + ': HTTP ' + res.status);
    return res.json();
}

async function main() {
    const { from } = parseArgs(process.argv.slice(2));
    const lists = {};
    for (const [lang, steamLang] of Object.entries(STEAM_LANGS)) {
        const list = await readList(steamLang, from);
        if (!Array.isArray(list) || !list.length) throw new Error(steamLang + ': no tags');
        lists[lang] = new Map(list.map(tag => [Number(tag.tagid), String(tag.name).trim()]));
    }
    const ids = Array.from(lists.en.keys()).filter(id => Number.isInteger(id) && id > 0).sort((a, b) => a - b);
    const names = {};
    for (const lang of Object.keys(STEAM_LANGS)) {
        names[lang] = ids.map(id => lists[lang].get(id) || lists.en.get(id));
    }
    // One line per language keeps a rebuild's diff readable.
    const body = Object.keys(names).map(lang => `    ${JSON.stringify(lang)}: ${JSON.stringify(names[lang])}`).join(',\n');
    const out = `{\n  "ids": ${JSON.stringify(ids)},\n  "names": {\n${body}\n  }\n}\n`;
    const file = path.join(__dirname, '..', 'data', 'steam-tags.json');
    fs.writeFileSync(file, out);
    console.log(`${ids.length} tags in ${Object.keys(names).length} languages → ${file}`);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
