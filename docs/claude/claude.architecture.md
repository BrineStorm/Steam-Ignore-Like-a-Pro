# Architecture & SOLID Assessment

**Naming.** In code EQ = `src/explore-queue/` = user-facing **Classic Discovery Queue** (the `/app/<id>?queue=1` pages with the Queue Helper prompt). DQ = `src/discovery-queue/` = user-facing **Discovery Queue** (the panel in Steam's queue modal). User-facing text never says "Explore Queue" or the abbreviations.

## Architecture

### Global Facade (`window.ILAP`)

`src/utils.js` initialises the namespace with what is content-script-bound:

```js
window.ILAP.getSessionID      // sessionid cookie (a CSRF token, anonymous visitors get one too, so no login check)
window.ILAP.apiIgnoreGame     // POST to Steam ignore endpoint
window.ILAP.apiUnignoreGame   // same endpoint with remove=1 (undo)
window.ILAP.saveStats         // full Last-Ignored record (count + history + name)
window.ILAP.bumpIgnoredCount  // count only, +1 (curator drain)
window.ILAP.dropIgnoredCount  // count only, −1 (confirmed rollback)
window.ILAP.SteamAuth         // login gate: header DOM check + live /account/ probe (hasLiveSession, shared with IgnoreGate)
window.ILAP.fetchIgnoredApps  // lenient userdata read (empty Set on failure)
window.ILAP.OwnIgnorePosts    // marks our own ignore POSTs so steam-activity.js skips them (Firefox)
window.ILAP.SessionStateService
window.ILAP.ResourceService
```

`src/game-name.js` adds `getGameName` (5-strategy sync extractor) and `resolveGameName` (async, DOM strategies then `SteamNet.fetchAppName`).

The rest comes from standalone modules, because more than one script world needs them and the popup and the service worker never load `utils.js`:

```js
window.ILAP.Sanitizer         // escape.js — escapeHTML + sanitizeName (all 3 worlds)
window.ILAP.Settings          // settings-schema.js — keys, defaults, normalizers (all 3 worlds)
window.ILAP.newOwnerId        // escape.js — lease/slot owner id (all 3 worlds)
window.ILAP.serialChain       // escape.js — per-context write chain under every storage module (all 3 worlds)
window.ILAP.realInput         // escape.js — real-input guard for controls in the page's DOM
window.ILAP.loadPresets       // presets.js — built-in lists (data/presets.json), read once per context
window.ILAP.aiGames / .aiKinds / .aiDemos  // presets.js — AI games less kept kinds, AI use per game, demo → game
window.ILAP.AiDisclosure      // ai-disclosure.js — disclosure word rules, page read, verdict
window.ILAP.SteamPalette      // queue-common/steam-palette.js — review-score bands for EQ rows + DQ cards
window.ILAP.StatsLogic        // stats.js — Last-Ignored shape, ±1 count transforms, history labels (all 3 worlds)
window.ILAP.SteamNet          // steam-net.js — Steam reads, classifyRefusal, ignore POST URL and result shape (content + SW)
window.ILAP.IgnoreGate        // gate.js — ignore-rate governor + stopVerdict
window.ILAP.IgnoreLog         // ignore-log.js — undo data source (chunked) + drainer log hooks
window.ILAP.MasterSwitch      // master-switch.js — master read + live follow (content)
window.ILAP.UndoService       // undo-service.js — undo-job staging
window.ILAP.Curator.*         // curator/ — Lease, Store, Cache, DoneMarks, Enumerator, EnqueueService, CuratorQueueDrainer
window.ILAP.Surface           // surface.js — surface-mode helper
window.ILAP.showToast         // toast.js — shared push card
window.ILAP.t / .i18n         // i18n.js — UI strings + live language switch
window.ILAP_Icons             // ui/icons.js — SVG glyphs shared by UI files (content + popup)
```

The composition roots (each module's `main.js`, `curator/drainer-host.js`, `ui/popup_main.js`, `src/background.js`) read the facade and hand the automators, drainer, controllers and popup panels their collaborators as adapter objects. Known places that reach the facade or DOM themselves:

- `IgnoreGate` resolves its session check from the facade (`SteamAuth.hasLiveSession`). The SW swaps it via `IgnoreGate.configure({ hasSession })`.
- `DiscoveryQueueAutomator` (`discovery-queue/logic.js`) reads the modal through the static `SlideScanner` and `document.querySelector`. Its unit spec fakes the DOM.
- `creators.js`, `manual-ignore/bundle.js` and `curator/enumerate.js` (with `opts` for its spec) read Steam through `IgnoreGate` and `SteamNet` on the facade. Each is a thin helper around one request.
- Shared UI helpers stay module reads (`t`, the escaper, `ILAP_Icons`, `ILAP_Tabs`, `PopupSelect`), as do `ignored-total.js`, `steam-activity.js` and the logic-free panes `popup_history.js`, `popup_settings.js`, `popup_ai.js`.
- The 1.4.x page parts (`manual-ignore/list-frame.js`, `manual-ignore/pack-button.js`, `ai-search.js`, `undo-page.js`) are their own composition roots. The logic and a `boot()` that reads the facade sit in one file. `undo-page.js` reads `ILAP.Widget` at click time, since `widget/main.js` loads after it.
- `IgnoreManager` (`manual-ignore/ignore-manager.js`) queries the page in `refreshBadgesForGame` and `refreshAll`. Its marks are three injected models in `manual-ignore/marks.js` (`BadgeMarks`, `TintMarks`, `BundleMarks`).

A dependency whose absence would switch off a safety check or a record is required and checked at construction (the drainer's dependencies, the queue automators' `gate` and collaborators, the DQ review palette, `IgnoreManager`'s login gate and hooks, the popup panels). A wiring mistake throws. Unit specs supply inert stand-ins.

### Three script worlds

The **content script**, the **popup document** (`ui/popup.html`) and the **Chromium MV3 service worker** (`src/background.js`) cannot share a module graph. Pure helpers, the settings schema and Steam reads have one definition in a file each world loads (`escape.js`, `settings-schema.js`, `stats.js`, `steam-net.js`, `queue-common/steam-palette.js`). The `chrome.storage` plumbing and the ignore POST stay duplicated beside their consumers. The rule is stated at the storage shim in `src/curator/store.js`, and `src/steam-net.js` records the one call that stays per-world.

### Module Pattern

Every file is wrapped in an IIFE:

```js
(function() { 'use strict'; /* ... */ })();
```

### DI Assembly

Each module's `main.js` builds the object graph (adapters, service instances) and passes it into constructors. Business logic classes never `new` their own dependencies. The undo applet gets its `UndoService` from `popup_main.js`.

See [`claude.storage-keys.md`](./claude.storage-keys.md) for the storage keys.

---

## SOLID Assessment

- **SRP.** Pure logic is split from I/O (`StatsLogic` / `StatsManager`), and each host is a separate file from what it hosts (`curator/drainer-host.js`, `manual-ignore/main.js` over `ignore-manager.js`, `popup_queue.js` over `popup_queue_rows.js`).
- **OCP.** Strategy tables take new cases as new entries. Examples are name extraction (`NameExtractionStrategyProvider`), `CONTAINER_STRATEGIES`, `DecisionEngine.strategies`, the drainer's per-job-type policy table (`policiesFor`, with `_drainJob` shared by all types), `jobViews` and the history's `SOURCES` / `JOB_ENTRIES`.
- **LSP / ISP.** Strategies share one signature, adapters are minimal (`{ ignore }`, `{ fetchIgnored }`) and checked with `typeof` at construction. EQ settings come through `QueueSettings` in its own terms, and `popup_main.js` hands each panel only what it names (`pick`). The drainer takes the whole `Store` (known exception).
- **DIP.** The three automators, the drainer, the DQ controller and the popup panels receive adapters. The exceptions are listed above.
