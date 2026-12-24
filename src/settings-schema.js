// SPDX-License-Identifier: GPL-3.0-or-later
(function() {
    'use strict';

    // The user's settings: storage keys, defaults and the normalizers every
    // reader applies. Pure, loaded in all three worlds, so no reader spells a
    // key or a default of its own.

    const KEYS = Object.freeze({
        MASTER: 'ilap_master_enabled',
        SHORTCUT: 'ilap_shortcut_key',
        PLATFORM: 'ilap_platform_key',
        UNIGNORE: 'ilap_unignore_key',
        MASK: 'ilap_mask_enabled',
        Q_MASTER: 'ilap_q_master',
        Q_NEXT: 'ilap_q_next',
        Q_MODE: 'ilap_q_mode',
        LANG: 'ilap_lang',
        // The AI tab's checkboxes: keep AI games of that kind out of the AI
        // lists. Off unless set, so read with a strict `=== true` (not isOn).
        AI_KEEP_TRANSLATION: 'ilap_ai_keep_translation',
        AI_KEEP_INGAME: 'ilap_ai_keep_ingame',
        AI_KEEP_REMOVED: 'ilap_ai_keep_removed',
        // MAX's switch for the built-in AI lists it queues in the background
        // (src/ai-max.js). On unless set to false (isOn): off, MAX does what
        // HIGH does.
        AI_MAX_DRAIN: 'ilap_ai_max_drain',
        // The AI tab's level (AI_LEVELS): what store pages do with AI games,
        // from nothing to the ignore queue. Read through normalizeAiLevel.
        AI_LEVEL: 'ilap_ai_level',
        // How a game shot while browsing is drawn (SHOTS).
        AI_SHOT: 'ilap_ai_shot',
        // The emoji the 'emoji' shot stamps (SHOT_EMOJI), read through normalizeShotEmoji.
        AI_SHOT_EMOJI: 'ilap_ai_shot_emoji',
        // How many games the browsing switch has shot, across pages and tabs:
        // every 67th one is the 67 (manual-ignore/shot.js).
        AI_SHOT_COUNT: 'ilap_ai_shot_count',
        // The shot's animation on HIGH. On unless set to false (isOn): off,
        // the badge lands at once, as under reduced motion.
        AI_SHOT_ANIM: 'ilap_ai_shot_anim',
        // The AI note on a game page folded to the flag on the header image,
        // for every game page. Off unless true (manual-ignore/ai-page.js).
        AI_NOTE_COLLAPSED: 'ilap_ai_note_collapsed',
        // The block on Steam's search page (src/ai-search.js): AI games hidden
        // from the results (read through aiSearchHideOf), the block folded, and
        // the block used once, which ends the pulse on its hiding box. The last
        // two are off unless true.
        AI_SEARCH_HIDE: 'ilap_ai_search_hide',
        AI_SEARCH_COLLAPSED: 'ilap_ai_search_collapsed',
        AI_SEARCH_SEEN: 'ilap_ai_search_seen',
        // A game the extension ignores takes its DLCs along (src/dlc.js).
        // On unless set to false (isOn).
        DLC_FOLLOW: 'ilap_dlc_follow',
        // A gesture's trail on the page (manual-ignore/shot.js GestureTrail).
        // On unless set to false (isOn).
        GESTURE_TRAIL: 'ilap_gesture_trail',
        // The Tags tab's level (AI_LEVELS up to HIGH): what store pages do with
        // games of the picked tags and of the tags the account excludes in
        // Steam's store preferences. Read through normalizeTagLevel.
        TAG_LEVEL: 'ilap_tag_level',
        // The Tags tab's picked Steam tags, as tag ids (tag-catalog.js). Read
        // through normalizeTagIds, which gives none while none is stored.
        TAG_IDS: 'ilap_tag_ids',
        // The Tags tab's shot on HIGH, the crossed-out tag (shot.js). On
        // unless set to false (isOn): off, the badge lands at once.
        TAG_SHOT_ANIM: 'ilap_tag_shot_anim',
        // The Tags tab's depth: a game counts for a tag among its first this
        // many tags on Steam. Read through normalizeTagTop.
        TAG_TOP: 'ilap_tag_top',
        // The tag ids the account excludes in Steam's store preferences, as a
        // store page's last account read found them (manual-ignore/main.js).
        // The Tags tab's search greys them out.
        TAG_EXCLUDED: 'ilap_tag_excluded',
        // Snow (ui/snow.js): snow on the panel background and snowflake
        // heads on the swipes. Off unless true.
        SNOW: 'ilap_snow',
        // The last holiday the panel greeted, such as 'ny-2027' or
        // 'lunar-2027' (ui/snow.js). An install writes its time (migrate.js),
        // so a holiday under way then is not greeted.
        HOLIDAY_SEEN: 'ilap_holiday_seen',
    });

    // The Queue Helper's two modes: ignore bad reviews only, or everything.
    const Q_MODES = Object.freeze({ BAD: 'bad', ALL: 'all' });

    const DEFAULTS = Object.freeze({
        SHORTCUT: 'swipeRight',
        PLATFORM: 'swipeLeft',
        UNIGNORE: 'zigzag',
        Q_MODE: Q_MODES.BAD,
        AI_SHOT: 'ai',
        AI_SHOT_EMOJI: '\u{1F44E}',
    });

    // The AI tab's levels, in slider order. LOW marks AI games, MEDIUM also
    // blurs them, HIGH also ignores them. MAX does all HIGH does and also
    // queues the built-in AI lists one by one (src/ai-max.js, AI_MAX_DRAIN).
    const AI_LEVELS = Object.freeze({ OFF: 0, LOW: 1, MEDIUM: 2, HIGH: 3, MAX: 4 });
    // The AI tab's boxes by their kind (presets.js aiGames), in the tab's order.
    const AI_KEEP_KEYS = Object.freeze({
        translation: KEYS.AI_KEEP_TRANSLATION, ingame: KEYS.AI_KEEP_INGAME, removed: KEYS.AI_KEEP_REMOVED,
    });
    // The kinds kept out of the AI lists, as stored in `d`, each off unless
    // true. The `removed` switch reads the other way: on, it goes on ignoring
    // such games (ui/popup_ai.js tickOf), so it is on while nothing is stored.
    const aiKeepOf = (d) => ({
        translation: d[KEYS.AI_KEEP_TRANSLATION] === true,
        ingame: d[KEYS.AI_KEEP_INGAME] === true,
        removed: d[KEYS.AI_KEEP_REMOVED] === true,
    });
    // Whether Steam's search hides AI games: as the user set the box, else on at
    // HIGH and MAX. Applying one of the two clears what was set
    // (ui/popup_ai.js), so the box is on.
    const aiSearchHideOf = (d) => (typeof d[KEYS.AI_SEARCH_HIDE] === 'boolean'
        ? d[KEYS.AI_SEARCH_HIDE] : normalizeAiLevel(d[KEYS.AI_LEVEL]) >= AI_LEVELS.HIGH);
    // The AI tab's boxes each stored level sets as it is applied (OFF leaves them,
    // but for the removed one, ui/popup_ai.js _move).
    const AI_LEVEL_KEEP = Object.freeze({
        [AI_LEVELS.LOW]: Object.freeze({ translation: false, ingame: false, removed: false }),
        [AI_LEVELS.MEDIUM]: Object.freeze({ translation: true, ingame: true, removed: false }),
        [AI_LEVELS.HIGH]: Object.freeze({ translation: true, ingame: true, removed: false }),
        [AI_LEVELS.MAX]: Object.freeze({ translation: true, ingame: true, removed: false }),
    });

    // The HIGH level's shot styles, in the AI tab's order (manual-ignore/shot.js).
    // 'emoji' is the picked emoji (SHOT_EMOJI), 'ai' the crossed-out AI mark.
    // 'random' gives each capsule one of the others, its emoji any of the grid.
    // The 67 is no style to pick: every 67th game shot gets it (shot.js).
    const SHOTS = Object.freeze(['emoji', 'swipe', 'ai', 'tomato', 'random']);
    // The emoji the 'emoji' shot can stamp, in the AI tab's grid order. The
    // system's emoji font draws them, so all are old enough for Windows 10,
    // macOS, Android, ChromeOS and Firefox's own emoji font, but the headstone
    // (Emoji 13, the user's pick). The winter ones close the grid: snowman,
    // tree, Santa, party popper, snowflake, freezing face, ice cube, gift,
    // snow cloud, cookie.
    const SHOT_EMOJI_WINTER = Object.freeze([
        '\u{26C4}', '\u{1F384}', '\u{1F385}', '\u{1F389}', '\u{2744}\u{FE0F}', '\u{1F976}',
        '\u{1F9CA}', '\u{1F381}', '\u{1F328}\u{FE0F}', '\u{1F36A}',
    ]);
    const SHOT_EMOJI = Object.freeze([
        '\u{1F44E}', '\u{1F4A9}', '\u{1F92E}', '\u{270C}\u{FE0F}', '\u{1F5D1}\u{FE0F}',
        '\u{1F644}', '\u{1F634}', '\u{1F971}', '\u{1F480}', '\u{2620}\u{FE0F}',
        '\u{1F47B}', '\u{1F916}', '\u{1F6AB}', '\u{274C}', '\u{1F6D1}',
        '\u{26A0}\u{FE0F}', '\u{1F645}\u{200D}\u{2640}\u{FE0F}', '\u{1F40C}', '\u{1F9FB}', '\u{1FAA6}',
    ].concat(SHOT_EMOJI_WINTER));

    // The bindings fired by a right-button gesture; the rest are modifier-clicks.
    const GESTURES = Object.freeze(['swipeRight', 'swipeLeft', 'zigzag']);
    // Every binding the three gesture selects offer, in menu order; OFF is the
    // shared "no binding".
    const BINDINGS = Object.freeze(GESTURES.concat(['ctrlKey', 'shiftKey', 'altKey']));
    const OFF = 'off';
    const UNIGNORE_KEYS = Object.freeze(BINDINGS.concat(OFF));

    // Switches default to on: only an explicit false turns one off.
    const isOn = (value) => value !== false;

    // Values older builds wrote into the two ignore-binding keys.
    const LEGACY_SHORTCUTS = { swipeRightRight: 'swipeRight', swipeRightLeft: 'swipeLeft' };
    // Legacy first, then the same clamp normalizeUnignore applies: a value from
    // no build we ever shipped is null, so the reader falls back instead of
    // keeping it. Kept, it would reach `event[key]` as undefined (a gesture
    // dead with no symptom) and a <select> with no such option, i.e. blank.
    const isBinding = (v) => BINDINGS.includes(v) || v === OFF;
    const normalizeShortcut = (value) => {
        const v = LEGACY_SHORTCUTS[value] || value;
        return isBinding(v) ? v : null;
    };

    // The un-ignore binding has no legacy values; one it does not know (a
    // hand-edited key) is null, so the reader keeps what it has.
    const normalizeUnignore = (value) => (UNIGNORE_KEYS.includes(value) ? value : null);

    // A shot style this build does not know falls back to the default.
    const normalizeShot = (value) => (SHOTS.includes(value) ? value : DEFAULTS.AI_SHOT);
    // So does an emoji that is not in the grid.
    const normalizeShotEmoji = (value) => (SHOT_EMOJI.includes(value) ? value : DEFAULTS.AI_SHOT_EMOJI);

    // No stored level is LOW, the default. So is one this build does not know.
    // OFF is stored as 0 once picked.
    const normalizeAiLevel = (value) =>
        (Number.isInteger(value) && value >= AI_LEVELS.OFF && value <= AI_LEVELS.MAX ? value : AI_LEVELS.LOW);

    // The Tags tab's level is LOW until picked. With no tag picked it marks
    // only the tags the account excludes in its Steam store preferences.
    // MAX is the AI tab's alone.
    const normalizeTagLevel = (value) =>
        (Number.isInteger(value) && value >= AI_LEVELS.OFF && value <= AI_LEVELS.HIGH ? value : AI_LEVELS.LOW);

    // The picked tags: Steam tag ids, each once, in the order picked. Anything
    // else in the stored list (a hand-edited key) is dropped. With no list
    // stored, the tab starts with no tag picked.
    const MAX_TAGS = 5;
    const DEFAULT_TAG_IDS = Object.freeze([]);
    const normalizeTagIds = (value) => (Array.isArray(value)
        ? Array.from(new Set(value.filter(id => Number.isInteger(id) && id > 0))).slice(0, MAX_TAGS)
        : DEFAULT_TAG_IDS.slice());

    // How deep in a game's tags a picked tag counts: 1 to 5, a deeper one
    // reads as 5, and 3 while none is stored or one is no whole number from 1.
    const TAG_TOP_MAX = 5;
    const DEFAULT_TAG_TOP = 3;
    const normalizeTagTop = (value) =>
        (Number.isInteger(value) && value >= 1 ? Math.min(value, TAG_TOP_MAX) : DEFAULT_TAG_TOP);

    window.ILAP = window.ILAP || {};
    window.ILAP.Settings = Object.freeze({
        KEYS, DEFAULTS, Q_MODES, GESTURES, BINDINGS, OFF, UNIGNORE_KEYS, SHOTS, SHOT_EMOJI, SHOT_EMOJI_WINTER, AI_LEVELS, AI_LEVEL_KEEP, AI_KEEP_KEYS,
        isOn, aiKeepOf, aiSearchHideOf, normalizeShortcut, normalizeUnignore, normalizeShot, normalizeShotEmoji, normalizeAiLevel,
        normalizeTagLevel, normalizeTagIds, MAX_TAGS, DEFAULT_TAG_IDS,
        normalizeTagTop, TAG_TOP_MAX, DEFAULT_TAG_TOP,
    });
})();
