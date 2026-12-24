# Directory Structure & Script Load Order

One line per file. The file's own header comment has the details. Storage keys are in [`claude.storage-keys.md`](./claude.storage-keys.md), the facade and the three script worlds in [`claude.architecture.md`](./claude.architecture.md).

## Directory Structure

```
Steam-Ignore-Like-a-Pro/
├── platform/
│   ├── chromium/manifest.json   # MV3 manifest for Chrome/Edge. The ONLY place the content-script list is written
│   └── firefox/manifest.json    # MV3 manifest for Firefox. build.js writes its content scripts from the Chromium list
├── src/
│   ├── escape.js                # ILAP.Sanitizer, newOwnerId (lease owner id), serialChain (write-chain factory), realInput (real-input guard). Pure, loaded first in all three worlds
│   ├── presets.js               # ILAP.loadPresets (data/presets.json, once per context), aiGames, aiKinds, aiDemos, aiRev / aiDoneRevs. Content script, popup, SW
│   ├── dlc.js                   # ILAP.Dlc: a game's DLCs follow its ignore and rollback (ilap_dlc_follow), from data/dlc.json. Never rejects
│   ├── preset-run.js            # ILAP.PresetRun: plan/stage a built-in list run (+, ⟳, MAX, auto-update), removals of games a list dropped, feedAuto
│   ├── ai-max.js                # ILAP.AiMax: the AI tab's MAX level feeds the built-in AI lists into the queue one at a time
│   ├── settings-schema.js       # ILAP.Settings: every settings key, default and normalizer, the AI and tag levels
│   ├── tag-catalog.js           # ILAP.TagCatalog: Steam tags for the Tags tab from data/steam-tags.json, name/search/remember
│   ├── page-tags.js             # ILAP.PageTags: a game page's tags in vote order from the inline InitAppTagModal call. Pure
│   ├── stats.js                 # ILAP.StatsLogic: the Last-Ignored record (count, 20-entry history, last name), the ignored-total snapshot, SOURCE labels
│   ├── steam-net.js             # ILAP.SteamNet: ignore POST fields and result shape, fetchWithTimeout (10 s), userdata read, login probes, appdetails/GetItems reads (a 429 is told through `opts.onRateLimited`), classifyRefusal
│   ├── ai-disclosure.js         # ILAP.AiDisclosure: word rules over a game's AI disclosure (translationOnly, liveAI), fromPage, counts. Also module.exports for build-presets.js
│   ├── toast.js                 # ILAP.showToast: the shared bottom-right push card (curator button, Manual Ignore). EQ/DQ keep their own interactive toasts
│   ├── utils.js                 # Content-script infrastructure: cookie sessionid, the tab's ignore/unignore POST, userdata readers, SteamAuth (login gate), StatsManager
│   ├── creators.js              # ILAP.Creators: creator (developer/publisher) ignore mirror ilap_creators and the store-tab reads behind it
│   ├── ignored-total.js         # Re-reads Steam's ignore-list size into ilap_ignored_total when stale (15 min) while nothing drains
│   ├── game-name.js             # ILAP.getGameName / resolveGameName: a game's name from the DOM, appdetails as the async last resort
│   ├── sw-handoff.js            # Caches the cookie sessionid into ilap_sw_sid and clears ilap_sw_halt for the SW drain. Chromium only
│   ├── queue-opener.js          # SW part: a click on a queued card (toast.js) opens the toolbar popup with the ignore queue out (ilap_open_queue). Chromium only
│   ├── master-switch.js         # ILAP.MasterSwitch.watch: ilap_master_enabled read once, then followed live
│   ├── gate.js                  # ILAP.IgnoreGate: the shared ignore-POST rate governor (slots, 429 penalty, stop verdicts, foreground yield, paceRead)
│   ├── steam-activity.js        # Tells IgnoreGate about the user's activity and Steam's own ignore POSTs on a store page. Content script only
│   ├── ignore-log.js            # ILAP.IgnoreLog: chunked, timestamped log of every extension ignore (cap 20000), the undo data source
│   ├── undo-service.js          # ILAP.UndoService: stages an undo job from a log snapshot (count or time scope)
│   ├── undo-page.js             # The popup's ⟲ button and droplist (Games only) on /account/notinterested/. Boots itself
│   ├── ai-search.js             # "Narrow by AI usage" on /search/: the AI tab's slider and boxes, and the box that hides AI games. In the page's language, the panel's where we have no words. Boots itself
│   ├── surface.js               # ILAP.Surface: ilap_surface_mode (widget|popup), Steam-client UA detect, Ctrl+Alt+Shift+I escape hotkey
│   ├── i18n.js                  # ILAP.t / ILAP.i18n: every UI string (DICT per language) and the language picker's list
│   ├── news.js                  # ILAP.News: the news dots' table (bumped by hand at a release) and ilap_news_seen helpers
│   ├── news-badge.js            # Background only: the blue dot on the toolbar icon while a menu has news in popup surface mode
│   ├── background.js            # Chromium MV3 service worker: hosts a CuratorQueueDrainer that drains with no Steam tab open. Replaced by an empty background-test.js in --test builds
│   ├── migrate.js               # Profile migrations (onInstalled/onStartup surface default, news seen marks, the hidden removed-disclosure box, reap of the sessionid cache where there is no SW drain)
│   ├── queue-common/            # Shared by the two queue helpers (Discovery Queue, Classic Discovery Queue)
│   │   ├── steam-palette.js     # ILAP.SteamPalette: Steam's review-score shades, the one table both classifiers read
│   │   ├── sale-reward.js       # ILAP.SaleReward.check(): may a helper advance the queue ('allowed' | 'pending'), unreadable answers allow
│   │   └── automation-notice.js # ILAP.AutomationNotice.confirmOnce(): the one-time SSA 4.C notice before the first DQ Start / EQ Run
│   ├── manual-ignore/           # Store-page gestures, badges and the AI / Tags browsing levels
│   │   ├── config.js            # ConfigService: the MI settings, re-read on change
│   │   ├── containers.js        # Where a badge goes (ContainerStrategyProvider, first match wins), ContextScanner
│   │   ├── gestures.js          # SwipeGestureDetector, ZigzagTracker (solo un-ignore), EventParser (click/link → intent)
│   │   ├── creators-ui.js       # CreatorControl: the Ignore creator pill on a game page and the grey on ignored creators' links
│   │   ├── bundle.js            # BundleRequests (confirm by a second gesture) and fetchBundle (anonymous GetItems)
│   │   ├── pack-button.js       # The "Add to ignore queue" button on DLC and bundle store pages
│   │   ├── marks.js             # BadgeMarks (ilap_session_map_v2 in sessionStorage, read as untrusted), TintMarks, BundleMarks
│   │   ├── tag-games.js         # TagLookup: which games on a page have a picked tag among their top tags
│   │   ├── shot.js              # ShotCounter, ShotAnimator (the shot before a browsing badge), GestureTrail
│   │   ├── ai-browse.js         # AiBrowse: flags, blurs and (High) queues AI games on a store page. wireAiBrowsing, AiSpared
│   │   ├── ai-page.js           # AiPageNote: the AI note on an AI game's own page
│   │   ├── mark-dom.js          # MarkDom: helpers the capsule marks share (fade, sizing, blur)
│   │   ├── ai-marks.js          # AiMarks: the AI flag inside Steam's own capsule-flag element, the cover blur
│   │   ├── ui.js                # BadgeRenderer (the IGNORED badge), SteamFlagTint, FloatTip, DuplicateDetector
│   │   ├── ignore-manager.js    # IgnoreManager: what a gesture does on a store page (login-gated, tints Steam-greyed capsules)
│   │   ├── list-frame.js        # ListFrame: the red IGNORED frame on the page of a game a list ignored. Boots itself
│   │   └── main.js              # App: the store page's composition root
│   ├── discovery-queue/         # The Discovery Queue modal helper
│   │   ├── logic.js             # SlideScanner, DiscoveryQueueAutomator (gate slot per ignore, sale-reward check per advance)
│   │   ├── ui.js                # The panel inside Steam's modal (styles itself)
│   │   ├── registry.js          # ILAP.Discovery.Registry: cross-tab cap of 2 running automators (ilap_dq_active lease)
│   │   └── main.js              # DiscoveryQueueController + boot (composition root)
│   ├── explore-queue/           # The Classic Discovery Queue helper (/app/ pages reached through /explore/)
│   │   ├── utils.js             # QueueContext, ReviewAnalyzer, DecisionEngine, AiVerdict, TagVerdict, NavigationGuard, QueueSettings, RunLedger
│   │   ├── ui.js                # ActionUI (toast, badges)
│   │   ├── automator.js         # ExploreAutomator (state machine)
│   │   └── main.js              # DI wiring + MutationObserver bootstrap
│   ├── curator/                 # The ignore queue: staging, storage and the drainer
│   │   ├── filters.js           # ILAP_Filters: curator filter vocabulary, colours, curatorIdFromPath
│   │   ├── enumerate.js         # Curator results_html parser + paged ajax enumerator
│   │   ├── lease.js             # ILAP.Curator.Lease: per-job lease lock (ilap_curator_lock_<id>), also the "running" signal
│   │   ├── cache.js             # ILAP.Curator.Cache: enumerated curator pages (ilap_curator_cache, TTL 7 d, LRU 10)
│   │   ├── store.js             # ILAP.Curator.Store: queue CRUD through mutateQueue, job types, gesture/bundle/list staging, per-job keys, pulses
│   │   ├── picks.js             # ILAP.Curator.Picks: the page buttons' rows and a picked job's name
│   │   ├── done-marks.js        # ILAP.Curator.DoneMarks: finished lists and bundles, the lists' blue "updated" dot and seen marks
│   │   ├── enqueue-service.js   # ILAP.Curator.EnqueueService: headless stage/resolve, adoptOrphans
│   │   ├── button-style.js      # ILAP.Curator.ButtonStyle: the curator button's stylesheet
│   │   ├── menu.js              # ILAP.Curator.createButtonMenu: the button's filter menu
│   │   ├── main.js              # The curator-page "Add to ignore queue" button (login-gated)
│   │   ├── drainer.js           # CuratorQueueDrainer: drains every job type, hosted by each store tab and by the SW
│   │   └── drainer-host.js      # The tab's drainer (ILAP.Curator.drainer) and the storage listener that wakes it
│   └── widget/
│       └── main.js              # On-page shadow-DOM widget host: launcher, chevron collapse, pin, ghost-chevron park in popup mode
├── ui/
│   ├── popup.html               # The toolbar popup page
│   ├── popup.css                # Popup and widget styles
│   ├── icons.js                 # ILAP_Icons: SVG glyphs used by more than one UI file
│   ├── popup_markup.js          # ILAP_PopupMarkup: the shared panel body markup
│   ├── icon-spin.js             # ILAP_IconSpin: turns the app icon (header, launcher, stub) while the ignore queue has work
│   ├── snow.js                  # ILAP_Snow: the snowflake button after the title, snow on the panel background, html[data-ilap-snow] for the swipe heads, the holiday wheel (name, greeting, thanks) in the title
│   ├── popup_main.js            # ILAP_Popup.init: the panel's composition root, stats, storage routing, popup-window surface routing
│   ├── popup_settings.js        # ILAP_Settings: the settings screen and language grid. Also ILAP.PopupSelect (styled droplist)
│   ├── popup_tabs.js            # ILAP_Tabs: the tab line, its drop-down panel, the settings screen slide, resize/fold motion helpers
│   ├── popup_news.js            # ILAP_News: paints the news dots, marks a menu seen
│   ├── popup_presets.js         # ILAP_Presets: the built-in lists drawer (folders, counts, +, ⟳, blue dots)
│   ├── popup_ai.js              # ILAP_AiLevel (the level slider, also src/ai-search.js's) and ILAP_AiTab: the AI tab (keep boxes, MAX switch)
│   ├── popup_tags.js            # ILAP_TagsTab: the Tags tab (level, tag search, chips)
│   ├── popup_queue_rows.js      # ILAP_QueueRows: what a job's strip says, no DOM
│   ├── popup_queue.js           # ILAP_Queue: the ignore queue window
│   ├── popup_undo.js            # ILAP_Undo: the ⟲ button and its droplist
│   └── popup_history.js         # ILAP_History: the Recent history box and list
├── styles/styles.css            # Manual Ignore page marks only (the IGNORED badge and its tooltip)
├── _locales/<lang>/messages.json # extName (Firefox, max 50), extNameChrome (Chromium, max 75), extDescription for the manifests. UI strings live in src/i18n.js
├── assets/                      # icons/ (manifest icons, icon-spin.webp turn strip), badges/ (store badges for README), demo GIFs for README
├── data/
│   ├── presets.json             # Built-in lists, generated by scripts/build-presets.js. web_accessible on store pages
│   ├── dlc.json                 # { <game>: [dlc appid] }, generated by scripts/build-presets.js. web_accessible
│   └── steam-tags.json          # Steam tag ids and names per panel language, generated by scripts/build-steam-tags.js. web_accessible
├── scripts/
│   ├── build-presets.js         # results.jsonl (store-page scan) + --verdicts + --list → data/presets.json and data/dlc.json
│   └── build-steam-tags.js      # Steam's populartags per language → data/steam-tags.json (--from <dir> reads saved files)
├── build.js                     # Per-platform dist/ + store zips, PLATFORM_EXCLUDES, --test build
├── eslint.config.js, playwright.config.js, package.json
└── tests/                       # Playwright. *.unit.spec.js run in Node, LIVE specs use the signed-in test account
    ├── auth.setup.spec.js       # Manual Steam login, saves cookies to ~/.playwright-states/steam.json (outside repo)
    ├── global-setup.js          # Snapshots the account's ignored appids before the suite
    ├── global-teardown.js       # Un-ignores only the diff against that snapshot, capped at MAX_CLEANUP
    ├── _cleanup.js              # The snapshot/diff and the remove=1 call both use
    ├── _extension.js            # getExtensionId, storage read/write/clear, popupUrl
    ├── _fixtures.js             # Persistent-context fixtures (Chromium loads an MV3 extension only there), `scale` option
    ├── _firefox.js              # Installs the add-on over the Remote Debugging Protocol with a pinned UUID
    ├── _progress-reporter.js    # Appends test-results/run.log per finished test, so a cut-off run is visible
    ├── _steam-live.js           # Signed-in same-origin page helpers for LIVE specs (a request context reads userdata anonymously)
    ├── _steam-routes.js         # Network stubs for every path that ends in an ignore POST, routeLoginProbe, signOutElsewhere
    ├── _steam-net.js            # src/steam-net.js in a vm sandbox on Node fetch, for the canary
    ├── _search.js               # searchUrl(): a /search/ URL with a random common term
    ├── _app-pool.js             # randomAppPage(): a random real app page
    ├── _tags.js                 # A random /tags/en/<Tag> page
    ├── _palette.js              # The product's steam-palette.js through vm, so guards never retype shades
    ├── _sale-reward.js          # The product's sale-reward.js through vm with caller-supplied network and storage, a protobuf encoder
    ├── _escape.js               # src/escape.js in a unit sandbox (the storage modules take serialChain from it)
    ├── _settings-schema.js      # src/settings-schema.js in a unit sandbox
    ├── _ignore-log.js           # logFromStorage(): the chunked ignore log as one array
    ├── _curator.js              # src/curator/enumerate.js through vm for the live guards
    ├── _dlc.js                  # The list a list job stores with the DLC switch on
    ├── _pixels.js               # Colours at points read off a screenshot (range thumbs, SVG masks)
    ├── canary/
    │   └── steam-markup.spec.js  # Bare-runner canary (no extension, no login, no writes) for Steam markup anchors and the sale-reward route
    ├── cross-cutting/
    │   ├── load-order.unit.spec.js         # Both manifests agree but for FIREFOX_OMITS, providers load before readers in all three worlds, no get(null). PROVIDERS is hand-kept
    │   ├── background.unit.spec.js         # The SW drain host with the real modules in a worker-shaped sandbox
    │   ├── build-package.unit.spec.js      # The store zips build.js writes (runs a real build)
    │   ├── build-presets.unit.spec.js      # scripts/build-presets.js rules
    │   ├── store-locales.unit.spec.js      # _locales names and descriptions fit the store limits
    │   ├── migrate.unit.spec.js            # src/migrate.js
    │   ├── sw-handoff.unit.spec.js         # src/sw-handoff.js
    │   ├── sw-restart.spec.js              # Survives chrome.runtime.reload + page reload
    │   ├── gate.unit.spec.js               # IgnoreGate pacing, penalty, stop verdicts
    │   ├── steam-activity.unit.spec.js     # src/steam-activity.js
    │   ├── native-ignore.spec.js           # LIVE: Steam's own Ignore button answered 429 escalates the gate
    │   ├── fetch-timeout.unit.spec.js      # fetchWithTimeout and the userdata read shapes
    │   ├── login-probe-cache.unit.spec.js  # probeLoginCached reuse rules
    │   ├── session-id.unit.spec.js         # getSessionID picks the exact `sessionid` cookie
    │   ├── name-resolve.unit.spec.js       # resolveGameName
    │   ├── sanitize-name.unit.spec.js      # sanitizeName
    │   ├── stats-labels.unit.spec.js       # History source labels
    │   ├── stats-race.unit.spec.js         # Overlapping stats saves lose nothing
    │   ├── history-cap.spec.js             # ilap_ignored_history capped at 20
    │   ├── ignored-total.unit.spec.js      # The ignored-total snapshot and its poll
    │   ├── ignore-log.unit.spec.js         # IgnoreLog selectors and serialized writes
    │   ├── i18n.unit.spec.js               # DICT completeness, placeholders, t() fallback, language subscribers
    │   ├── settings-schema.unit.spec.js    # Settings normalizers
    │   ├── surface.unit.spec.js            # Surface helpers
    │   ├── creators.unit.spec.js           # Creator mirror transforms and page parsers
    │   ├── ai-disclosure.unit.spec.js      # AI disclosure word rules on real disclosures
    │   ├── ai-max.unit.spec.js             # MAX's list order and feed
    │   ├── preset-run.unit.spec.js         # A built-in list run and ⟳ auto-update
    │   ├── dlc.unit.spec.js                # DLCs following their game
    │   ├── news.unit.spec.js               # News.markSeen
    │   ├── toast.unit.spec.js              # The push card
    │   ├── automation-notice.unit.spec.js  # The one-time notice accepts real input only and always settles
    │   ├── sale-reward.unit.spec.js        # SaleReward.check verdicts, fail-open and caching
    │   └── progress-reporter.unit.spec.js  # run.log footer counts
    ├── explore-queue/
    │   ├── _helpers.js
    │   ├── automator.unit.spec.js        # Stop/revive discipline, one pending Next, what may re-enter run()
    │   ├── review-classify.unit.spec.js  # ReviewAnalyzer.classify (fail-safe)
    │   ├── ai-verdict.unit.spec.js       # AiVerdict
    │   ├── tag-verdict.unit.spec.js      # PageTags + TagVerdict
    │   ├── ui-contract.unit.spec.js      # The toast's controls behind the real-input guard, no lookup by document id
    │   ├── ai-high.spec.js               # AI High in a run on a rewritten page
    │   ├── tag-high.spec.js              # Tags High in a run on a rewritten page
    │   ├── start-prompt.spec.js          # Toast, notice, sale-reward lock
    │   ├── intent-and-reload.spec.js     # ACTIVE persistence, reload, nav token
    │   ├── bad-mode-ignore.spec.js       # Finds and ignores a Mixed/Negative game
    │   ├── decision-matrix.spec.js       # DecisionEngine matrix
    │   ├── disable.spec.js               # Disable button → ilap_q_master=false
    │   ├── master-off.spec.js            # Global master teardown
    │   ├── mode-live.spec.js             # Mode badge follows ilap_q_mode
    │   └── badge-position.spec.js        # IGNORED/SPARED plate layout
    ├── discovery-queue/
    │   ├── _modal.js                    # Opens the modal, reads the current card
    │   ├── automator.unit.spec.js       # Stop discipline, confirm pacing
    │   ├── controller.unit.spec.js      # _teardown resets skipPositive (Stop does not)
    │   ├── registry.unit.spec.js        # Cross-tab cap
    │   ├── ui-contract.unit.spec.js     # Panel controls refuse forged events
    │   ├── ui.spec.js                   # Panel injection, Start/Stop
    │   ├── master-off.spec.js           # Global master and ilap_q_master
    │   ├── sale-reward-account.spec.js  # LIVE: the cached answer names the page's account
    │   ├── keep-high-score.spec.js      # LIVE: the checkbox spares the well-reviewed
    │   ├── palette.spec.js              # LIVE: the modal's review shades
    │   └── markup.spec.js               # LIVE, one real ignore: the modal markup the automator reads
    ├── manual-ignore/
    │   ├── _helpers.js
    │   ├── swipe-gesture.spec.js            # Swipes, greyed capsules, gesture trail
    │   ├── shortcut-key.spec.js             # Ctrl+Click
    │   ├── solo-unignore.spec.js            # Zigzag un-ignore and the badge click
    │   ├── bindings.unit.spec.js            # Which action a click/swipe/circle resolves to
    │   ├── zigzag.unit.spec.js              # ZigzagTracker
    │   ├── containers.spec.js               # Badge placement per surface
    │   ├── container-fallback.unit.spec.js  # Badge anchor on tall sale capsules
    │   ├── tag-page.spec.js                 # /tags/en/<Tag> sale pages
    │   ├── persistence.spec.js              # Reload restores badges from ilap_session_map_v2
    │   ├── marks.unit.spec.js               # BadgeMarks / TintMarks / BundleMarks
    │   ├── badge-renderer.unit.spec.js      # BadgeRenderer on a fake DOM
    │   ├── blur-pick.unit.spec.js           # Which element gets blurred
    │   ├── master-off.spec.js               # Global master strips and restores every mark
    │   ├── master-gate.unit.spec.js         # IgnoreManager gates and greyed-capsule tints
    │   ├── logged-out.spec.js               # Signed out does nothing
    │   ├── session-ends-elsewhere.spec.js   # Sign-out in another window
    │   ├── queue-full.spec.js               # A swipe past MI_MAX is refused with a card
    │   ├── dropped-ignore.spec.js           # A POST refused for good drops its badge with a card
    │   ├── popup-history.spec.js            # Stats reach the popup
    │   ├── creators.spec.js                 # Creator ignore E2E
    │   ├── creators-ui.unit.spec.js         # CreatorControl.request
    │   ├── bundle.unit.spec.js              # Bundle intents and fetchBundle
    │   ├── pack-button.spec.js              # LIVE (POSTs faked): the DLC/bundle page button
    │   ├── pack-button.unit.spec.js         # What a pick stages, fetchAppDlcs
    │   ├── shot.unit.spec.js                # ShotAnimator
    │   ├── ai-browse.unit.spec.js           # AiBrowse
    │   ├── ai-browse.spec.js                # Browsing level E2E on our own page on the store origin
    │   ├── ai-marks.unit.spec.js            # AiMarks scan cost
    │   ├── ai-search.spec.js                # The search page's AI block on our own page at /search/
    │   ├── ai-search.unit.spec.js           # isAiRow, gameOfDemo and SearchBlock's dependencies
    │   ├── ai-flag.spec.js                  # The AI flag in Steam's flag geometry
    │   ├── ai-page.spec.js                  # The AI note on a game page
    │   ├── ai-page.unit.spec.js             # AiPageNote.verdict
    │   ├── tag-browse.spec.js               # Tags level E2E
    │   ├── tag-games.unit.spec.js           # TagLookup, fetchTopTags, TagCatalog
    │   ├── page-tags.spec.js                # Tinted tag ovals on a game page
    │   ├── list-frame.spec.js               # The red IGNORED frame on a list-ignored game's page
    │   └── list-frame.unit.spec.js          # Which list the frame names
    ├── popup/
    │   ├── popup-main.spec.js       # Master toggle, counters, history, XSS, live update
    │   ├── settings.spec.js         # Settings screen and selects, master-off inert
    │   ├── language.spec.js         # Language pick and relabel
    │   ├── tabs.spec.js             # The tab line
    │   ├── ai-tab.spec.js           # AI tab
    │   ├── tags-tab.spec.js         # Tags tab
    │   ├── presets.spec.js          # Built-in lists drawer
    │   ├── list-revs.unit.spec.js   # A list's rev and done state as the AI boxes move
    │   ├── queue.spec.js            # Queue window strips and actions
    │   ├── queue-rows.unit.spec.js  # What a strip says
    │   ├── undo.spec.js             # Undo applet
    │   ├── news-dot.spec.js         # News dots
    │   ├── surface-stub.spec.js     # Popup window routing by surface mode
    │   ├── tooltips.spec.js         # Own tooltips inside the panel in every locale
    │   ├── a11y.spec.js             # accessibility checks (WCAG 2.0 AA)
    │   ├── motion.spec.js           # Every show/hide animates, none with reduced motion
    │   └── popup-height.spec.js     # The 600px toolbar popup budget in every locale
    ├── curator/
    │   ├── _helpers.js                   # interceptIgnoreApi, routeUserdata, queue/log readers
    │   ├── _store-vocab.js               # store.js's job-type vocabulary for stub stores
    │   ├── store.unit.spec.js            # Cache, lease, queue RMW, setOwned
    │   ├── enumerate.unit.spec.js        # Curator parser and enumerator
    │   ├── enqueue-service.unit.spec.js  # Staging and resolve outcomes
    │   ├── undo-service.unit.spec.js     # Undo staging
    │   ├── button-menu.unit.spec.js      # The curator menu's rows
    │   ├── drainer.unit.spec.js          # Drainer lease, undo, change of reason, library guard, pass gap
    │   ├── drain.spec.js                 # Drainer E2E (stubbed)
    │   ├── enqueue.spec.js               # LIVE: the curator-page button
    │   ├── undo-page.spec.js             # LIVE: the ⟲ button on Steam's ignored products page
    │   ├── menu-width.spec.js            # LIVE: every menu row fits MENU_W in all 24 languages
    │   ├── drain-live.spec.js            # LIVE: a region-locked POST 400s and appdetails says success:false
    │   └── sw-live.spec.js               # LIVE: the shipping SW drains with no Steam tab open
    ├── slow-machine/
    │   └── slow-machine.spec.js  # `npm run test:slow`, Chromium only, CPU slowed 6x
    └── widget/
        ├── login-lock.spec.js      # Locked launcher when signed out
        ├── collapse.spec.js        # Chevron collapse, idle auto-stash
        ├── pin.spec.js             # Pin badge
        ├── first-open.spec.js      # The first open never shows bare markup
        ├── keyboard.spec.js        # The widget's buttons by keyboard
        ├── queue-window.spec.js    # The queue window in the widget
        ├── master-off.spec.js      # Master off keeps the panel usable
        ├── scrollbars.spec.js      # No scrollbar flashes, every language and scaling
        ├── reduced-motion.spec.js  # prefers-reduced-motion
        ├── forged-input.spec.js    # Page-script clicks move nothing
        └── surface-mode.spec.js    # Popup mode parks the widget, the escape hotkey unparks
```

