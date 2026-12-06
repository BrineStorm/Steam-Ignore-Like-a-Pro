// SPDX-License-Identifier: GPL-3.0-or-later
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// News.markSeen (src/news.js): a read and a write of the whole seen map, one
// at a time in a context. Storage faked with a timer hop per call. Node unit.

function load(data) {
    const later = (fn) => setTimeout(fn, 0);
    const sandbox = {
        window: { ILAP: {} },
        chrome: {
            runtime: {},
            storage: { local: {
                get: (key, cb) => later(() => cb(key in data ? { [key]: data[key] } : {})),
                set: (obj, cb) => later(() => { Object.assign(data, JSON.parse(JSON.stringify(obj))); cb(); }),
            } },
        },
    };
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'news.js'), 'utf8'), sandbox);
    return sandbox.window.ILAP.News;
}

test.describe('News.markSeen (unit)', () => {
    test('two menus opened in a row both stay seen', async () => {
        const data = { ilap_news_seen: {} };
        const News = load(data);
        await Promise.all([News.markSeen('gear'), News.markSeen('ai')]);
        expect(News.fresh(data.ilap_news_seen)).toEqual([]);
    });

    test('an absent key stays absent', async () => {
        const data = {};
        await load(data).markSeen('gear');
        expect(data).toEqual({});
    });
});
