# Storage Keys Reference

Area `local` is `chrome.storage.local`. Area `session` is the Steam page's own `sessionStorage`, which the page can write, so its values are untrusted. Settings keys and their defaults live in `Settings.KEYS` (`src/settings-schema.js`). Writes go through the per-context serialized chain (`serialChain`). Across contexts there is no CAS, and the races that leaves (one lost write at worst) are accepted.

## Stats

- **`ilap_ignored_count`** (local). Ignores this extension performed and did not roll back. +1 per confirmed ignore POST that put a game on the list (MI at drain time, EQ, DQ, curator drain via `bumpCount`). −1 per confirmed `remove=1` in the drainer's undo branch (`dropCount`), floored at 0 because pre-install ignores were never counted. A dedupe skip, region-lock skip, refusal or MI change of reason leaves it alone. Popup headline `#count-link`.
- **`ilap_ignored_total`** (local). `{ total, tallyAt, ts }`. `total` is the `rgIgnoredApps` size from a userdata read, `tallyAt` is `ilap_ignored_count` at that write. Written by every drain pass (`recordTotal`, tab and SW) and by `src/ignored-total.js` on a stale store page load with the master on. An empty read is written only after the session is confirmed (an undo job, or a fresh `probeLogin`). No write from a read within 15 s of `IgnoreGate.lastSlotAt`, because userdata lags a fresh POST. The `#count-tip` hover tip shows `StatsLogic.displayTotal` = `total + (count − tallyAt)`. The popup reads it on the light queue path. Kept per profile, so an account switch shows the old number until the next read.
- **`ilap_ignored_total_poll`** (local). Epoch ms of the last `ignored-total.js` attempt from any tab, claimed before the session check, so userdata is read at most once per 15 min per profile. With the master off the poll is skipped entirely.
- **`ilap_ignored_history`** (local). Last 20 `{ name, source, appid? }`, newest first (`StatsLogic.pushHistory`). `appid` makes an entry clickable. Named ignores only (MI, EQ, DQ, plus an uncounted MI change of reason via `historyState`). The curator drain stays out because it has no names and would flush the list. A queue job that runs to its end adds one entry with its `jobId` (`StatsLogic.jobEntry` / `jobState`, deduped by `jobId`). Shapes are `{ source:'Curator', curatorId?, filter }`, `{ name: presetKey, source:'Built-in List', presetKey }`, `{ source:'Bundle', bundle? }` and `{ name:'undo', source:'Undo', scope? }`. Rollbacks leave it as is. What can be undone is in the ignore log.
- **`ilap_last_ignored_name`** (local). Most recent name, written by the same paths as the history.

## Settings and bindings

- **`ilap_master_enabled`** (local). Global on/off. Off has four parts.
  - It stops acting. `IgnoreGate.stopVerdict()` returns `'disabled'`, so every ignore source is refused a slot. `src/background.js` clears its retry alarm and waits for this key's next write. MI gestures and the badge-click rollback go inert, and no curator job can be staged.
  - It removes what it drew. MI badges and veils (`IgnoreManager.hideBadges`, `refreshAll` gated). The EQ toast, outline and micro-badge (`ActionUI.clearVisuals`), which equals leaving the queue page, so re-enabling resumes only on a fresh `?queue=` entry. The DQ panel, unmounted and later re-mounted on fresh defaults (`_teardown` clears `skipPositive`, since *Keep High Score* is panel-lifetime state). The curator page button. The last two follow the key through `MasterSwitch.watch` (`src/master-switch.js`).
  - It keeps all state. The toggle writes this key only. Jobs, cursors and the MI session map stay, and `onChanged` on this key kicks the drainer and SW on re-enable.
  - It never locks the user out. The widget, its header master toggle, the surface switch, `Ctrl+Alt+Shift+I` and the IGNORE QUEUE applet stay live (Remove works, Pause/Resume is disabled). `ui/popup_main.js` (`applyMasterInert`, `applyMasterDim`) dims each child of `#ui-wrapper` not marked `data-master-exempt`, because a filter on the wrapper could not be undone inside it. `ilap_widget_pinned` goes inert.
  - EQ interplay. `ilap_q_master` resumes in place only on its `false`→`true` transition, and only on a page this key was never seen off on (`_leftByMaster`). A same-value rewrite of this key (reset, migration) vetoes nothing.
