// SPDX-License-Identifier: GPL-3.0-or-later
(function() {
    'use strict';

    window.ILAP = window.ILAP || {};

    // A game page's own Steam tags, read from the page with no request. Steam
    // writes them into an inline call, InitAppTagModal(appid, [{tagid, name,
    // count, ...}], ...), most votes first, the order the page's tag row shows
    // them in. The Tags tab counts a tag when it is among a game's first `top`
    // tags (manual-ignore/tag-games.js), and so does this.

    const CALL_RE = /InitAppTagModal\(\s*\d+\s*,\s*(\[[\s\S]*?\])\s*,\s*\[/;

    // The tags of the script text, [{ id, name }] in vote order, [] for none (pure).
    function parse(text) {
        const m = CALL_RE.exec(String(text || ''));
        if (!m) return [];
        try {
            const list = JSON.parse(m[1]);
            return Array.isArray(list) ? list
                .filter(tag => tag && Number.isInteger(tag.tagid))
                .map(tag => ({ id: tag.tagid, name: String(tag.name || '') })) : [];
        } catch (e) { return []; }
    }

    // The page's tags, from the first inline script that has them.
    function read(doc) {
        for (const s of (doc || document).scripts) {
            if (s.src || s.textContent.indexOf('InitAppTagModal') < 0) continue;
            const tags = parse(s.textContent);
            if (tags.length) return tags;
        }
        return [];
    }

    // The tags among the first `top` whose id is wanted, in vote order (pure).
    function matched(tags, ids, top) {
        const want = new Set((ids || []).map(Number));
        return (tags || []).slice(0, top).filter(tag => want.has(tag.id));
    }

    window.ILAP.PageTags = { parse, read, matched };
})();
