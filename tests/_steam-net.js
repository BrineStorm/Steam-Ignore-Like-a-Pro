// SPDX-License-Identifier: GPL-3.0-or-later
//
// src/steam-net.js in a `vm` sandbox on Node's own fetch, for the canary: the
// product's anonymous reads run as the product runs them. Every answer body is
// also kept in `seen` ({ url, status, body }), for a field the product reads
// but cannot tell missing from empty.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = path.join(__dirname, '..', 'src', 'steam-net.js');

function loadSteamNet() {
    const seen = [];
    const sandbox = {
        window: { ILAP: {} },
        fetch: async (url, opts) => {
            const res = await fetch(url, opts);
            const body = await res.clone().json().catch(() => null);
            seen.push({ url: String(url), status: res.status, body });
            return res;
        },
        AbortController, setTimeout, clearTimeout,
        JSON, Math, Number, Object, Promise, Array, Map, Set, String, encodeURIComponent,
    };
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(SRC, 'utf8'), sandbox, { filename: 'steam-net.js' });
    return { SteamNet: sandbox.window.ILAP.SteamNet, seen };
}

module.exports = { loadSteamNet };