## Cross-file contracts

- **One definition per shared rule.** `settings-schema.js` is the only place a settings key or default is spelled. A stored switch becomes a real boolean at the reader that fetches it (`ConfigReader._updateInternal`, `master-switch.js`, the popup's `_applyValues`), with no hand-rolled `!== false`. `stats.js` defines the Last-Ignored record for both worlds that write it (`utils.js` StatsManager and `background.js`). `steam-net.js` has the Steam reads for the content script and the SW.
- **Per-world on purpose.** The ignore/unignore POST and the `chrome.storage` plumbing are duplicated in each world (see the headers of `steam-net.js` and `curator/store.js`). The popup never fetches Steam.
- **One write chain per record.** Storage read-modify-writes (stats, queue, gate, ignore log, DQ registry) run on a chain from `ILAP.serialChain()` in `escape.js`. All writers of one record share one chain in a world (the three stats writers in `utils.js`, likewise in `background.js`). A second chain would lose steps where the writers overlap. Across contexts there is no CAS.
- **Login is not the sessionid cookie.** Steam gives anonymous visitors a `sessionid` too. Every ignore-side gate asks `SteamAuth.hasLiveSession` (store header when signed in, else the cached `/account/` probe). `gate.js` asks `stopVerdict` outside its claim chain because it can cost a round trip, and tells 'offline' apart from 'no-session'.
- **Userdata lags a POST by ~15 s** (`SteamNet.USERDATA_LAG_MS`). The drainer and `ignored-total.js` wait it out. A userdata read with no ignores, wishlist or library while the 7-day total snapshot says there are ignores counts as no read (`StatsLogic.looksAnonymous` / `contradictsTotal`). A signed-out read must never become a total of 0.
- **A 400 on the ignore POST is a per-appid region lock** (`classifyRefusal`, checked against appdetails `success:false`). The drainer skips it in one attempt, and in the SW before the halt counter sees it.
- **SW drain (Chromium only).** `sw-handoff.js` caches `ilap_sw_sid` from every store page, writing only on change so the worker is not woken for nothing. `background.js` refuses gate waits over 20 s (the worker would die mid-sleep) and resumes from the `ilap_sw_drain` alarm (≥60 s). Two consecutive failed POSTs set `ilap_sw_halt` before `MAX_FAILS` can burn an appid. Any store-page visit re-arms. Only a master-off stop parks the alarm, since that is the only stop whose cure is a storage write the worker hears.
- **Firefox drains from the content script.** Its background is `news.js`, `news-badge.js`, `migrate.js`. `build.js` `PLATFORM_EXCLUDES.firefox` drops `src/background.js`, `src/sw-handoff.js` and `src/queue-opener.js` from the package and from Firefox's content scripts. `migrate.js` reaps a stale `ilap_sw_sid` / `ilap_sw_halt` where `chrome.alarms` is absent.
- **Review shades are sets.** `steam-palette.js` lists each band's current shade first and older ones behind it, so a rollback still classifies. Live guards and the canary accept only the current shade. A drifted private copy once made Keep High Score ignore nothing for a release.
- **SSA 4.C.** DQ Start, every DQ advance and EQ auto-advance refuse while `SaleReward.check()` says 'pending'. An unreadable answer allows.
- **Popup storage reads are by name.** Never `chrome.storage.local.get(null)`, because the ignore log and curator cache are most of storage. `load-order.unit.spec.js` enforces it.
- **Styles have one owner.** `styles/styles.css` has only the Manual Ignore page marks. The DQ panel styles itself from `discovery-queue/ui.js` (a second copy in styles.css once drifted), the curator button from `curator/button-style.js`.

## Script Load Order

### Content scripts (`platform/chromium/manifest.json`)

`build.js` (`manifestFor`) writes this list into the Firefox manifest less `PLATFORM_EXCLUDES.firefox`, so a new script is added in one place. Both match `https://store.steampowered.com/*` and exclude `https://store.steampowered.com/marketingmessages/*` (the Steam client's special-offers window, where the widget used to appear). `tests/cross-cutting/load-order.unit.spec.js` checks that every provider loads before the first module that reads it at load time. A module that reads another only inside a function after boot does not constrain the order. Notes give the reason a file sits where it does.

```
 1. src/escape.js                       first in all three worlds
 2. src/presets.js
 3. src/ai-disclosure.js                early, because Manual Ignore's App may boot before the rest of the list runs and reads it at construction
 4. src/settings-schema.js              before every module that reads a setting at load time
 5. src/news.js
 6. src/tag-catalog.js
 7. src/page-tags.js
 8. src/queue-common/steam-palette.js   before discovery-queue/logic.js and explore-queue/utils.js, which read it at load
 9. src/stats.js                        before utils.js
10. src/steam-net.js                    before utils.js, which re-exports its reads
11. src/utils.js                        ILAP facade services, SteamAuth, OwnIgnorePosts
12. src/game-name.js                    after utils.js and steam-net.js
13. src/master-switch.js                before discovery-queue/main.js and curator/main.js
14. src/gate.js                         its default session seam reads getSessionID + SteamAuth from utils.js (the SW injects its own via IgnoreGate.configure())
15. src/creators.js                     after gate.js (paceRead), before ignored-total.js and drainer-host.js
16. src/steam-activity.js               needs IgnoreGate, OwnIgnorePosts, MasterSwitch
17. src/ignored-total.js                needs SteamAuth, IgnoreGate.lastSlotAt, Settings
18. src/ignore-log.js                   before every module that ignores
19. src/surface.js
20. src/i18n.js
21. src/toast.js
22. src/queue-common/sale-reward.js
23. src/queue-common/automation-notice.js   needs i18n.js + escape.js
24. src/curator/lease.js                before store.js
25. src/curator/store.js                before manual-ignore/, whose adapters it backs
26. src/curator/picks.js
27. src/dlc.js                          after store.js (followerItem, enqueueFollowers, stageDlc)
28. src/curator/done-marks.js           after store.js (QUEUE_KEY, PRESET_ID_PREFIX)
29. src/preset-run.js                   after done-marks.js and presets.js
30. src/ai-max.js                       after preset-run.js
31. src/sw-handoff.js                   CHROMIUM ONLY (FIREFOX_OMITS). Needs getSessionID and store.js's key names
32. src/manual-ignore/config.js
33. src/manual-ignore/containers.js
34. src/manual-ignore/gestures.js
35. src/manual-ignore/mark-dom.js       read at load by ai-marks.js and ui.js
36. src/manual-ignore/ai-marks.js
37. src/manual-ignore/ui.js
38. src/manual-ignore/bundle.js
39. src/manual-ignore/creators-ui.js    after gestures.js (creatorPath, CREATOR_LINK)
40. src/manual-ignore/marks.js
41. src/manual-ignore/shot.js
42. src/manual-ignore/ai-browse.js
43. src/manual-ignore/tag-games.js
44. src/manual-ignore/ai-page.js
45. src/manual-ignore/ignore-manager.js
46. src/manual-ignore/main.js          builds App from everything above
47. src/discovery-queue/ui.js           before logic.js. Neither reads the other at load, main.js wires both
48. src/discovery-queue/registry.js
49. src/discovery-queue/logic.js
50. src/discovery-queue/main.js
51. src/explore-queue/utils.js
52. src/explore-queue/ui.js
53. src/explore-queue/automator.js
54. src/explore-queue/main.js
55. ui/icons.js                         before curator/main.js and ui/popup_*
56. src/curator/filters.js
57. src/curator/enumerate.js
58. src/curator/cache.js
59. src/curator/enqueue-service.js
60. src/curator/button-style.js         read at load by curator/main.js
61. src/curator/menu.js                 called at load by curator/main.js
62. src/curator/main.js
63. src/manual-ignore/pack-button.js    after curator/main.js (Store, DoneMarks, ButtonStyle, createButtonMenu, Picks, fetchBundle, Dlc)
64. src/curator/drainer.js
65. src/curator/drainer-host.js         needs utils.js, gate.js, ignore-log.js, creators.js
66. src/undo-service.js                 needs Store + IgnoreLog
67. ui/popup_markup.js
68. ui/popup_settings.js
69. ui/popup_tabs.js
70. ui/popup_news.js
71. ui/popup_presets.js                 before popup_queue.js, which names list jobs through it
72. ui/popup_ai.js
73. ui/popup_tags.js
74. ui/popup_queue_rows.js
75. ui/popup_queue.js
76. ui/popup_undo.js
77. ui/popup_history.js
78. ui/icon-spin.js
79. ui/snow.js
80. ui/popup_main.js
81. src/widget/main.js
82. src/manual-ignore/list-frame.js     builds explore-queue/ui.js's ActionUI and reads popup_presets.js's list names
83. src/undo-page.js                    cuts popup_markup.js's undo nodes and runs popup_undo.js's ILAP_Undo
84. src/ai-search.js                    last, because it builds popup_ai.js's ILAP_AiLevel and shows tips through manual-ignore/ui.js's pageTips
    css: styles/styles.css
```

### Popup (`ui/popup.html`)

`escape.js`, `presets.js`, `settings-schema.js`, `news.js`, `tag-catalog.js`, `stats.js` (key names only, writes nothing), `surface.js`, `i18n.js`, `ignore-log.js`, `curator/filters.js`, `curator/lease.js`, `curator/store.js`, `curator/picks.js`, `dlc.js`, `curator/done-marks.js`, `preset-run.js`, `ai-max.js`, `creators.js`, `undo-service.js`, then `icons.js`, the `popup_*` files, `icon-spin.js` and `snow.js` in the content-script order above. No `steam-net.js`, since the popup never fetches Steam.

### Chromium service worker (`src/background.js` `importScripts`)

`escape.js`, `settings-schema.js`, `stats.js`, `steam-net.js`, `news.js`, `news-badge.js`, `migrate.js`, `gate.js`, `ignore-log.js`, `curator/lease.js`, `curator/store.js`, `dlc.js`, `curator/done-marks.js`, `curator/drainer.js`, `presets.js`, `preset-run.js`, `ai-max.js`, `queue-opener.js`. It shims `window` to `self` first and loads no `utils.js`, so it brings its own sessionid, ignore POST, stats writes and gate seam.

### Firefox background

`src/news.js`, `src/news-badge.js`, `src/migrate.js` (event page, no drain).
