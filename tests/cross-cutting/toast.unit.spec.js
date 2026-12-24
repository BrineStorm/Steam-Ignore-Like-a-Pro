// SPDX-License-Identifier: GPL-3.0-or-later
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { loadEscape } = require('../_escape.js');

// The push card (src/toast.js) in Node: where it stands and its early hide.
const SRC = path.join(__dirname, '..', '..', 'src');

// The text a card shows, its nodes' and strings' in order.
const text = (n) => (typeof n === 'string' ? n : (n.textContent || '') + n.children.map(text).join(''));

function load(card, ua = 'Chrome') {
    const added = [];
    const el = (tag) => ({
        tagName: String(tag).toUpperCase(), style: {}, attrs: {}, on: {}, children: [],
        classList: { add() {}, remove() {} }, remove() {},
        setAttribute(k, v) { this.attrs[k] = v; },
        appendChild(c) { this.children.push(c); return c; },
        append(...c) { this.children.push(...c); },
        addEventListener(type, fn) { this.on[type] = fn; },
        querySelector: () => el('img'),
    });
    const sandbox = {
        window: {}, setTimeout: (fn, ms) => { sandbox.timers.push(fn); sandbox.delays.push(ms); return 0; },
        clearTimeout: () => {}, timers: [], delays: [],
        requestAnimationFrame: () => {},
        navigator: { userAgent: ua },
        chrome: { runtime: { getURL: (p) => p } },
        document: {
            getElementById: (id) => (id === 'ilap-toast' ? card : null),
            createElement: el,
            createElementNS: (ns, tag) => el(tag),
            head: { appendChild() {} },
            body: { appendChild: (n) => added.push(n) },
        },
    };
    vm.createContext(sandbox);
    loadEscape(sandbox);
    vm.runInContext(fs.readFileSync(path.join(SRC, 'toast.js'), 'utf8'), sandbox);
    return { ILAP: sandbox.window.ILAP, added, sandbox };
}

test.describe('Toast (unit)', () => {
    test('stands in the corner, or above the Classic queue card when it is up', () => {
        const alone = load(null);
        alone.ILAP.showToast('x', 1000);
        expect(alone.added[0].style.bottom).toBeUndefined();
        const stacked = load({ getBoundingClientRect: () => ({ height: 120 }) });
        stacked.ILAP.showToast('x', 1000);
        expect(stacked.added[0].style.bottom).toBe('150px');
    });

    test('a card that asks for something blinks, any other does not', () => {
        const { ILAP, added } = load(null);
        ILAP.showToast('x', 1000, { blink: true });
        ILAP.showToast('y', 1000);
        expect(added.map((n) => n.className)).toEqual(['ilap-toast blink', 'ilap-toast']);
    });

    test('hide() takes it away once, and its own timer then does nothing', () => {
        const { ILAP, added, sandbox } = load(null);
        let removed = 0;
        const hide = ILAP.showToast('x', 1000);
        added[0].remove = () => { removed++; };
        hide();
        hide();
        sandbox.timers.splice(0).forEach((fn) => fn());
        sandbox.timers.splice(0).forEach((fn) => fn());
        expect(removed).toBe(1);
    });

    test('a new card takes the place of the one up', () => {
        const { ILAP, added, sandbox } = load(null);
        let removed = 0;
        ILAP.showToast('x', 1000);
        added[0].remove = () => { removed++; };
        ILAP.showToast('y', 1000);
        sandbox.timers.splice(0).forEach((fn) => fn());
        expect(removed).toBe(1);
    });

    test('a queued card stays a while, says a click opens the queue, and opens it on a real click', () => {
        const { ILAP, added, sandbox } = load(null);
        ILAP.t = (key) => key;
        let opened = 0;
        ILAP.Widget = { queueOpener: () => 'widget', openQueue: () => { opened++; } };
        ILAP.showToast('x', 1000, { queued: {} });
        const card = added[0];
        expect(card.className).toBe('ilap-toast queued');
        expect(sandbox.delays).toContain(6000);
        expect(text(card)).toContain('toast_open_queue');
        expect(card.children.some((c) => c.attrs.class === 'ilap-ants')).toBe(true);
        card.on.click({ isTrusted: false, type: 'click', preventDefault() {} });
        expect(opened).toBe(0);
        card.on.click({ isTrusted: true, type: 'click', preventDefault() {} });
        expect(opened).toBe(1);
    });

    test('on the toolbar surface Chrome opens the toolbar popup and Firefox nothing', () => {
        for (const [ua, hint] of [['Chrome/140', true], ['Firefox/142', false]]) {
            const { ILAP, added } = load(null, ua);
            ILAP.t = (key) => key;
            ILAP.Widget = { queueOpener: () => 'popup', openQueue() {} };
            ILAP.showToast('x', 1000, { queued: {} });
            expect(text(added[0]).includes('toast_open_queue'), ua).toBe(hint);
        }
    });

    test('with the panel locked, a click on the queued card opens nothing', () => {
        const { ILAP, added } = load(null);
        ILAP.t = (key) => key;
        ILAP.Widget = { queueOpener: () => '', openQueue() {} };
        ILAP.showToast('x', 1000, { queued: {} });
        expect(text(added[0])).not.toContain('toast_open_queue');
    });
});
