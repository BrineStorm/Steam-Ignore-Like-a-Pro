// Shared helpers for the Phase-2 curator ignore-queue E2E specs.
//
// The two Steam route stubs live in tests/_steam-routes.js — Manual Ignore
// needs the same pair now that a swipe drains through this very drainer.
const { interceptIgnoreApi, routeUserdata } = require('../_steam-routes.js');
const { getExtensionStorage } = require('../_extension.js');
const { logFromStorage } = require('../_ignore-log.js');

// --- queue / log readers (both LIVE specs assert on these) ------------------

async function readQueue(context) {
    const res = await getExtensionStorage(context, 'ilap_curator_queue');
    return Array.isArray(res.ilap_curator_queue) ? res.ilap_curator_queue : [];
}

async function readLog(context) {
    return logFromStorage(await getExtensionStorage(context));
}

// Newest log entry for an appid, or null (the log is oldest→newest).
function logEntry(log, appid) {
    return [...log].reverse().find(e => e && String(e.appid) === String(appid)) || null;
}

// The open menu (curator, DLC and bundle pages) hangs under the button, right
// edges aligned so it opens to the left, and no row takes more than two lines.
async function menuUnderButton(page) {
    return page.evaluate(() => {
        const btn = document.querySelector('#ilap-curator-enqueue');
        const menu = document.querySelector('.ilap-curator-menu.open');
        const b = btn.getBoundingClientRect(), m = menu.getBoundingClientRect();
        const names = [...menu.querySelectorAll('.ilap-opt-name')];
        return {
            below: m.top >= b.bottom && m.top - b.bottom < 8,
            right: Math.abs(m.right - b.right) < 1,
            twoLines: names.every(n => n.getBoundingClientRect().height / parseFloat(getComputedStyle(n).lineHeight) < 2.5),
        };
    });
}

module.exports = { interceptIgnoreApi, routeUserdata, readQueue, readLog, logEntry, menuUnderButton };
