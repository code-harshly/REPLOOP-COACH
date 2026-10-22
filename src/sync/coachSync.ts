import { coachDb } from '../db/coachDb';
import { pushMutationsForOwner, pullChanges, pullChangesForOwner } from './supabaseBackend';

export interface CoachSyncStatus {
  syncing: boolean;
  lastSyncAt: string | null;
  pendingCount: number;
  lastError: string | null;
  /** Rows pulled in the last finished run (all clients combined). */
  lastPulledRows: number;
}

type Listener = (status: CoachSyncStatus) => void;

/**
 * Sync driver for the coach app. Unlike the client engine (one user), every
 * operation is parameterized by the CLIENT's user_id:
 *  - push groups the outbox by ownerId and pushes each group as that client
 *    (RLS authorizes linked, active clients only);
 *  - pull fetches each active client's rows past its own cursor and merges
 *    with the same LWW + deletes-win rules as the client app.
 */
class CoachSync {
  private listeners: Set<Listener> = new Set();
  private syncing = false;
  private lastError: string | null = null;
  private lastPulledRows = 0;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;

  public subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  private status(): CoachSyncStatus {
    return {
      syncing: this.syncing,
      lastSyncAt: null,
      pendingCount: coachDb.getOutbox().length,
      lastError: this.lastError,
      lastPulledRows: this.lastPulledRows,
    };
  }

  private notify() {
    const s = this.status();
    this.listeners.forEach((fn) => fn(s));
  }

  /** Keep the first failure message so the UI can show a real diagnosis. */
  private noteFailure(msg: string) {
    if (!this.lastError) this.lastError = msg;
    else this.lastError = `${this.lastError}; ${msg}`;
  }

  /** Debounced entry point (call after local writes, foreground, boot). */
  public triggerSync(reason: string = 'manual'): Promise<{ success: boolean; syncedCount: number }> {
    void reason;
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    return new Promise((resolve) => {
      this.debounceTimer = setTimeout(() => {
        this.debounceTimer = null;
        void this.run().then(resolve);
      }, 2000);
    });
  }

  /** Immediate sync (logout, pull-to-refresh). */
  public syncNow(): Promise<{ success: boolean; syncedCount: number }> {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    return this.run();
  }

  private async run(): Promise<{ success: boolean; syncedCount: number }> {
    if (this.syncing) return { success: true, syncedCount: 0 };
    this.syncing = true;
    this.lastError = null;
    this.lastPulledRows = 0;
    this.notify();
    let syncedCount = 0;
    try {
      const clientIds = coachDb.getActiveClientIds();

      // 1. Push: group outbox by owner, oldest first, bounded per owner.
      const outbox = [...coachDb.getOutbox()].sort((a, b) =>
        (a.createdAt || '') < (b.createdAt || '') ? -1 : 1
      );
      const byOwner = new Map<string, typeof outbox>();
      for (const m of outbox) {
        if (!m.ownerId) continue;
        const list = byOwner.get(m.ownerId) ?? [];
        list.push(m);
        byOwner.set(m.ownerId, list);
      }
      for (const [ownerId, mutations] of byOwner) {
        const batch = mutations.slice(0, 200);
        try {
          const results = await pushMutationsForOwner(ownerId, batch);
          const acked = results
            .filter((r) => r.status === 'applied' || r.status === 'already_processed')
            .map((r) => r.mutationId);
          if (acked.length > 0) {
            coachDb.removeAckedMutations(acked);
            syncedCount += acked.length;
          }
        } catch (e: any) {
          this.noteFailure(`Push failed: ${e?.message || 'unknown error'}`);
          coachDb.noteSyncFailure();
        }
      }

      // 2. Pull: each active client past its own cursor (max 5 pages each).
      const now = new Date().toISOString();
      for (const clientId of clientIds) {
        try {
          let cursor = coachDb.getCursor(clientId);
          for (let page = 0; page < 5; page++) {
            const pull = await pullChangesForOwner(clientId, cursor, 500);
            if (pull.rows.length > 0) {
              coachDb.applyPullRows(clientId, pull.rows);
              cursor = pull.nextCursor;
              this.lastPulledRows += pull.rows.length;
            }
            if (!pull.hasMore) break;
          }
          coachDb.setSyncResult(clientId, now, cursor);
          syncedCount += 0;
        } catch (e: any) {
          // per-client failure must not block other clients, but it must be
          // visible — silent skips are how rows go missing with no trace.
          this.noteFailure(`Pull failed: ${e?.message || 'unknown error'}`);
        }
      }

      // 3. Pull the coach's own rows (library templates/recipes/foods) so the
      // library follows the coach across devices. Own-row RLS covers this.
      try {
        const selfId = coachDb.getCoachId();
        if (selfId) {
          let cursor = coachDb.getCursor(selfId);
          for (let page = 0; page < 5; page++) {
            const pull = await pullChanges(cursor, 500);
            if (pull.rows.length > 0) {
              coachDb.applyPullRows(selfId, pull.rows);
              cursor = pull.nextCursor;
            }
            if (!pull.hasMore) break;
          }
          coachDb.setSyncResult(selfId, now, cursor);
        }
      } catch (e: any) {
        // library sync is best-effort; client data above already landed
        this.noteFailure(`Library pull failed: ${e?.message || 'unknown error'}`);
      }

      this.notify();
      return { success: true, syncedCount };
    } catch (e: any) {
      this.lastError = e?.message || 'Sync failed';
      this.notify();
      return { success: false, syncedCount };
    } finally {
      this.syncing = false;
      this.notify();
    }
  }
}

export const coachSync = new CoachSync();
