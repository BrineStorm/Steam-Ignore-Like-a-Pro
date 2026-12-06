// SPDX-License-Identifier: GPL-3.0-or-later
(function () {
    'use strict';

    // A click on a queued card (src/toast.js) with the toolbar surface: the
    // toolbar popup opens with the ignore queue out. The popup reads the mark
    // below as it starts (ui/popup_main.js) and takes it away. If the popup
    // does not open, the mark goes too. Chromium's worker only: Firefox opens
    // no popup without a click on the toolbar, and its cards never ask.
    const MSG = 'ilap_open_queue';
    const KEY = 'ilap_open_queue';

    chrome.runtime.onMessage.addListener((msg, sender) => {
        if (!msg || msg.type !== MSG || !sender.tab) return;
        const drop = () => chrome.storage.session.remove(KEY).catch(() => {});
        chrome.storage.session.set({ [KEY]: Date.now() })
            .then(() => chrome.action.openPopup({ windowId: sender.tab.windowId }))
            .catch(drop);
    });
})();
