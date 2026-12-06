// SPDX-License-Identifier: GPL-3.0-or-later
(function() {
    'use strict';

    // The rows of the button on a DLC's and on a bundle's store page
    // (manual-ignore/pack-button.js), and how the queue names the job a row
    // staged (Store.stageBundle keeps the row as the job's `pick`). Loaded by the
    // content scripts and the popup.

    window.ILAP = window.ILAP || {};
    window.ILAP.Curator = window.ILAP.Curator || {};

    const RED = '#ee1c25';
    const BLUE = '#3ca8fc';

    // `key`: the queue row's name, `menuKey`: the button menu's row.
    // `recolor`: games ignored as Played Elsewhere turn Not Interested.
    // `game`: the base game goes with its DLCs.
    const PICKS = Object.freeze({
        dlc: Object.freeze({ key: 'pick_dlc', menuKey: 'pick_menu_dlc', recolor: true, game: false }),
        dlc_keep_played: Object.freeze({ key: 'pick_dlc_keep_played', menuKey: 'pick_menu_dlc_keep_played', recolor: false, game: false }),
        dlc_game: Object.freeze({ key: 'pick_dlc_game', menuKey: 'pick_menu_dlc_game', recolor: true, game: true }),
        bundle: Object.freeze({ key: 'pick_bundle', menuKey: 'pick_menu_bundle', recolor: true, game: false }),
        bundle_keep_played: Object.freeze({ key: 'pick_bundle_keep_played', menuKey: 'pick_menu_bundle_keep_played', recolor: false, game: false }),
    });

    // The menu of each page, in the menu.js filters shape ({ value, key, menuKey }).
    const rows = (...values) => Object.freeze(values.map(value => Object.freeze({
        value, key: PICKS[value].key, menuKey: PICKS[value].menuKey,
    })));
    const MENUS = Object.freeze({
        dlcs: rows('dlc', 'dlc_keep_played', 'dlc_game'),
        bundle: rows('bundle', 'bundle_keep_played'),
    });

    // A stored `pick` is read back from storage: only a known one counts.
    const pickOf = (value) => (Object.prototype.hasOwnProperty.call(PICKS, value) ? PICKS[value] : null);

    // The longest game or bundle name the queue row shows in its brackets.
    const NAME_MAX = 40;
    function clipName(name) {
        const chars = Array.from(String(name || '').trim());
        return chars.length > NAME_MAX ? chars.slice(0, NAME_MAX - 1).join('').trimEnd() + '…' : chars.join('');
    }

    // The queue row's name of a picked job, "All DLC (Civilization VII)", or
    // null for a job no button staged.
    function jobName(t, job, full) {
        const pick = job && pickOf(job.pick);
        if (!pick) return null;
        const name = full ? String(job.curatorName || '') : clipName(job.curatorName);
        return name ? t('pick_job_name', { pick: t(pick.key), name }) : t(pick.key);
    }

    // The row's square: red where every game ends up Not Interested, red and
    // blue where Played Elsewhere games stay so.
    function fillStyle(value) {
        const pick = pickOf(value);
        if (pick && !pick.recolor) return `background:linear-gradient(135deg, ${RED} 50%, ${BLUE} 50%);`;
        return `background:${RED};`;
    }

    // The colour of Already Played in a menu row, the one part of it marked.
    function colorStyle() {
        return `color:${BLUE};`;
    }

    window.ILAP.Curator.Picks = Object.freeze({ PICKS, MENUS, NAME_MAX, pickOf, clipName, jobName, fillStyle, colorStyle });
})();
