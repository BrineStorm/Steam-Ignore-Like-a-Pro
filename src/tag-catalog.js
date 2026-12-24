// SPDX-License-Identifier: GPL-3.0-or-later
(function() {
    'use strict';

    // The Steam tags the Tags tab offers, by Steam's tag id, each with Steam's
    // own name for it in every panel language (data/steam-tags.json, built by
    // scripts/build-steam-tags.js from the store's popular user tags). Steam
    // has no Serbian store, so sr reads the English name. Loaded in the popup
    // and on store pages alike, once per page (load).

    let ids = [];
    let names = {};
    let index = new Map();
    // Names the account read gave for tags the file does not list (the
    // excluded tags of Steam's store preferences), by id.
    const extra = new Map();
    let loading = null;

    // A name or a query as search compares them, with no case, accents,
    // spaces or dashes, so "soulslike" finds "Souls-like".
    const fold = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, '');

    // The file's contents ({ ids, names }). A malformed one leaves no tags.
    function setData(data) {
        const ok = data && Array.isArray(data.ids) && data.names && Array.isArray(data.names.en);
        ids = ok ? data.ids.map(Number) : [];
        names = ok ? data.names : {};
        index = new Map(ids.map((id, i) => [id, i]));
    }

    // Once per page. A failed read leaves no names and is tried again on the
    // next call.
    function load() {
        if (!loading) {
            loading = fetch(chrome.runtime.getURL('data/steam-tags.json'))
                .then(res => res.json())
                .then(setData)
                .catch((e) => {
                    loading = null;
                    console.warn('[ILAP] Steam tags not loaded:', e);
                });
        }
        return loading;
    }

    // The tag's name in the panel language `lang`, English where Steam has
    // none, the account's name for a tag the file does not list, else ''.
    function name(id, lang) {
        const i = index.get(Number(id));
        if (i === undefined) return extra.get(Number(id)) || '';
        return (names[lang] && names[lang][i]) || names.en[i];
    }

    function remember(id, tagName) {
        const n = Number(id);
        if (Number.isInteger(n) && n > 0 && tagName && !index.has(n)) extra.set(n, String(tagName));
    }

    // A query of 3 letters or more is looked for inside names. A shorter one
    // matches a whole name only (2D, VR, 4X), as a letter or two is inside
    // too many names to help. Chinese, Japanese and Korean write a word in a
    // character or two, so there any query is looked for inside names.
    const CJK = /[\u1100-\u11ff\u3040-\u30ff\u3130-\u318f\u3400-\u9fff\uac00-\ud7af\uf900-\ufaff]/;
    const inside = (query) => fold(query).length >= 3 || CJK.test(query);

    // Up to `limit` tags whose name in `lang` or in English has `query` in it
    // (or is `query`, for a short one), the ones that start with it first,
    // then by name.
    function search(query, lang, limit) {
        const q = fold(query);
        if (!q) return [];
        const part = inside(query);
        const find = (s) => (part ? fold(s).indexOf(q) : (fold(s) === q ? 0 : -1));
        const hits = [];
        ids.forEach((id, i) => {
            const own = (names[lang] && names[lang][i]) || names.en[i];
            const at = [find(own), find(names.en[i])].filter(x => x >= 0);
            if (at.length) hits.push({ id, own, rank: Math.min(...at) === 0 ? 0 : 1 });
        });
        hits.sort((x, y) => x.rank - y.rank || x.own.localeCompare(y.own, lang));
        return hits.slice(0, limit).map(h => h.id);
    }

    window.ILAP = window.ILAP || {};
    window.ILAP.TagCatalog = Object.freeze({
        load, setData, name, remember, search, inside,
        has: (id) => index.has(Number(id)),
    });
})();
