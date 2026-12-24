// SPDX-License-Identifier: GPL-3.0-or-later
(function() {
    'use strict';

    // Curator storage model.
    //  - Job queue (`ilap_curator_queue`): user-owned fields only (filter,
    //    status, a gesture or bundle job's list), every write through `mutateQueue`.
    //  - Job lists (`ilap_curator_appids_<jobId>`): the games of a curator,
    //    built-in list or undo job, kept out of the queue record (getList).
    //  - Drain progress: a cursor and three skip counts per job, each in its own key
    //    that only the lease holder (curator/lease.js) writes.
    //  - Cross-tab pulses: completed / un-ignored / undo-failed.
    // What a finished job leaves behind (a built-in list done, a bundle badged)
    // is curator/done-marks.js, what a curator's pages gave is curator/cache.js.
    // Keeping the drainer's frequent writes out of the queue array is what makes
    // cross-tab last-writer-wins harmless: a drain can never clobber a pause or
    // remove, and a queue write can never lose a cursor advance.

    window.ILAP = window.ILAP || {};
    window.ILAP.Curator = window.ILAP.Curator || {};

    const QUEUE_KEY = 'ilap_curator_queue';
    const CURSOR_PREFIX = 'ilap_curator_cursor_';
    const SKIPPED_PREFIX = 'ilap_curator_skipped_';
    const WISHLISTED_PREFIX = 'ilap_curator_wishlisted_';
    const OWNED_PREFIX = 'ilap_curator_owned_';
    const LIST_PREFIX = 'ilap_curator_appids_';
    const PULSE_KEY = 'ilap_curator_pulse';
    // Games whose marks every Manual-Ignore tab drops (see signalUnignored).
    const UNIGNORE_PULSE_KEY = 'ilap_unignored';
    // A rollback that will never land. No appid: nothing on the page is wrong.
    const UNDO_FAILED_KEY = 'ilap_undo_failed';
    // The service-worker drain (src/background.js): the sessionid a store page
    // caches for it, and the flag it sets after repeated failed POSTs.
    const SW_SID_KEY = 'ilap_sw_sid';
    const SW_HALT_KEY = 'ilap_sw_halt';
    // A built-in list's job names it `preset_<key>` in place of a curator id.
    const PRESET_ID_PREFIX = 'preset_';

    // Curator, built-in list and bundle jobs plus at most one undo job; the
    // gesture jobs sit outside it.
    const MAX_JOBS = 3;

    // Job types and the traits the rest of the code asks about:
    //   undo     — POSTs remove=1 under the undo pass policy (strict userdata,
    //              inverted dedupe, "last user intent wins");
    //   gesture  — auto-filled by a live gesture: drains first, has no curator;
    //   follower — a game's DLCs following its ignore or rollback (src/dlc.js),
    //              too many for the gesture jobs: outside MAX_JOBS.
    // A preset job is a built-in list (data/presets.json), drained like a curator's.
    // A bundle job is a store bundle or package staged by a gesture on its capsule.
    // A creator job is Steam's own creator ignore: its entries are clan ids, not
    // appids, each with the direction the user asked for.
    const JOB_TYPE = Object.freeze({
        CURATOR: 'curator', PRESET: 'preset', BUNDLE: 'bundle', UNDO: 'undo', MI: 'mi', MIUNDO: 'miundo',
        CREATOR: 'creator', DLC: 'dlc', DLCUNDO: 'dlcundo'
    });
    const JOB_TRAITS = Object.freeze({
        [JOB_TYPE.CURATOR]: Object.freeze({ undo: false, gesture: false }),
        [JOB_TYPE.PRESET]: Object.freeze({ undo: false, gesture: false }),
        [JOB_TYPE.BUNDLE]: Object.freeze({ undo: false, gesture: false }),
        [JOB_TYPE.UNDO]: Object.freeze({ undo: true, gesture: false }),
        [JOB_TYPE.MI]: Object.freeze({ undo: false, gesture: true }),
        [JOB_TYPE.MIUNDO]: Object.freeze({ undo: true, gesture: true }),
        [JOB_TYPE.CREATOR]: Object.freeze({ undo: false, gesture: true }),
        [JOB_TYPE.DLC]: Object.freeze({ undo: false, gesture: false, follower: true }),
        [JOB_TYPE.DLCUNDO]: Object.freeze({ undo: true, gesture: false, follower: true }),
    });
    // A job with no `type` predates the field and is a curator job. A type this
    // build does not know (after a downgrade) has no traits: it could be a
    // rollback, so callers must not drain it as an ignore.
    const jobType = (job) => (job && job.type) || JOB_TYPE.CURATOR;
    const jobTraits = (job) => JOB_TRAITS[jobType(job)] || null;
    // The jobs MAX_JOBS counts. A type this build does not know counts: it
    // could be either kind.
    const cappedCount = (queue) => queue.filter(j => {
        const traits = jobTraits(j);
        return !(traits && (traits.gesture || traits.follower));
    }).length;
    // A queue the ⟳ auto-update may add to: no job in it but gesture ones
    // still running. A paused gesture job is the user saying wait (task 43).
    const idleQueue = (queue) => queue.every((j) => {
        const traits = jobTraits(j);
        return !!traits && traits.gesture && j.status !== 'paused';
    });

    // A job's list of games. Gesture and bundle jobs keep it in the record as
    // `appids`, beside the per-entry `meta`. Curator, built-in list and undo
    // jobs keep it under LIST_PREFIX + id, written with the record and never
    // changed, and `total` is its length. Such a list runs to 20000 games, and
    // the drainer reads the queue on every step. A record of an older build
    // keeps any list in `appids`.
    const listLength = (job) => (Array.isArray(job.appids) ? job.appids.length : (job.total || 0));
    // A stored list is never empty: every stager refuses an empty one.
    const hasList = (job) => Array.isArray(job.appids) || job.total > 0;
    // The same job, and not another one made later under its id: the gesture
    // jobs reuse theirs (MI_JOB_ID and the others), and a record made anew has
    // a later `addedAt`.
    const sameJob = (a, b) => !!a && !!b && a.id === b.id && a.addedAt === b.addedAt;

    // A DLC that follows its game in a stored list (src/dlc.js inline) is the
    // entry '<dlc>><game>'. A built-in list's game that a later release dropped
    // comes off the user's list in the same job, as the entry '-<appid>' (or
    // '-<dlc>><game>'), ahead of the list's own games (stagePreset). itemOf reads
    // any entry as { appid, dlcOf, removal }, dlcOf null for a plain one.
    const FOLLOWER_SEP = '>';
    const REMOVAL_MARK = '-';
    const followerItem = (dlc, game) => String(dlc) + FOLLOWER_SEP + String(game);
    const removalItem = (item) => REMOVAL_MARK + String(item);
    function itemOf(item) {
        let s = String(item);
        const removal = s.startsWith(REMOVAL_MARK);
        if (removal) s = s.slice(REMOVAL_MARK.length);
        const at = s.indexOf(FOLLOWER_SEP);
        return at === -1 ? { appid: s, dlcOf: null, removal } : { appid: s.slice(0, at), dlcOf: s.slice(at + 1), removal };
    }

    // The Manual-Ignore job: a swipe enqueues here and the drainer POSTs through
    // the rate gate. One at a time, auto-created and auto-removed; may exceed
    // MAX_JOBS. A swipe is refused while MI_MAX entries wait undrained.
    const MI_ID = 'mi';
    const MI_JOB_ID = 'job_mi';
    const MI_MAX = 200;
    // Drained entries stay in a gesture job until it empties (`appids` indices
    // are the cursor's coordinates), and every gesture rewrites the whole queue
    // record. This bounds a job that never empties, whatever has drained.
    const GESTURE_JOB_CEILING = 1000;
    // The games the AI browsing switch queues (enqueueMiMany, all `auto`) share
    // that job with the user's swipes and may take half of it: a scroll through
    // an AI-heavy page while the queue waits (a 429 penalty, a halted route)
    // must not leave a swipe refused.
    const AUTO_SHARE = 2;

    // The solo un-ignore job: the same machinery, a separate job, because the
    // direction is a property of the whole pass (see JOB_TRAITS.undo), not of
    // one entry.
    const MIUNDO_ID = 'miundo';
    const MIUNDO_JOB_ID = 'job_mi_undo';
    const MIUNDO_MAX = 200;

    // The creator job: the same machinery again, one entry per clan id. Steam
    // keeps at most 100 ignored curators and creators, so a job past that many
    // waiting would only be refused.
    const CREATOR_ID = 'creator';
    const CREATOR_JOB_ID = 'job_creator';
    const CREATOR_MAX = 100;

    // A game's DLCs past what the gesture job takes get a job of their own
    // (stageDlc), outside MAX_JOBS. While the AI tab's HIGH fills the gesture
    // job, that is every game it shoots, so the jobs of a direction stop here
    // and the DLCs past it are left as they are.
    const DLC_JOBS_MAX = 10;

    // --- chrome.storage.local wrappers --------------------------------------
    // Duplicated on purpose. TWENTY-ONE copies, and this is the list — a reader who
    // finds one that is not here has found a drift, not a discovery:
    //   gate.js, curator/lease.js, this file, curator/done-marks.js, curator/cache.js,
    //   discovery-queue/registry.js, ignore-log.js, background.js, creators.js,
    //   queue-common/sale-reward.js, queue-common/automation-notice.js,
    //   manual-ignore/list-frame.js, preset-run.js, ai-max.js, ui/popup_ai.js (save),
    //   and inline in explore-queue/utils.js (QueueSettings, RunLedger), dlc.js
    //   (enabled), manual-ignore/ai-browse.js (AiSpared), manual-ignore/main.js
    //   (the Tags tab's read), utils.js (the stored total) and explore-queue/main.js
    //   (byHandAdapter).
    // popup.html does not load utils.js, and a shared shim would be a new
    // cross-world file for a few stable lines. Pure helpers go to escape.js and
    // Steam reads to steam-net.js instead of being copied.
    // NOT one of them: utils.js StatsManager, which calls chrome.storage with raw
    // callbacks precisely so it CAN check lastError and the context id — a throw
    // inside a storage callback there would strand a promise in a serialChain and
    // wedge every later stats write in the page, which is a different failure with
    // a different cost from the one below.
    //
    // None of these copies guards the invalidated-extension-context case (an
    // update swaps every script while a store page keeps running the old one,
    // and its chrome.storage calls throw from then on). That is deliberate: the
    // tab has no storage left, so there is nothing to recover — the guard would
    // only be turning a throw into a silent no-op, once per copy. The callers
    // that are fire-and-forget absorb it instead (manual-ignore/main.js
    // _dispatch and its boot, curator/main.js pick and the droplist's cross,
    // the drainer's kick, ExploreAutomator.kick). Note serialChain hands the CALLER its rejection —
    // it swallows only its own continuation — so a new one needs its own catch.

    function get(keys) {
        return new Promise(resolve => chrome.storage.local.get(keys, resolve));
    }
    function set(obj) {
        return new Promise(resolve => chrome.storage.local.set(obj, resolve));
    }
    function remove(keys) {
        return new Promise(resolve => chrome.storage.local.remove(keys, resolve));
    }

    // --- queue ----------------------------------------------------------------

    async function getQueue() {
        const res = await get(QUEUE_KEY);
        return Array.isArray(res[QUEUE_KEY]) ? res[QUEUE_KEY] : [];
    }

    // Serialized read-modify-write within this context: the drainer, the applet
    // and the curator button share a page's context, and overlapping get→set
    // pairs would lose a write. The mutator gets a copy and returns the next
    // array, or a non-array to skip the write.
    // `lists`: { [jobId]: appids } to store in the same write, each only if its
    // job is in the next queue, so a list never lands without its record.
    // `also()`: more keys for the same write, asked once the mutator has run.
    const queueSerial = window.ILAP.serialChain();
    function mutateQueue(mutator, lists, also) {
        return queueSerial(async () => {
            const queue = await getQueue();
            const next = mutator(queue.slice());
            if (!Array.isArray(next)) return queue;
            const write = Object.assign({}, also && also(), { [QUEUE_KEY]: next });
            for (const id of Object.keys(lists || {})) {
                if (next.some(j => j.id === id)) write[LIST_PREFIX + id] = lists[id];
            }
            await set(write);
            return next;
        });
    }

    // Patch one job by id; `patch` is an object or (job) => partial. A job gone,
    // or a patch that answers null, writes nothing.
    // `list`: the job's games, stored with the patch (see mutateQueue).
    async function updateJob(id, patch, list) {
        const next = await mutateQueue((queue) => {
            const job = queue.find(j => j.id === id);
            const changes = job && (typeof patch === 'function' ? patch(job) : patch);
            if (!changes) return null;
            return queue.map(j => (j === job ? Object.assign({}, j, changes) : j));
        }, list ? { [id]: list } : null);
        return next.find(j => j.id === id) || null;
    }

    // From the storage change of a queue write: did a rollback job leave the queue?
    function undoJobLeft(change) {
        const left = new Set((change.newValue || []).map(j => j.id));
        return (change.oldValue || []).some((j) => {
            const traits = jobTraits(j);
            return !!traits && traits.undo && !left.has(j.id);
        });
    }

    // The job's games: the record's own, or the stored list. Null when a stored
    // list is gone, which only a remove from another context racing a write of
    // the queue leaves behind.
    async function getList(job) {
        if (Array.isArray(job.appids)) return job.appids;
        const key = LIST_PREFIX + job.id;
        const v = (await get(key))[key];
        return Array.isArray(v) ? v : null;
    }

    // Everything a job keeps beside its record.
    const sideKeys = (id) => [CURSOR_PREFIX + id, SKIPPED_PREFIX + id, WISHLISTED_PREFIX + id, OWNED_PREFIX + id, LIST_PREFIX + id];

    // Removing a gesture job must correct what its gestures already painted:
    //  - MI: the undrained entries were badged optimistically and will now never
    //    be sent, so their badges go;
    //  - solo un-ignore: the games stay ignored, so only the pending marks go.
    // Both pulses say 'removed': the user did this, so nothing is announced.
    // The cursor is read after the removal, when `setCursor` can no longer move
    // it. A POST already in flight can still land after its badge went.
    async function removeJob(id) {
        let job = null;
        await mutateQueue((queue) => {
            job = queue.find(j => j.id === id) || null;
            return queue.filter(j => j.id !== id);
        });
        const type = job && jobType(job);
        const cursor = type === JOB_TYPE.MI || type === JOB_TYPE.MIUNDO
            ? ((await getCursor(id)) || 0) : 0;
        const orphaned = type === JOB_TYPE.MI ? (job.appids || []).slice(cursor) : [];
        const strandedUndo = type === JOB_TYPE.MIUNDO && (job.appids || []).length > cursor;
        await remove(sideKeys(id));
        if (orphaned.length) await signalUnignored(orphaned, 'removed');
        if (strandedUndo) await signalUndoFailed('removed');
    }

    // The drainer's removal of a job its snapshot saw finished. Emptiness is
    // re-checked inside the mutation, because a gesture may have appended to the
    // job since. Returns true only if the job was removed. `job`: the record the
    // snapshot had, so one made anew under its id since is left alone.
    // `also()`: more keys for the removal's write (mutateQueue), asked only
    // when the job goes.
    async function removeIfDrained(id, cursor, job, also) {
        let removed = false;
        await mutateQueue((queue) => {
            const j = queue.find(x => x.id === id);
            if (!j || (job && !sameJob(j, job))) return null;      // already gone elsewhere
            if ((cursor || 0) < listLength(j)) return null;        // grew → keep it
            removed = true;
            return queue.filter(x => x.id !== id);
        }, null, also);
        if (removed) await remove(sideKeys(id));
        return removed;
    }

    // Queue a built-in list. `key` names the list ('ai_2025', 'denuvo'), `rev`
    // is its rev in this build. `removals`: the games to take off the user's list
    // (src/preset-run.js), sent first. `idle`: only into a queue with nothing
    // in it but gesture jobs (the list's auto-update). `byMax`: the AI tab's
    // MAX queued it (src/ai-max.js), so the queue panel locks its Remove and
    // a lower level takes it off (AiMax.drop). The list is known up
    // front, so the job is drainable at once. { kind: 'added', jobId } |
    // { kind: 'queued' } (this list is already in the queue) | { kind: 'full' }
    // | { kind: 'busy' } (`idle` and the queue has a job past a running gesture one)
    // | { kind: 'empty' }.
    async function stagePreset(key, appids, rev, { removals, idle, byMax } = {}) {
        const curatorId = PRESET_ID_PREFIX + key;
        const off = (removals || []).map(removalItem);
        const list = off.concat((appids || []).map(String));
        if (!list.length) return { kind: 'empty' };
        const now = Date.now();
        const jobId = 'job_' + curatorId + '_' + now;
        let outcome = null;
        await mutateQueue((queue) => {
            if (queue.some(j => j.curatorId === curatorId)) { outcome = { kind: 'queued' }; return null; }
            if (idle && !idleQueue(queue)) { outcome = { kind: 'busy' }; return null; }
            if (cappedCount(queue) >= MAX_JOBS) { outcome = { kind: 'full' }; return null; }
            outcome = { kind: 'added', jobId };
            const job = {
                id: jobId,
                type: JOB_TYPE.PRESET,
                curatorId,
                presetKey: key,
                presetRev: rev || '',
                total: list.length,
                status: 'pending',
                addedAt: now
            };
            // How many entries come off, for the strip, and the "last user
            // intent wins" boundary of their rollback.
            if (off.length) Object.assign(job, { removals: off.length, snapshotTs: now });
            if (byMax) job.byMax = true;
            return queue.concat([job]);
        }, { [jobId]: list });
        return outcome;
    }

    // Append to (or create) one of the two gesture jobs. One serialized mutation
    // is what makes a gesture landing as the drainer removes the emptied job
    // either append or recreate, never get lost. `appids` stays a plain array;
    // per-entry data lives in `meta`. Several appids go in as a whole or not at
    // all (a bundle that overflowed into the MI job).
    // Returns { kind:'added', total } or { kind:'full' }.
    async function appendToAutoJob(spec, appids, meta, share = 1) {
        const adding = Array.from(new Set(appids.map(String)));
        // Dedupe only against the entries not drained yet: a game ignored,
        // drained, undone and swiped again is a real new ignore. The cursor read
        // outside the mutation can only be stale-low, so the tail checked is a
        // superset of the real pending tail.
        const drained = (await getCursor(spec.jobId)) || 0;
        let outcome = { kind: 'full' };
        // A job made anew starts at its first entry, whatever cursor key an earlier
        // job of its id left behind. Written with the record: no reader sees one
        // without the other.
        let created = false;
        await mutateQueue((queue) => {
            const idx = queue.findIndex(j => jobType(j) === spec.type);
            const job = idx === -1 ? null : queue[idx];
            const base = job || {
                id: spec.jobId, type: spec.type, curatorId: spec.curatorId, curatorName: '',
                appids: [], meta: {}, total: 0, status: 'pending', addedAt: Date.now()
            };
            const current = base.appids || [];
            // Dedupe BEFORE the cap: a game still in the undrained tail is already
            // queued and already badged, and answering that swipe with 'full'
            // would raise the stuck-queue card over a gesture that changes
            // nothing (in another tab, which has no badge of its own to stop it
            // earlier). Only a gesture that would GROW the job can be refused.
            const already = (appid) => current.indexOf(appid, drained) !== -1;
            const fresh = adding.filter(a => !already(a));
            // The cap counts what still waits, not what already landed. A stale
            // `drained` is low, so it errs toward full.
            const full = current.length - drained + fresh.length > spec.max / share
                || current.length + fresh.length > GESTURE_JOB_CEILING / share;
            if (fresh.length && full) return null;  // full → no-op
            const nextAppids = current.concat(fresh);
            // Meta is refreshed on a deduped gesture too: another tab may have
            // swiped the same game with the other reason, and the POST must match
            // the badge the user last saw. `meta(pending, appid)` builds it from
            // the pending entry's meta, null when there is none.
            const nextMeta = Object.assign({}, base.meta);
            for (const appid of adding) {
                nextMeta[appid] = meta(already(appid) && base.meta ? base.meta[appid] : null, appid);
            }
            const nextJob = Object.assign({}, base, { appids: nextAppids, meta: nextMeta, total: nextAppids.length });
            outcome = { kind: 'added', total: nextAppids.length };
            created = idx === -1;
            return created ? queue.concat([nextJob]) : queue.map((j, i) => i === idx ? nextJob : j);
        }, null, () => (created ? { [CURSOR_PREFIX + spec.jobId]: 0 } : null));
        return outcome;
    }

    const MI_SPEC = { jobId: MI_JOB_ID, type: JOB_TYPE.MI, curatorId: MI_ID, max: MI_MAX };
    const MIUNDO_SPEC = {
        jobId: MIUNDO_JOB_ID, type: JOB_TYPE.MIUNDO, curatorId: MIUNDO_ID, max: MIUNDO_MAX
    };

    // A swipe: name and reason travel with the entry for the drainer to use.
    // `ts` is when the pending entry was FIRST queued, kept when another
    // gesture dedupes into it: every swipe made since is in it (cancelMiEntry).
    // A cancelled entry starts over: the swipes it held were all taken back.
    async function enqueueMi(entry) {
        return enqueueMiMany([entry]);
    }

    // Several swipes' worth at once, all in or none (a bundle with no free job
    // slot, the AI games a page loads while browsing). Each entry:
    // { appid, name?, reason?, ts?, bundle?, auto? }, `bundle` the bundle's
    // curatorId ('bundle_<id>' | 'sub_<id>'). A batch of `auto` entries
    // fits only into its share of the job (AUTO_SHARE).
    async function enqueueMiMany(entries) {
        const byId = new Map(entries.map(e => [String(e.appid), e]));
        const share = entries.length && entries.every(e => e.auto) ? AUTO_SHARE : 1;
        return appendToAutoJob(MI_SPEC, Array.from(byId.keys()), (pending, appid) => {
            const entry = byId.get(appid);
            // A bundle's app or a game shot while browsing that a swipe already
            // queued keeps the swipe's entry: its reason is the badge the user
            // saw, and a game swiped on purpose is not held back by the wishlist.
            const automated = entry.bundle || entry.auto;
            if (automated && pending && !pending.cancelled) return pending;
            // The name comes from Steam's DOM: sanitized before storage (escape.js).
            const meta = { name: window.ILAP.Sanitizer.sanitizeName(entry.name || ''), reason: entry.reason || 0 };
            const ts = pending && !pending.cancelled && Number.isFinite(pending.ts) ? pending.ts : entry.ts;
            if (Number.isFinite(ts)) meta.ts = ts;
            if (entry.bundle) meta.bundle = String(entry.bundle);
            // 'tag' for the Tags tab's shot, true for the AI tab's (list-frame.js).
            if (entry.auto) meta.auto = entry.auto === 'tag' ? 'tag' : true;
            return meta;
        }, share);
    }

    // A game's DLCs after its ignore (`undo` false) or rollback landed
    // (src/dlc.js follow, unfollow), into the gesture job of that direction
    // within its automated share. `since`: the game's log time, which the
    // drainer checks the game against. An entry already pending stays as it is.
    async function enqueueFollowers({ undo, game, dlcs, since }) {
        const ts = Date.now();
        const dlcOf = String(game);
        return appendToAutoJob(undo ? MIUNDO_SPEC : MI_SPEC, dlcs, (pending) => {
            if (pending && !pending.cancelled) return pending;
            return undo ? { ts, dlcOf } : { name: '', reason: 0, ts, since, dlcOf };
        }, AUTO_SHARE);
    }

    // The same DLCs past what the gesture job takes: a job of their own, named
    // after the game. One per game and direction, DLC_JOBS_MAX per direction.
    // { kind: 'added', jobId } | { kind: 'queued' } | { kind: 'full' }.
    async function stageDlc({ undo, game, name, dlcs, since }) {
        const type = undo ? JOB_TYPE.DLCUNDO : JOB_TYPE.DLC;
        const curatorId = type + '_' + game;
        const now = Date.now();
        const jobId = 'job_' + curatorId + '_' + now;
        const list = dlcs.map(String);
        let outcome = null;
        await mutateQueue((queue) => {
            if (queue.some(j => j.curatorId === curatorId)) { outcome = { kind: 'queued' }; return null; }
            if (queue.filter(j => jobType(j) === type).length >= DLC_JOBS_MAX) { outcome = { kind: 'full' }; return null; }
            outcome = { kind: 'added', jobId };
            const job = {
                id: jobId, type, curatorId,
                curatorName: window.ILAP.Sanitizer.sanitizeName(name || ''),
                dlcOf: String(game), since,
                total: list.length, status: 'pending', addedAt: now
            };
            if (undo) job.snapshotTs = now;
            return queue.concat([job]);
        }, { [jobId]: list });
        return outcome;
    }

    // The games a gesture put in the MI job that still wait there, as appid
    // strings: taken-back entries, games shot while browsing and DLCs that
    // follow their game left out. The
    // cursor read can only be stale-low, so at worst one of them has just landed.
    async function waitingSwipes() {
        const [queue, drained] = await Promise.all([getQueue(), getCursor(MI_JOB_ID)]);
        const job = queue.find(j => jobType(j) === JOB_TYPE.MI);
        if (!job) return [];
        const meta = job.meta || {};
        return (job.appids || []).slice(drained || 0).map(String).filter((appid) => {
            const m = meta[appid];
            return !(m && (m.cancelled || m.auto || m.dlcOf));
        });
    }

    // Queue a bundle or package (`kind` 'bundle' | 'sub', its store `id`) with
    // the apps Steam lists in it, games and DLC: [{ appid, name? }]. Its own job
    // while a job slot is free, named after the bundle, so Pause, Remove and the
    // progress bar work as for any job. With every slot taken its apps go into
    // the MI job instead, as a whole or not at all. Merged so, it gets no
    // IGNORED badge (only a bundle job marks one, DoneMarks.markBundleDone), so a
    // later swipe on it stages it again, as a run of dedupe skips. `reason` is the gesture's,
    // kept per app in `meta` as the MI job keeps it.
    // { kind: 'added', jobId } | { kind: 'merged' } (into the MI job)
    // | { kind: 'queued' } (this bundle is already a job) | { kind: 'full' } | { kind: 'empty' }.
    // The button on a DLC's or a bundle's page (manual-ignore/pack-button.js)
    // stages it too, with `pick`, its menu row (curator/picks.js), and `kind`
    // 'dlcs' for a game's DLCs. Such a job never goes into the MI job, whose
    // row could not name the pick. `recolor`: a game ignored as Played
    // Elsewhere is ignored again as Not Interested. `follow` false: the job
    // already lists the game's DLCs, so its game takes none.
    async function stageBundle({ kind, id, name, apps, reason, pick, recolor, follow = true }) {
        const curatorId = kind + '_' + id;
        const byId = new Map();
        for (const a of apps || []) {
            if (/^\d+$/.test(String(a.appid)) && !byId.has(String(a.appid))) byId.set(String(a.appid), a);
        }
        if (!byId.size) return { kind: 'empty' };
        const appids = Array.from(byId.keys());
        let outcome = null;
        await mutateQueue((queue) => {
            if (queue.some(j => j.curatorId === curatorId)) { outcome = { kind: 'queued' }; return null; }
            if (cappedCount(queue) >= MAX_JOBS) return null;
            const jobId = 'job_' + curatorId + '_' + Date.now();
            outcome = { kind: 'added', jobId };
            const meta = {};
            // The name names the DLC job of a game with many (src/dlc.js).
            for (const appid of appids) {
                meta[appid] = { reason: reason || 0, name: window.ILAP.Sanitizer.sanitizeName(byId.get(appid).name || '') };
                if (recolor) meta[appid].recolor = true;
            }
            const job = {
                id: jobId,
                type: JOB_TYPE.BUNDLE,
                curatorId,
                curatorName: String(name || ''),
                appids,
                meta,
                total: appids.length,
                status: 'pending',
                addedAt: Date.now()
            };
            if (pick) job.pick = String(pick);
            if (!follow) job.noFollow = true;
            return queue.concat([job]);
        });
        if (outcome) return outcome;
        if (pick) return { kind: 'full' };
        const ts = Date.now();
        const merged = await enqueueMiMany(appids.map(appid => ({
            appid, name: byId.get(appid).name, reason, ts, bundle: curatorId
        })));
        return merged.kind === 'added' ? { kind: 'merged' } : merged;
    }

    const CREATOR_SPEC = {
        jobId: CREATOR_JOB_ID, type: JOB_TYPE.CREATOR, curatorId: CREATOR_ID, max: CREATOR_MAX
    };

    // A creator ignore (`ignore` true) or its rollback, by clan id. An entry
    // still waiting for the same creator takes the new direction: the last
    // gesture is the one sent.
    async function enqueueCreator({ clanid, name, ignore }) {
        const ts = Date.now();
        return appendToAutoJob(CREATOR_SPEC, [String(clanid)], () => ({
            name: String(name || ''), ignore: !!ignore, ts
        }));
    }

    // A solo un-ignore. The entry keeps the gesture time: this job lives on
    // and grows, so a job-level snapshot time would be the first gesture's.
    // `name` names the DLC job of a game with many (src/dlc.js).
    async function enqueueMiUndo(entry) {
        const ts = Date.now();
        const name = window.ILAP.Sanitizer.sanitizeName(entry.name || '');
        return appendToAutoJob(MIUNDO_SPEC, [entry.appid], () => ({ ts, name }));
    }

    // A rollback gestured for a swipe whose ignore has not been sent: cancel the
    // ignore instead. The entry is marked, not spliced out, because `appids`
    // indices are the cursor's coordinates. A re-swipe rewrites the meta entry,
    // which clears the mark.
    // `ts`: when the caller's own swipe was made. Only an entry that was already
    // queued then contains that swipe. One another tab queued later, for a game
    // this tab's swipe has since ignored, is still marked — it, too, predates
    // this rollback, and left pending it would land after it and re-ignore the
    // game — but reports false: this tab's own ignore was sent, so its
    // rollback must be real. An entry with no `ts` (older build) is anyone's.
    // True only if the entry contained the caller's swipe and was still pending; the
    // cursor is re-read after the mutation, so a lost race reports false and the
    // caller rolls back for real.
    async function cancelMiEntry(appid, ts) {
        appid = String(appid);
        const drained = (await getCursor(MI_JOB_ID)) || 0;
        let markedAt = -1;
        let containsSwipe = false;
        await mutateQueue((queue) => {
            const idx = queue.findIndex(j => jobType(j) === JOB_TYPE.MI);
            if (idx === -1) return null;
            const job = queue[idx];
            const at = (job.appids || []).indexOf(appid, drained);
            if (at === -1) return null;
            const current = (job.meta || {})[appid];
            containsSwipe = !(current && Number.isFinite(current.ts))
                || (Number.isFinite(ts) && current.ts <= ts);
            markedAt = at;
            const entry = Object.assign({}, current, { cancelled: true });
            const nextJob = Object.assign({}, job, {
                meta: Object.assign({}, job.meta, { [appid]: entry })
            });
            return queue.map((j, i) => i === idx ? nextJob : j);
        });
        if (markedAt === -1 || !containsSwipe) return false;
        return markedAt >= ((await getCursor(MI_JOB_ID)) || 0);
    }

    // --- drain progress -------------------------------------------------------

    async function getCursor(jobId) {
        const key = CURSOR_PREFIX + jobId;
        const v = (await get(key))[key];
        return Number.isFinite(v) ? v : null;
    }

    // Refuses (false) for a job no longer queued: removeJob is the key's only
    // cleanup, so a write after it would leak the key. No CAS, so a remove from
    // another context can still slip between the read and the write.
    // `queue`: a snapshot the caller read with no network wait since, to check
    // against instead of reading the queue again. `job`: the record the caller
    // drains, so a job made anew under its id since keeps its own cursor.
    async function setCursor(jobId, value, queue, job) {
        const mine = (j) => j.id === jobId && (!job || sameJob(j, job));
        if (!(queue || await getQueue()).some(mine)) return false;
        await set({ [CURSOR_PREFIX + jobId]: value });
        return true;
    }

    // A per-job skip count. Same writer and guard as the cursor.
    async function bumpCounter(prefix, jobId) {
        if (!(await getQueue()).some(j => j.id === jobId)) return false;
        const key = prefix + jobId;
        const v = (await get(key))[key];
        await set({ [key]: (Number.isFinite(v) ? v : 0) + 1 });
        return true;
    }
    // Entries skipped as region-locked.
    const bumpSkipped = (jobId) => bumpCounter(SKIPPED_PREFIX, jobId);
    // Entries skipped because the game is on the user's wishlist.
    const bumpWishlisted = (jobId) => bumpCounter(WISHLISTED_PREFIX, jobId);
    // How many of the job's games are in the user's library: counted over the
    // whole job on each pass, so it is set, not bumped. Same guard as the cursor,
    // and no write when the number is the same.
    async function setOwned(jobId, n) {
        if (!(await getQueue()).some(j => j.id === jobId)) return false;
        const key = OWNED_PREFIX + jobId;
        const v = (await get(key))[key];
        if ((Number.isFinite(v) ? v : 0) !== n) await set({ [key]: n });
        return true;
    }

    // --- pulses -----------------------------------------------------------------

    // A job finished draining (finished jobs are removed, so nothing else says so).
    async function signalCompleted() {
        await set({ [PULSE_KEY]: Date.now() });
    }

    // Games whose Manual-Ignore marks are wrong now, for the tabs to drop them.
    // `reason`: 'undo' (rolled back: off the list), 'removed' (the user dropped
    // the MI job) or 'failed' (the deferred POST never landed — the only one the
    // user is told).
    async function signalUnignored(appids, reason) {
        const list = (Array.isArray(appids) ? appids : [appids]).map(String);
        if (!list.length) return;
        await set({
            [UNIGNORE_PULSE_KEY]: { appids: list, ts: Date.now(), reason: reason || 'undo' }
        });
    }

    // A rollback that will not happen. `reason`: 'failed' raises a card,
    // 'removed' (the user dropped the job) only clears the pending marks.
    async function signalUndoFailed(reason) {
        await set({
            [UNDO_FAILED_KEY]: { ts: Date.now(), reason: reason || 'failed' }
        });
    }

    window.ILAP.Curator.Store = {
        // pure
        jobType, jobTraits, cappedCount, idleQueue, listLength, hasList, sameJob, followerItem, removalItem, itemOf,
        // queue
        getQueue, mutateQueue, updateJob, undoJobLeft, getList, removeJob, removeIfDrained,
        enqueueMi, enqueueMiMany, enqueueMiUndo, enqueueCreator, cancelMiEntry, waitingSwipes, stagePreset, stageBundle,
        enqueueFollowers, stageDlc,
        signalCompleted, signalUnignored, signalUndoFailed,
        // drain progress
        getCursor, setCursor, bumpSkipped, bumpWishlisted, setOwned,
        // constants
        JOB_TYPE, QUEUE_KEY, CURSOR_PREFIX, SKIPPED_PREFIX, WISHLISTED_PREFIX, OWNED_PREFIX, LIST_PREFIX, PULSE_KEY,
        UNIGNORE_PULSE_KEY, UNDO_FAILED_KEY, SW_SID_KEY, SW_HALT_KEY,
        PRESET_ID_PREFIX,
        MAX_JOBS, MI_ID, MI_JOB_ID, MI_MAX, AUTO_SHARE,
        MIUNDO_ID, MIUNDO_JOB_ID, MIUNDO_MAX, CREATOR_ID, CREATOR_JOB_ID, CREATOR_MAX, DLC_JOBS_MAX, GESTURE_JOB_CEILING
    };
})();
