// SPDX-License-Identifier: GPL-3.0-or-later
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// BadgeRenderer (src/manual-ignore/ui.js) as a Node unit over a fake DOM: the
// mark a capsule keeps when it skips its own badge for one nearby. The badges
// themselves are master-off.spec's, in a browser.

function load(nodes) {
    const document = {
        // The near-mark lookup unrender makes, over `nodes`. Every other lookup
        // finds nothing.
        querySelectorAll: (sel) => {
            const m = sel.match(/^\[data-ilap-near="(\d+)"\]$/);
            return m ? nodes.filter(n => n.dataset.ilapNear === m[1]) : [];
        },
    };
    const sandbox = { window: { ILAP: { ManualIgnore: {}, Sanitizer: {}, t: () => '' } }, document };
    vm.createContext(sandbox);
    for (const file of ['mark-dom.js', 'ui.js']) {
        vm.runInContext(fs.readFileSync(
            path.join(__dirname, '..', '..', 'src', 'manual-ignore', file), 'utf8'), sandbox);
    }
    return sandbox.window.ILAP.ManualIgnore;
}

const capsule = () => ({ tagName: 'DIV', dataset: {}, classList: { contains: () => false }, closest: () => null });

test('a capsule that skipped its badge for a nearby one paints again once that badge comes off (unit)', () => {
    const a = capsule(), b = capsule();
    const MI = load([a, b]);
    // Every capsule finds its game's badge nearby.
    const detector = new MI.DuplicateDetector({ hasBadgeInAncestors: () => true });
    const renderer = new MI.BadgeRenderer({
        strategies: { findContainer: (link) => ({ element: link.capsule, type: 'grid' }) },
        detector, classes: {}, tips: { watch() {} }, maskConfig: {}, aiMarks: { uncross() {} },
    });
    renderer.render({ capsule: a }, '7', 0);
    renderer.render({ capsule: b }, '8', 0);
    expect(detector.isProcessed(a)).toBe(true);

    // Master OFF takes game 7's badge off. The capsule that deferred to it is
    // freed with it, so the next pass may badge it. The one that deferred to
    // game 8 keeps its mark.
    renderer.unrender('7');
    expect(detector.isProcessed(a)).toBe(false);
    expect(a.dataset.ilapNear).toBeUndefined();
    expect(detector.isProcessed(b)).toBe(true);
});
