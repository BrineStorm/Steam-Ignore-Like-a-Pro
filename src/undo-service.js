// SPDX-License-Identifier: GPL-3.0-or-later
(function() {
    'use strict';

    // Headless staging for undo jobs — the "un-ignore the last X" counterpart of
    // the curator EnqueueService. An undo job is a STATIC snapshot of appids
    // taken from ilap_ignore_log at staging time: ignores performed after the
    // snapshot are newer log entries the job never sees, so a user who keeps
    // ignoring while an undo drains creates no moving target. It rides the
    // existing curator queue (same 3-job cap, lease/handoff, Pause/Remove,
    // cursor keys); the drainer branches on `type: 'undo'` to POST remove=1.
    // Each game is followed by the DLCs the log has following it
    // (IgnoreLog.followersOf). Store + log are injected so the outcome
    // branching unit-tests with stubs.

    window.ILAP = window.ILAP || {};

    // Pseudo curator id — keys the drain lease (`ilap_curator_lock_undo`) and
    // can never collide with a real curator's numeric id.
    const UNDO_ID = 'undo';

    // The time scope's units, as the menu offers them and the job's name shows them.
    const UNIT_MS = Object.freeze({ h: 60 * 60 * 1000, d: 24 * 60 * 60 * 1000 });

    class UndoService {
        constructor({ store, log, maxJobs }) {
            this.store = store;   // curator Store (queue + cursor writers)
            this.log = log;       // IgnoreLog (getLog + pure selectors)
            this.maxJobs = maxJobs;
        }

        // Undo the last `n` extension ignores (unique appids, newest first).
        stageLastN(n) {
            return this._stage((log) => this.log.snapshotLastN(log, n), { n });
        }

        // Undo the extension ignores of the last `n` hours or days (`unit` 'h' or 'd').
        // Any other scope stages nothing: NaN would reach back to the log's start.
        stageSince(n, unit) {
            const windowMs = Object.prototype.hasOwnProperty.call(UNIT_MS, unit) ? n * UNIT_MS[unit] : NaN;
            if (!(windowMs > 0)) return Promise.resolve({ kind: 'empty' });
            return this._stage((log) => this.log.snapshotSince(log, Date.now() - windowMs), { n, unit });
        }

        // Outcomes the UI reacts to:
        //   { kind:'added', total }  — job staged, drainer will pick it up;
        //   { kind:'empty' }         — nothing undoable in the requested scope;
        //   { kind:'exists' }        — an undo job is already queued (one at a time);
        //   { kind:'full' }          — queue at the job cap.
        // `scope` is what the user asked for, kept on the job for its name in the
        // queue (popup_queue.js): { n } for a count, { n, unit } for a time.
        async _stage(snapshot, scope) {
            const log = await this.log.getLog();
            const games = snapshot(log);
            if (games.length === 0) return { kind: 'empty' };
            // A DLC in the snapshot on its own, or taken by an earlier game, stays where it is.
            const followers = this.log.followersOf(log, games);
            const listed = new Set(games);
            const appids = [];
            for (const game of games) {
                appids.push(game);
                for (const dlc of followers.get(game) || []) {
                    if (listed.has(dlc)) continue;
                    listed.add(dlc);
                    appids.push(this.store.followerItem(dlc, game));
                }
            }
            const snapshotTs = Date.now();
            const id = 'job_undo_' + snapshotTs;

            let outcome = null;
            // The list goes under its own key (Store.getList).
            await this.store.mutateQueue((queue) => {
                if (queue.some(j => this.store.jobType(j) === this.store.JOB_TYPE.UNDO)) { outcome = { kind: 'exists' }; return null; }
                if (this.store.cappedCount(queue) >= this.maxJobs) { outcome = { kind: 'full' }; return null; }
                outcome = { kind: 'added', total: appids.length };
                queue.push({
                    id,
                    type: this.store.JOB_TYPE.UNDO,
                    curatorId: UNDO_ID,
                    curatorName: '',
                    total: appids.length,
                    status: 'pending',
                    snapshotTs,          // the "last user intent wins" boundary
                    scope,
                    addedAt: snapshotTs
                });
                return queue;
            }, { [id]: appids });
            return outcome;
        }
    }

    window.ILAP.UndoService = UndoService;
    window.ILAP.UndoService.UNDO_ID = UNDO_ID;
})();