- **`ilap_shortcut_key`** (local). Default ignore binding. All three binding keys share one vocabulary, `swipeRight`, `swipeLeft`, `zigzag` (the circle), `ctrlKey`, `shiftKey`, `altKey`, `off`. Old values go through `normalizeShortcut`.
- **`ilap_platform_key`** (local). Already-Played binding, same vocabulary.
- **`ilap_unignore_key`** (local). Solo un-ignore binding, default `zigzag`, no legacy shim. An unknown value falls back to the default (content script clamps to `ManualIgnore.UNIGNORE_KEYS`, the popup to its `<option>` list). The popup disables a value another select took (`syncSelectors`, `tests/popup/settings.spec.js`). `EventParser.parseClick` and `SwipeGestureDetector._fire` resolve first match, ignore bindings first, and the zigzag before the swipe because its legs pass the swipe threshold. The zigzag is classified on X only, so both circle directions and a flat zigzag fire. `off` drops the gesture only. A click on the IGNORED badge, either button, always un-ignores (two listeners in `manual-ignore/main.js`, gated by the master only), hence the label `shortcut_off_badge_only`. Every locale's `shortcut_zigzag` names the circle alone.
- **`ilap_mask_enabled`** (local). Blur over covers of badged capsules. On unless `false` (`ConfigService` seeds `maskEnabled: true`, the popup reads `!== false`). `BadgeRenderer` blurs the cover or lays a `.ilap-blur-backdrop` veil. In a tag page's top carousel it also blurs the trailer (`MarkDom.trailerOf`). Applied live via `syncMasks()`.
- **`ilap_gesture_trail`** (local). Show gesture trail, on unless `false`. An ignore leaves a glowing bar cut at the capsule edge (red, blue for Already Played), an un-ignore a green arc or a ">" (`GestureTrail`, `manual-ignore/shot.js`). Nothing under reduced motion. Read live as `ConfigService.trailEnabled`.
- **`ilap_snow`** (local). Snow, off unless `true`. Toggled by the blue snowflake after the panel title. On, snow falls over the fill of the panel and its drawers (`ui/snow.js`, `#ilap-shell[data-snow]`), and the Queue Helper window (`#ilap-toast`), still under reduced motion, the widget launcher wears a snow cap (the host's `data-ilap-snow`), and every swipe head on store pages is a snowflake (`html[data-ilap-snow]`, `styles.css`).
- **`ilap_dlc_follow`** (local). "Auto-ignore DLCs along with the base game", on unless `false`. A game the extension ignores takes its DLCs from `data/dlc.json` along (`src/dlc.js`). List jobs stage `'<dlc>><game>'` entries after the game. A swipe, shot, bundle game or Queue Helper queues them once the game's ignore succeeds. A rollback takes them off again. The drainer sends a DLC only where its game went and skips it (reason `parent`) when the game is ignored blue or skipped. A game with more than 50 DLCs, or a full gesture job, gets a `dlc` / `dlcundo` job, at most 10 per direction (`Store.DLC_JOBS_MAX`). Past that its DLCs stay as they are. No back-fill for older ignores.
- **`ilap_lang`** (local). An entry of `i18n.LANGUAGES`, absent = `en`. Read by `src/i18n.js` at boot in all three worlds, an unknown code falls back to `en`. `setLang` fires `onLangChange`, so drawn UI (curator button, DQ panel) relabels live.
- **`ilap_q_master`** (local). Classic Discovery Queue (EQ) enable, the "Classic Discovery Queue" switch and the Queue Helper's *Disable*. Off stops automation and removes the toast but keeps the outline and micro-badge, because `run()` skips an already processed card and could never repaint them. The DQ modal panel follows `ilap_master_enabled` only.
- **`ilap_q_next`** (local). Auto-advance after ignore.
- **`ilap_q_mode`** (local). `"bad"` or `"all"`.

## Rate gate (`src/gate.js`)

- **`ilap_ignore_gate`** (local). Last reserved slot timestamp. Every ignore source calls `reserve()` first, such as the drainer (all job types, tab or SW), EQ and the DQ click (which makes Steam's page send the POST). Gap 650 ms (floor 350), so about 1.5 POST/s per profile across tabs.
  - `reserve()` gives no slot with the master off or without a live session. The `sessionid` cookie is only a precondition because anonymous visitors get it too. `SteamAuth` decides, trusting a signed-in header, otherwise one `/account/` probe cached 60 s (the SW always probes). Both checks repeat after the wait.
  - A slot further ahead than `MAX_AHEAD` (30 s + `PENALTY_MAX`) is clock skew and is clamped to now.
  - Options `{ foreground }` (EQ, DQ) and `{ gesture }` (`mi`, `miundo`), see the keys below.
  - The drainer calls `stopVerdict()` before a pass, so a stopped extension spends no userdata GET. The drainer's own dedupe GET is unpaced. `MIN_PASS_GAP_MS` (2 s, `curator/drainer.js`) spaces passes that reached the network. Kicks inside the gap get one trailing re-kick (SW alarm as backup).
  - `paceRead()` gives curator page reads (`curator/enumerate.js`) and Tags reads a slot in the same stream, honours the penalty and escalates it on a 429.
  - `src/steam-activity.js` watches resource timing (`PerformanceObserver`) for Steam's own ignore POSTs (XHR to `/ignorerecommendation/`, the calendar's fetch to `/ignorerecommendation`) and calls `noteNativeIgnore(status)`, which moves the slot up to now. Firefox shows our own content-script POSTs there too, so `utils.js` marks them (`ILAP.OwnIgnorePosts`, 250 ms slack, 15 s TTL) and the watcher skips them. A DQ click's page POST is counted on purpose.
- **`ilap_ignore_gate_penalty`** (local). `{ until, level }` from `IgnoreGate.reportRateLimited()` on a 429. `SteamAPI.ignore` resolves `{ ok, rateLimited, retryAfterMs, status }`, where `status` 0 means the request never completed (the drainer's 400 classifier reads it). The drainer ends its pass without burning `fails`, EQ stalls. `reserve()` folds `until` into the next slot, and a source that already has a slot still fires it (accepted). Backoff 5 s doubling to 5 min (`PENALTY_BASE`, `PENALTY_MAX`), honours a numeric `Retry-After` up to the cap, escalates while each 429 comes within 60 s (`PENALTY_DECAY`) of the previous end. An `until` beyond `PENALTY_MAX` is ignored as skew. A native 429 gets the plain backoff.
- **`ilap_ignore_gate_post`** (local). Epoch ms of the last slot an ignore POST took (`reserve`, `noteNativeIgnore`). `lastSlotAt` reads only this key, so paced reads do not move the total poll. Absent = 0.
- **`ilap_ignore_foreground_at`** (local). Last reservation by a visible source (EQ, DQ). A background reservation gets `reason:'yield'` while it is younger than `YIELD_MS` (2.5 s). A priority split inside the same budget. A swipe is background work, though the drainer picks `mi` first.
- **`ilap_user_active_at`** (local). Last user input on a store page (`IgnoreGate.noteUserActivity()` from `steam-activity.js`, at page load and on trusted `pointerdown` / `keydown` outside elements with an `ilap-` id or class), throttled to one write per 5 s. Within `ACTIVE_WINDOW_MS` (30 s) a background non-gesture reservation is spaced `ACTIVE_GAP` (3 s). A future stamp counts as none. Not written with the master off. Not a drainer kick key.

## Queue helpers (DQ and EQ)

- **`ilap_dq_active`** (local). `{ ownerId: expiresAt }` (`Discovery.Registry`, `discovery-queue/registry.js`), TTL 8 s, heartbeat 3 s. At most 2 DQ automators per profile, a UX bound (the gate bounds the rate). Two racing tabs may briefly make 3, and a throttled background tab may let its slot expire while it runs. Both accepted.
- **`ilap_queue_active`** (session). EQ active intent.
- **`ilap_queue_nav_token`** (session). 15 s navigation token.
- **`ilap_queue_active_appid`** (session). The appid of the intent (`NavigationGuard`). Tells a reload of the queue page (intent kept) from a jump to another `?queue=` page without a token (reset and re-prompt).
- **`ilap_queue_run`** (session). Run id from `RunLedger.open()` on a real Run click. The four session keys are cleared together by `resetState`.
- **`ilap_queue_runs`** (local). `{ [runId]: openedAt }` (`RunLedger`, `src/explore-queue/utils.js`). The session intent continues a run only while its id is listed here. Every stop and the leave watchdog close the id, ids older than 24 h are dropped on write.
- **`ilap_automation_ack`** (local). `true` once the one-time automation notice (`queue-common/automation-notice.js`) is accepted on a first DQ Start or EQ Run. Cancel writes nothing.

## Manual Ignore

- **`ilap_session_map_v2`** (session). The tab's badges, `BadgeMarks` (`manual-ignore/marks.js`), `[[appid, reason, ts?, auto?], …]`. `ts` is the swipe time a cancel compares with the MI entry's first-queued `ts` (old rows without it fall through to a real rollback). `auto` 1 = the AI switch queued it (crossed-out AI mark, `.ilap-ignored-auto`, `.ilap-ai-tag-ignored`), 2 = the Tags switch, anything else = none.
- **`ilap_press_menu_hint`** (local). `true` once the one-time card explained the cancelled context menu on covers (macOS, Linux open it at press, `App._hintMenuAtPress`).

## AI and Tags tabs

- **`ilap_ai_level`** (local). `Settings.AI_LEVELS` 0–4 (Off, Low, Medium, High, Max). Absent or unknown reads as Low (`normalizeAiLevel`), Off is stored as 0. Covers the AI games of `data/presets.json` → `ai` less the games the keep boxes keep.
  - Low flags the capsule with a `ds_flag` layer inside the element Steam flags IN LIBRARY on, so Steam's rules place and hide it. Height 14 % of the capsule (18–34 px), colour per level via `<html data-ilap-ai-level>`, label from `aikeep` (translation, in game). On the game page it adds a note (`manual-ignore/ai-page.js`).
  - Medium also blurs (`ilap-ai-blur` or `data-ilap-ai-blur`, independent of `ilap_mask_enabled`), including the tag page carousel trailer.
  - High also queues the game into the `mi` job as `auto` and shoots it (`ilap_ai_shot`) once the shot area is in view and its images loaded. Owned, wishlisted, ignored, refused (`ilap_ai_refused`) and spared (`ilap_ai_spared`) games are only blurred. On High only spared games show the flag. On a Classic Discovery Queue page only the strip under the game counts, on `/explore/` nothing. The Queue Helper on High ignores its game whatever its reviews when the page shows a non-empty AI disclosure or a list names it, less kept games (`AiVerdict` in `src/explore-queue/utils.js`, `src/ai-disclosure.js`).
  - Max is High plus the built-in AI lists, queued one at a time by `src/ai-max.js` (done marks `ilap_preset_done_<key>`) while `ilap_ai_max_drain` is on.
  - Written with the keep boxes by the apply button, on trusted input. Lowering the level leaves queued and ignored games.
- **`ilap_ai_keep_translation`**, **`ilap_ai_keep_ingame`**, **`ilap_ai_keep_removed`** (local). Keep games out of the AI lists that use AI only for translation (`aikeep.translation`), have live AI in the game (`aikeep.ingame`), or had the disclosure removed (`airemoved`). On only if `=== true`. The `removed` switch reads "Keep ignoring…", so it shows ticked while its key is not `true` (`popup_ai.js` `tickOf`). It shows at High and Max only. Applying a level under them clears a stored `true`, and `src/migrate.js` clears one left there on update. Trusted input only.
- **`ilap_ai_max_drain`** (local). Max pane switch, on unless `false`. Off, Max drops the jobs it queued and acts as High.
- **`ilap_ai_max_parked`** (local). AI list keys rolled back since Max was applied (`DoneMarks.unmarkPresets`). Max skips them. Cleared when the level drops below Max.
- **`ilap_ai_shot`** (local). One of `Settings.SHOTS`, `emoji`, `swipe`, `ai` (default), `tomato`, `random`. `random` deals from a shuffled bag, no style twice in a row, and deals the emoji the same way. Unknown values, `67` among them, read as the default (`normalizeShot`).
- **`ilap_ai_shot_count`** (local). Shots across pages and tabs. Every 67th shot is the 67 stamp (`shot.js` `shoot`). Written per shot by `main.js` `_countShot`. A two-tab race only moves the next 67.
- **`ilap_ai_shot_emoji`** (local). One of `Settings.SHOT_EMOJI` (20, thumbs down first and default), picked in `popup_ai.js` `_pickEmoji`, which also sets `ilap_ai_shot` to `emoji`. `normalizeShotEmoji`.
- **`ilap_ai_shot_anim`** (local). On unless `false`. Off, a queued game gets its badge and mark at once and is still queued.
- **`ilap_ai_note_collapsed`** (local). `true` folds the game-page AI note on every game page to a flag on the header image (`manual-ignore/ai-page.js`).
- **`ilap_ai_search_hide`** (local). Read through `Settings.aiSearchHideOf`, as the user set it, else on at High and Max. Applying High or Max writes `null`, so the box is on. Hides AI games from the results of `/search/`, less those the keep boxes spare and the rows Steam marks as owned, wishlisted or in the cart, with the demos of owned and wishlisted games (`src/ai-search.js`). Works at every level, Off included. Not shown in the popup.
- **`ilap_ai_search_collapsed`** (local). `true` folds the search page's AI block.
- **`ilap_ai_search_seen`** (local). `true` after the first click or key in the search page's AI block. Until then its "Hide AI games" box pulses at the levels under High.
- **`ilap_ai_spared`** (local). Appid strings the user un-ignored by hand on a badge (badge click or solo gesture, once taken). The AI and Tags switches never shoot them again, the Queue Helper ignores them only for their reviews, and on High they are the only flagged games. Undo-applet rollbacks do not write here. Written by `main.js` `spare`, no cap.
- **`ilap_ai_refused`** (local). `{ <appid>: { ts, why } }`, games High queued and Steam refused. `'unavailable'` (region) is kept 30 days, `'failed'` a day. Written by the drainer in any host (`MI_POLICY.onDropped` → `DoneMarks.markAiRefused`), read on each scan (`DoneMarks.aiRefusedNow`). Expired entries go on each write, cap 500 (`AI_REFUSED_MAX`). A dropped auto entry shows no card.
- **`ilap_tag_level`** (local). `Settings.AI_LEVELS` 0–3 (`normalizeTagLevel`, absent or Max reads as Low). Works like the AI level through a second `AiBrowse` (`manual-ignore/main.js`). The flag shows the tag name (`data-kind="tag:<id>"`, `<html data-ilap-tag-level>`), High shoots the crossed-out tag (`shot: 'tag'`) and badges `badge_ignored_tag`. A game counts when a picked tag, or one the account excludes (`rgExcludedTags` via `fetchIgnoredAppsStrict` → `excludedTags`), is among its first `ilap_tag_top` tags (`manual-ignore/tag-games.js`, one paced GetItems per 100 games). A game in both tabs goes to the higher level, the AI tab on a tie. Stored by `#tags-level-ok` on trusted input. A level left unconfirmed is dropped when the tab shuts.
- **`ilap_tag_ids`** (local). Picked tag ids in pick order, unique, at most 5 (`MAX_TAGS`, `normalizeTagIds`). Ids missing from `data/steam-tags.json` (`src/tag-catalog.js`) are dropped on read. Absent = none.
- **`ilap_tag_shot_anim`** (local). On unless `false`, usable on High only. The shot is always the crossed-out tag.
- **`ilap_tag_top`** (local). 1–5 (`normalizeTagTop`). Above 5 reads as 5, anything else as 3. Pages read 5 tags per game, so a new depth needs no new read. Locked while the Tags level is Off.
- **`ilap_tag_excluded`** (local). Tag ids the account excludes in Steam's store preferences, written by a store page's read (Tags Low and up, signed in) only on change. The tab greys them (`.tags-have`, `aria-disabled`, tip `tags_have`) and never picks them.

## Ignore queue and drainer

- **`ilap_curator_queue`** (local). The job array, user-owned fields only, written only via `Store.mutateQueue`. See [The job queue](#the-job-queue).
- **`ilap_curator_appids_<jobId>`** (local). Games of a curator, preset, undo or DLC job (an undo job up to 20000, about 200 KB), kept outside the record because every queue write reaches every `onChanged` listener. Written in the same `set` as the record, only while the job exists, never changed after, removed with the job. A record whose list is gone is dropped by the drainer with nothing sent. Gesture and bundle jobs (and jobs from older builds) keep `appids` in the record. Read through `Store.getList(job)` and `Store.listLength(job)`.
- **`ilap_curator_cursor_<jobId>`** (local). Drainer-owned progress, single writer = lease holder, removed with the job. `Store.setCursor` refuses once the job is gone, so a cursor cannot leak. For reused ids (`job_mi`, `job_mi_undo`, `job_creator`) and undo passes the drainer re-reads the queue before writing, since a leaked cursor would start the next job past its end. A new job of a reused id writes cursor 0 with its record and is told apart by `addedAt` (`Store.sameJob`). Dedupe runs write it fast, so the popup throttles progress render to 1 s.
- **`ilap_curator_skipped_<jobId>`** (local). Count of appids skipped as region-locked (400, then an appdetails probe finds no store object). Shown in the job row.
- **`ilap_curator_wishlisted_<jobId>`** (local). Count skipped because wishlisted (`rgWishlist` from the pass's userdata read), curator and preset jobs. Shares the ⚠ tooltip.
- **`ilap_curator_owned_<jobId>`** (local). Count of a curator, preset or bundle job's games in the library (`rgOwnedApps`), neither ignored nor wishlisted. Counted over the whole job each pass (`_countOwned`), written only on change (`Store.setOwned`). Those games are skipped with no POST. Tooltip line under the ⚠ or a pending job's clock.
- **`ilap_curator_lock_<curatorId>`** (local). Drain lease `{ owner, jobId, expiresAt }` (`curator/lease.js`). A curator's two jobs (one per review type) share it. A live lease is the UI's "running" signal for its `jobId` (no `jobId` = older build, all jobs of that curator). Undo uses `ilap_curator_lock_undo`.
- **`ilap_curator_cache`** (local). Per-curator enumeration cache (`curator/cache.js`, TTL 7 d, LRU 10). Only a run that covered the whole list is stored. A partial run (failed part-way, page ceiling, zero rows parsed while the server reports some) serves the job at hand only.
- **`ilap_curator_pulse`** (local). Timestamp when a job finishes. The widget blinks once.
- **`ilap_ignored_bundles`** (local). `{ '<bundle|sub>_<id>': { ts, appids, ignored, partial? } }`, cap 300, written when a bundle job finishes (`DoneMarks.markBundleDone`, tab or SW). `ignored` = `{ <appid>: reason }`, the games on Steam's list at the finish (the last pass's read plus this job's log entries, `bundleIgnored` in the drainer). MI tabs badge matching `/bundle/` and `/sub/` capsules and every `/app/` link of an `ignored` game that Steam does not grey (`IgnoreManager.setBundleMarks`). A game's badge un-ignores it like a swipe's. A gesture on a marked bundle does nothing, its badge click opens the bundle. A rollback of a listed appid takes it out of `appids` and `ignored` and sets `partial`, which badges no capsule, and drops the mark once `ignored` is empty (`UNDO_POLICY.onLanded` → `unmarkBundlesWith`). A bundle that overflowed into the `mi` job gets no mark.
- **`ilap_preset_done_<key>`** (local). The `rev` (`data/presets.json`) a built-in list had when its job drained to its end, written by the drainer only (`DoneMarks.markPresetDone`). The menu greys the list while it equals the shipped rev. An AI list's rev gets a tag per keep box ticked at queue time (`+t`, `+l`, `+r`, in that order) and counts as done only for the boxes ticked now (`aiDoneRevs`). Cleared by a rollback of any of its games through `DoneMarks.unmarkPresets` with the curatorIds `IgnoreLog.markUndone` returns. An un-ignore on Steam's own page leaves it. A base rev other than the shipped one shows a blue dot (`DoneMarks.presetMarks`).
- **`ilap_preset_auto_<key>`** (local). `true` while the list's ⟳ auto-update is on (`DoneMarks.setAuto`). `PresetRun.feedAuto` (`src/preset-run.js`) queues a due list (never run, or done at another rev) while the queue has only gesture jobs, one list at a time. Called by the drainer's afterFinished, each host's boot, the popup and the SW on queue or master changes. Cleared by `unmarkPresets`. An auto list lights no folder or lists-button dot.
- **`ilap_lists_seen_<scope>`** (local). `key@baseRev` marks of updated lists seen (`DoneMarks.seenMark`). Scope `tab` is the lists button (dot until the drawer shows them, `ListPanes._see`, `_showBtnDot`). Scopes `ai`, `bad`, `drm`, `eula` are the folders. Each write replaces the scope's set (`DoneMarks.markListsSeen`). A list's own dot ignores it. Both surfaces redraw on change (`ListPanes.knowsSeen`).
- **`ilap_list_names`** (local). `{ <curatorId>: { name, ts } }`, cap 500 (`LIST_NAMES_MAX`), from `DoneMarks.noteListName` at staging or from a game page that fetched a missing name (curator `og:title`, bundle `GetItems`). Read by `src/manual-ignore/list-frame.js`, which draws the red IGNORED frame on a game page's Ignore button when Steam shows the game ignored, with the source and day in its tooltip. Since the last rollback, the source is a list's log entry, else a finished list that skipped the game as already ignored (`ilap_preset_done_<key>` at the shipped rev less keep-tag games, or `ilap_ignored_bundles`), else an `auto` shot. Hand, EQ or DQ ignores alone give no frame.
- **`ilap_creators`** (local). `{ ignored: { <clanid>: name }, followed: [clanid], ts, tried? }`, a mirror of `rgCreatorsIgnored` / `rgCreatorsFollowed` (`src/creators.js`). `ignored-total.js` syncs it from the same userdata read and fetches up to 5 missing names per sync (`NAMES_PER_SYNC`) from `/curator/<id>/` `og:title`. A failed name goes into `tried` and is retried after a day. A successful creator POST notes its change (`Creators.note`). The UI reads `Creators.effective` (mirror plus waiting job entries). A followed creator gets a locked pill and its gesture is refused.

### Ignore log

- **`ilap_ignore_log_index`** + **`ilap_ignore_log_c<seq>`** (local). The undo data source (`window.ILAP.IgnoreLog`). Index `{ first, last }` names the live chunks, each chunk 100 entries, the log is the chunks oldest to newest. Cap 20000, retired a whole chunk at a time (19901–20000 entries). An append writes only the tail chunk and `markUndone` only the chunks it touches, to keep `onChanged` payloads small. Read through `IgnoreLog.getLog()`, test keys with `IgnoreLog.isLogKey(k)`. The drainer hooks (`drainerHooks`) keep an in-memory copy that foreign writes invalidate.
  - Entry `{ appid, name?, ts, source: mi|eq|dq|curator, curatorId?, auto?, undoneAt?, skipped? }`. `auto: true` is an AI-tab shot, `auto: 'tag'` a Tags shot. An MI entry from a bundle overflow has the bundle's `curatorId`.
  - Written beside `saveStats` by the MI, EQ and DQ adapters, and per confirmed curator ignore (appid only). An MI change of reason is not logged, so no undo covers it.
  - Undo uses our `ts` because `rgIgnoredApps` has no dates. Rolled-back entries get `undoneAt` and stay, inverse-dedupe skips too. `lastUndoneForCurator` warns on a re-stage within 48 h.
  - `skipped` marks an appid a drain stepped over without ignoring. `'unavailable'` = region-locked, `'failed'` = lost every retry (the only durable trace of `MAX_FAILS`). `'blue'` = a preset run left a Played Elsewhere game (`PRESET_REMOVAL_POLICY`). `'dedupe'` = a curator, bundle or swipe job found a list's game already ignored (`onDeduped`). `PresetRun.removalsOf` heeds `'blue'` and `'dedupe'`, so later runs keep the game, and a newer `'dedupe'` stops a queued removal job. Undo jobs never write `skipped`, so a failed rollback stays retryable.

### Pulses

- **`ilap_unignored`** (local). `{ appids: [...], ts, reason }` (`Store.signalUnignored`). Every MI tab clears the IGNORED badge, session-map row and Steam flag tint (`untintSteamFlag`) of those appids it marked itself.
  - `'undo'` after each confirmed `remove=1` of an undo drain (the only reason that marks Steam's `ds_ignored` grey stale), and when a solo gesture cancels a queued swipe. The pulse reaches other tabs whose badges persist in `sessionStorage`.
  - `'failed'` when a deferred MI POST is dropped for good. Raises the `mi_ignore_failed` card once per burst.
  - `'removed'` when an MI job is removed with undrained entries, the whole tail in one write, silent. `removeJob` reads the cursor after the queue write.
- **`ilap_undo_failed`** (local). `{ ts, reason }` (`Store.signalUndoFailed`). `'failed'` means an undo `remove=1` was permanently refused or ran out of retries, and any store tab shows one throttled `undo_failed` card (the MI content script listens). `'removed'` means the user removed a `miundo` job, silent. No appid, so every pending mark in the tab clears. With no tab open the notice is lost (deliberate).
- **`ilap_creator_failed`** (local). `{ ts }` (`Creators.signalFailed`). Steam refused a creator POST with a live session (followed creator, the 100 limit, limited account), and the entry was dropped after one try. Store tabs show one throttled `creator_failed` card.

### Service worker (Chromium)

- **`ilap_sw_sid`** (local). Cached `sessionid` for the SW drainer, which cannot read cookies. `src/sw-handoff.js` writes it on every store page boot, change-only. The SW mirrors it in memory and clears it when `probeLogin` returns a definite `false`. Firefox does not load `sw-handoff.js`, and `src/migrate.js` removes `ilap_sw_sid` and `ilap_sw_halt` at load (top level) wherever `chrome.alarms` is absent, for profiles from builds before 1.3.0.
- **`ilap_sw_halt`** (local). SW circuit breaker, set after 2 consecutive failed ignore POSTs (429s and region-lock 400s excluded), below `MAX_FAILS` (3), so no appid is burned. Typical causes are a stale sid or a missing `Steam_Language` cookie. While set the SW gate refuses every slot. Cleared by the drainer boot on any store page (which re-caches the sid, popup hint `queue_sw_halt`) and by the hourly retry alarm while work is queued. Tab drainers ignore it.
- `ilap_sw_drain` is the SW alarm's name, no storage key.

## Surface and widget

- **`ilap_surface_mode`** (local). `'widget'` (default, on-page shadow-DOM widget) or `'popup'` (toolbar popup `ui/popup.html`). It decides only where the UI lives. The queue drains in the SW either way, so switching and staging work with a busy queue. In widget mode the toolbar stub shows aggregate progress and the `ilap_sw_halt` hint. In popup mode the widget parks to a ghost chevron. The Steam client (CEF) forces widget via `Surface.resolve(stored, navigator.userAgent)` without rewriting the key. `Ctrl+Alt+Shift+I` on a store page writes `'widget'`. `src/migrate.js` (background context, swapped out in `--test` builds) writes `'widget'` on install and `'popup'` on an update with the key absent. A popup→widget flip while signed out shows a 10 s `.ilap-push` with `widget_login_required` inside the widget's shadow root.
- **`ilap_widget_expanded_ts`** (local). 0 or absent = collapsed to the chevron, >0 = expanded with the last-activity time (bumped on clicks, throttled 5 s). Any tab's 60 s idle timer collapses it, an open panel re-bumps.
- **`ilap_widget_pinned`** (local). `true` keeps the launcher out. Inert while the master is off (`.ilap-pin.disabled`).
- **`ilap_intro_glow`** (local). Armed by `src/migrate.js` on a fresh install. The chevron shows the blue rim (`.restored`) and a gold halo (`.gold`) for 10 s once a minute. Set `false` by the first chevron click anywhere, never re-armed. Suppressed on the popup-mode ghost chevron.
- **`ilap_update_glow`** (local). Armed by `src/migrate.js` only with the absent-key → `'popup'` update. The next `popup.html` bootstrap plays a 5 s gold wash (`#popup-root.update-glow`) and sets it `false`, a stub render too.
- **`ilap_news_seen`** (local). `{ gear, ai }`, the release up to which each menu was opened (`src/news.js`). A menu whose `News.MENUS[m].since` is newer or missing shows blue dots (`ui/popup_news.js`, the chevron in `src/widget/main.js`, the toolbar icon via `src/news-badge.js` in popup mode). `src/migrate.js` writes all menus seen on install and `{}` on an update with the key absent. Absent = no dots, so `--test` builds show none unless seeded.
- **`ilap_popup_tab`** (local). `ai`, `tags` or `''` (`ui/popup_tabs.js`). Older values restore as none. Outside `Settings.KEYS`, shared by both surfaces.
- **`ilap_lists_folder`** (local). `ai`, `bad`, `drm`, `eula` or `''` (`ui/popup_presets.js` `_setFolder`). Unknown reads as none. Outside `Settings.KEYS`, shared by both surfaces.

## Dead keys

- `ilap_ignore_log`. The single-array log of older builds, migrated lazily by the first `IgnoreLog` access in any world and removed. It replaces any chunks found beside it.
- `ilap_dq_open`, `ilap_mi_open`. Old settings fold state, removed by `src/migrate.js` on update.
- `ilap_sale_reward`. The answer of the sale-reward check that 1.4.2 removed, removed by `src/migrate.js` on update.
- `ilap_settings_open`. Replaced by `ilap_popup_tab`, unread, may linger.
- `ilap_preset_seen_<key>`. 1.4.0 list-dot dismissals, unread, left in place.

## The job queue

`ilap_curator_queue` in detail.

### Types

Every job's `type` is one of `Store.JOB_TYPE`. Read it through `Store.jobType()`, because a curator job staged before the field existed has none and reads as `curator`. `Store.jobTraits()` answers `undo`, `gesture` and `follower`. What each type does at POST, success and drop is one policy table in `curator/drainer.js` (`policiesFor`).

| Type | Record | Count | Filled by |
|------|--------|-------|-----------|
| `curator` | `curatorId`, `filter`, `total` and the list under `ilap_curator_appids_<id>` once resolved, `status` (enumerating / pending / paused) | under the cap | the curator page button (`EnqueueService`) |
| `preset` | `curatorId:'preset_<key>'` (keys its lease), `presetKey` (a key of `data/presets.json` → `rev`), `presetRev`, the list under `ilap_curator_appids_<id>`, `removals` with `snapshotTs`, `byMax` when Max queued it, `status` | under the cap, one per list | the built-in lists menu (`Store.stagePreset`, `ui/popup_presets.js`), drained with the curator policy |
| `undo` | `curatorId:'undo'`, a static log snapshot under `ilap_curator_appids_<id>`, `snapshotTs`, `scope` (`{ n }` or `{ n, unit:'h'\|'d' }`) | at most one, under the cap | the undo droplist (`UndoService`) |
| `mi` | id `job_mi`, `curatorId:'mi'`, `appids` + `meta[appid] = {name, reason, ts?, cancelled?, bundle?, auto?, dlcOf?, since?}` | one, outside the cap, `MI_MAX` 200 pending | ignore swipes (`Store.enqueueMi`) |
| `miundo` | id `job_mi_undo`, `curatorId:'miundo'`, `appids` + `meta[appid] = {ts, name, dlcOf?}` | one, outside the cap, `MIUNDO_MAX` 200 pending | solo un-ignore gestures (`Store.enqueueMiUndo`) |
| `bundle` | `curatorId` `bundle_<id>`, `sub_<id>` or `dlcs_<game>`, `curatorName`, `appids` + `meta[appid].reason` (+ `recolor`), `pick` and `noFollow` from a page button | under the cap | a gesture on a bundle capsule, or the button on a DLC or bundle page (`Store.stageBundle`, `src/manual-ignore/pack-button.js`) |
| `creator` | id `job_creator`, `curatorId:'creator'`, clan ids as `appids` + `meta[clanid]` with name and direction | one, outside the cap, `CREATOR_MAX` 100 pending | creator pill and link gestures, the undo menu's creators (`Store.enqueueCreator`) |
| `dlc` / `dlcundo` | `curatorId` `dlc_<game>` / `dlcundo_<game>`, `curatorName`, `dlcOf`, `since`, DLCs under `ilap_curator_appids_<id>`, `snapshotTs` on `dlcundo` | one per game and direction, outside the cap | DLCs past the 50 the gesture job takes (`Store.stageDlc`, `src/dlc.js`) |

- **The cap.** `MAX_JOBS` is 3. `Store.cappedCount(queue)` counts every job but gesture and follower types, and staging compares that, so a pending swipe never costs a slot.
- **Bundle details.** `meta[appid].recolor` re-ignores a Played Elsewhere game as Not Interested (a repeated POST, uncounted and unlogged). `pick` is the page button's menu row (`src/curator/picks.js`). `noFollow` on a game's DLC job stops DLC follow. A picked job never overflows into `mi` and is refused when the cap is full. A gesture's bundle job with no free slot goes into the `mi` job instead, each `meta` marked `bundle` with the bundle's `curatorId`.
- **Unknown type** (after a downgrade). No traits. The drainer never picks it (it could be a rollback), the rest drains past it, the applet offers only Remove, and it counts under the cap.
- **Priority.** `miundo`, then `mi`, then background work (`_pickJob`). A job drains to its end unless a gesture takes over (`_preemptedBy`). A rollback takes over at once, a swipe once its oldest pending entry waited `SWIPE_WAIT_MS` (30 s) behind a curator or droplist-undo pass. Each hand-off costs two userdata GETs.
- **Direction is per job.** The drainer reads `undo` off the type for the whole pass (strict userdata read, login probe on an empty set, inverted dedupe, last intent wins), so a rollback is its own job.

### Gesture jobs

- Created on the first gesture, deleted when drained empty. A swipe badges optimistically and appends. `appids` stays a plain string array, per-entry data lives in `meta`.
- A re-swipe of a pending appid is deduped but refreshes its meta, so the queued POST matches the latest badge. It also clears a cancel mark.
- With `MI_MAX` / `MIUNDO_MAX` entries undrained, or `GESTURE_JOB_CEILING` (1000) entries in all, a gesture is a no-op and raises the job's "queue stuck" card. Drained entries stay in `appids` until the job empties.
- A batch of `auto` entries fits only half of both limits (`Store.AUTO_SHARE`), leaving room for the user's swipes. A refused batch raises no card and is retried on a later scan, 30 s on at the soonest.
- `miundo` entries keep their own gesture time in `meta[appid].ts`, so a game ignored after an earlier gesture is judged against its own un-ignore time.
- Stats and Last Ignored (`saveStats`, `log.append(source:'mi')`) are written at drain time, for `mi` only.

### Cancelling an unsent swipe

A solo un-ignore aimed at a game whose ignore is still pending marks `meta[appid].cancelled` (`Store.cancelMiEntry`) instead of queueing a rollback. It runs before the un-ignore cooldown and the login gate, since a cancel sends nothing.

- It reports a cancel only when the entry is the badge's own swipe. `meta[appid].ts` is the entry's first-queued time (kept on a cross-tab dedupe, reset when a cancelled entry is revived), and it must be at or before the swipe time the tab kept. A later entry from another tab (for example a change of reason on a greyed capsule) is marked too, but reported as not cancelled, so the tab queues a real rollback.
- It marks instead of splicing, because `appids` indices are the cursor's coordinates.
- The drainer checks the mark before taking a slot and again on the fresh record after the gate wait. A cancelled entry sends nothing and is neither logged nor counted.
- `cancelMiEntry` re-reads the cursor after the mutation and reports false if the drain got there first. The tab then queues a real rollback.
- The cursor advances only after the POST returns, so a cancel during the request is told it succeeded. After advancing, the drainer re-reads the mark and queues the un-ignore itself (`_compensateCancelled`). That ignore did happen, so it stays counted and logged.

### Undo passes

Undo jobs share the lease, handoff, cursor key, Pause/Remove and gate pacing, and POST `remove=1`. The dedupe is inverted. An appid absent from userdata is skipped and its log entries marked `undoneAt`, which makes an empty set dangerous.

- A failed strict userdata read stops the pass (job intact, retried later).
- An empty set is trusted only after a live `SteamAuth.probeLogin()`, because a signed-out read returns the same empty defaults.
- `rgIgnoredApps` lags a fresh ignore, so an appid whose newest log entry is within `USERDATA_LAG_MS` (15 s) is un-ignored anyway (`remove=1` is idempotent).
- The same lag applies the other way. An ignore entry (MI, curator) does not trust "on the list" for a game whose newest `undoneAt` is within `USERDATA_LAG_MS` of the read, and POSTs. An MI swipe there counts as a re-ignore. A rollback with no log entry is invisible to this.
- Removing a `miundo` job with entries left pulses `ilap_undo_failed` with `reason:'removed'`.
- Both rollbacks (droplist `undo`, solo `miundo`) take the game off the list whatever its reason.

### Master switch

While the master is off the applet's Pause/Resume is disabled (in `_row`, plus an `_onAction` guard), and jobs can only be removed. The master toggle never writes this key, because a whole-array rewrite from the popup would race the drainer's `removeIfDrained` in another context and could resurrect a finished job.
