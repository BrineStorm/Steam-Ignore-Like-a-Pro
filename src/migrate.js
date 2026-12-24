// SPDX-License-Identifier: GPL-3.0-or-later
//
// Six profile migrations, in the service worker on Chromium and the background
// script on Firefox (the `--test` build replaces it with an empty worker):
//
//  1. the default `ilap_surface_mode` on install and update — a fresh install
//     gets the on-page widget, a profile from a build without the key keeps the
//     toolbar popup;
//  2. dropping the settings sections' fold state on update, as the sections
//     no longer fold;
//  3. reaping the service worker's sessionid cache where no worker exists;
//  4. the news dots' seen marks (src/news.js): all seen on install, armed on
//     an update;
//  5. on update, the removed-disclosure box back on where it is not shown;
//  6. the install time as the holiday greeting's seen mark (ui/snow.js), so a
//     holiday under way at install is not greeted.
(function () {
    'use strict';
    const News = window.ILAP.News;

    // The onStartup re-assert below yields to an install/update in this lifetime.
    let installEventSeen = false;

    chrome.runtime.onInstalled.addListener((details) => {
        installEventSeen = true;
        if (details.reason === 'install') {
            // Written, not left to the read-time default, so a later update sees
            // the key. ilap_intro_glow highlights the easy-to-miss chevron until
            // its first click.
            chrome.storage.local.set({ ilap_surface_mode: 'widget', ilap_intro_glow: true });
            // Nothing is news to a new user.
            chrome.storage.local.set({ [News.KEY]: News.allSeen() });
            // No holiday greeting for a holiday already under way (ui/snow.js).
            chrome.storage.local.set({ ilap_holiday_seen: Date.now() });
        } else if (details.reason === 'update') {
            // A missing key: a build that only had the popup, so keep it. A value
            // present is the user's. ilap_update_glow is a one-shot highlight for
            // the next popup open, armed only here.
            chrome.storage.local.get('ilap_surface_mode', (d) => {
                // A storage error is not "absent": a wrong no-op is recoverable,
                // a wrong migration is not.
                if (chrome.runtime.lastError) return;
                if (d.ilap_surface_mode == null) {
                    chrome.storage.local.set({ ilap_surface_mode: 'popup', ilap_update_glow: true });
                }
            });
            // A profile from a build before the news dots has seen no menu, so
            // every menu with news lights up. A stored value is kept.
            chrome.storage.local.get(News.KEY, (d) => {
                if (chrome.runtime.lastError || d[News.KEY] != null) return;
                chrome.storage.local.set({ [News.KEY]: {} });
            });
            // The AI tab shows the removed-disclosure box at High (3) and Max
            // only, so a `true` (box cleared) left under them by an older build
            // would count unseen. At the two it is in sight and stays. The keys
            // and the level are spelled out: Firefox's background loads no
            // settings-schema.js.
            chrome.storage.local.get(['ilap_ai_level', 'ilap_ai_keep_removed'], (d) => {
                if (chrome.runtime.lastError) return;
                if (d.ilap_ai_keep_removed === true && !(d.ilap_ai_level >= 3)) {
                    chrome.storage.local.remove('ilap_ai_keep_removed');
                }
            });
            // The settings sections fold no more, so their fold state is dead.
            chrome.storage.local.remove(['ilap_dq_open', 'ilap_mi_open']);
        }
    });

    // --- the sessionid cache, where nothing can use it ----------------------
    // `ilap_sw_sid` is a copy of the Steam session token, cached by every store
    // page FOR the Chromium background drain (src/background.js) — the worker
    // cannot read cookies itself. That worker paces itself with chrome.alarms, so
    // a world without that API has no such drain and no reason to hold the token.
    //
    // On Firefox that was always true — the queue is drained by the store page,
    // where the real cookie is — but builds before 1.3.0 loaded the hand-off
    // script there anyway, and the reaper that drops a dead sid lives in the
    // worker Firefox does not have. So an upgraded profile would keep the copy
    // for good: nothing left to read it, and nothing left to clear it. The halt
    // flag is its pair and just as meaningless here.
    //
    // Top-level rather than inside onInstalled: this must not depend on catching
    // one event in one lifetime. Removing an absent key is a no-op that writes
    // nothing and fires no onChanged, so it costs a startup profile nothing.
    if (!chrome.alarms) {
        chrome.storage.local.remove(['ilap_sw_sid', 'ilap_sw_halt']);
    }

    // At startup, write 'widget' if the key is still absent: an install write
    // lost to a suspended context would otherwise make a later update migrate the
    // profile to 'popup'. Readers already assume 'widget', so nothing visible
    // changes. Delayed, and skipped when onInstalled fired in this lifetime: an
    // update while the browser was closed fires both, and that path owns the key.
    chrome.runtime.onStartup.addListener(() => {
        setTimeout(() => {
            if (installEventSeen) return;
            chrome.storage.local.get('ilap_surface_mode', (d) => {
                if (chrome.runtime.lastError) return;
                if (d.ilap_surface_mode == null) {
                    // No glow: which write was lost cannot be known.
                    chrome.storage.local.set({ ilap_surface_mode: 'widget' });
                }
            });
        }, 3000);
    });
})();
