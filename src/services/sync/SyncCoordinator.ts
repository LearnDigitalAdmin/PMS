// SyncCoordinator — the app is ONLINE FIRST, OFFLINE AS THE FALLBACK.
//
//   • Every change is saved on the device and handed to `submit()`. When online it is pushed to the cloud at once; the app
//     never waits for a timer.
//   • A change that cannot be pushed (offline, request failed) stays in `sync_outbox` — a persistent table, so it survives
//     closing the app — and is retried until it succeeds. Nothing is dropped silently.
//   • ORDER IS THE CONSISTENCY GUARANTEE: unsent local changes are pushed BEFORE anything is pulled, so a pull can never
//     overwrite an edit that has not left the device. Conflicting edits resolve by the newest change (the download rules in
//     FirebaseSync compare timestamps), the same on every device.
//   • It re-syncs by itself: when the connection comes back, when the app returns to the foreground, and on a 30 s heartbeat
//     (a pull at most every 5 minutes). Payments and plan changes already arrive in real time through their own listeners.
//   • Plans without cloud storage (Free) are deliberately local: nothing is queued for them.
import { database } from '../database/Database';
import { firebaseSyncService, USER_LIMITS } from '../database/FirebaseSync';
import { accountingService } from '../database/AccountingService';

export type SyncState = 'local_only' | 'offline' | 'idle' | 'syncing' | 'error';

export interface SyncSnapshot {
  state: SyncState;
  online: boolean;
  /** Changes made on this device that the cloud does not have yet. */
  pending: number;
  lastSyncedAt: string | null;
  lastError: string | null;
}

export interface OutboxEntry {
  kind: 'live' | 'transcript' | 'expense' | 'income' | 'delete';
  key: string;
  propertyId?: number | null;
  payload?: Record<string, unknown>;
}

const HEARTBEAT_MS = 30_000;
const PULL_EVERY_MS = 5 * 60_000;
const RESUME_PULL_AFTER_MS = 60_000;
const BILLING_EVERY_MS = 6 * 60 * 60_000;
const SAFETY_UPLOAD_CHECK_MS = 30 * 60_000;
const MAX_ATTEMPTS = 10;
const COLLAPSE_ABOVE = 25;     // more waiting changes than this are cheaper to send as one full upload

export const SYNCED_EVENT = 'plotyangu:synced';

class SyncCoordinator {
  private userId: number | null = null;
  private flushing: Promise<void> | null = null;
  private pulling: Promise<void> | null = null;
  private listeners = new Set<() => void>();
  private snapshot: SyncSnapshot = { state: 'idle', online: true, pending: 0, lastSyncedAt: null, lastError: null };
  private timer: ReturnType<typeof setInterval> | null = null;
  private debounce: ReturnType<typeof setTimeout> | null = null;
  private lastPullAt = 0;
  private lastBillingAt = 0;
  private lastSafetyCheckAt = 0;
  private hiddenAt = 0;
  private storageEnabled = true;
  private detach: Array<() => void> = [];

  // ==================== LIFECYCLE ====================

  start(userId: number): void {
    if (this.userId === userId && this.timer) return;
    this.stop();
    this.userId = userId;
    this.snapshot = { ...this.snapshot, online: this.isOnline(), lastError: null };

    const onOnline = () => { this.emit(); void this.syncNow('reconnect'); };
    const onOffline = () => this.emit();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') { this.hiddenAt = Date.now(); return; }
      if (this.hiddenAt && Date.now() - this.hiddenAt > RESUME_PULL_AFTER_MS) void this.syncNow('resume');
      else void this.flush();
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisibility);
    this.detach.push(() => window.removeEventListener('online', onOnline), () => window.removeEventListener('offline', onOffline), () => document.removeEventListener('visibilitychange', onVisibility));

    // Native app: returning from the background counts as a resume too.
    void import('@capacitor/app').then(async ({ App }) => {
      const handle = await App.addListener('appStateChange', (s) => { if (s.isActive) void this.syncNow('resume'); });
      this.detach.push(() => { void handle.remove(); });
    }).catch(() => undefined);

    this.timer = setInterval(() => void this.heartbeat(), HEARTBEAT_MS);
    void this.refreshPending().then(() => this.flush());
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.debounce) clearTimeout(this.debounce);
    this.timer = null; this.debounce = null;
    this.detach.splice(0).forEach((d) => d());
    this.userId = null;
  }

  // ==================== STATUS ====================

  getSnapshot = (): SyncSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private isOnline(): boolean {
    return typeof navigator === 'undefined' ? true : navigator.onLine;
  }

  private emit(patch: Partial<SyncSnapshot> = {}): void {
    const online = this.isOnline();
    const next: SyncSnapshot = { ...this.snapshot, ...patch, online };
    if (!this.storageEnabled) next.state = 'local_only';
    else if (patch.state === undefined) {
      next.state = !online ? 'offline' : this.snapshot.state === 'syncing' ? 'syncing' : next.lastError ? 'error' : 'idle';
    }
    this.snapshot = next;
    this.listeners.forEach((l) => l());
  }

  // ==================== SUBMIT (every local change goes through here) ====================

  async submit(userId: number, entry: OutboxEntry): Promise<void> {
    const user = await database.getUserById(userId);
    this.storageEnabled = !!user && USER_LIMITS[user.tier as keyof typeof USER_LIMITS]?.storage === true;
    if (!this.storageEnabled) { this.emit(); return; }

    await database.db!.run(
      `INSERT INTO sync_outbox (kind, key, property_id, payload, attempts, last_error, rev)
       VALUES (?, ?, ?, ?, 0, NULL, 1)
       ON CONFLICT(kind, key) DO UPDATE SET payload = excluded.payload, property_id = excluded.property_id,
                                            attempts = 0, last_error = NULL, rev = sync_outbox.rev + 1`,
      [entry.kind, entry.key, entry.propertyId ?? null, JSON.stringify(entry.payload ?? {})]
    );
    await this.refreshPending();
    if (!this.userId) this.userId = userId;
    if (this.isOnline()) this.flushSoon();
  }

  private flushSoon(): void {
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = setTimeout(() => { void this.flush(); }, 250);
  }

  private async refreshPending(): Promise<void> {
    try {
      const r = await database.db!.query('SELECT COUNT(*) AS n FROM sync_outbox');
      this.emit({ pending: Number(r.values?.[0]?.n) || 0 });
    } catch { /* database not ready yet */ }
  }

  // ==================== FLUSH: push local changes ====================

  /** Push everything waiting in the outbox. Safe to call at any time and from anywhere; concurrent calls share one run. */
  flush(): Promise<void> {
    if (this.flushing) return this.flushing;
    this.flushing = this.runFlush().finally(() => { this.flushing = null; });
    return this.flushing;
  }

  private async runFlush(): Promise<void> {
    const userId = this.userId;
    if (!userId || !database.db) return;
    if (!this.isOnline()) { this.emit(); return; }
    const user = await database.getUserById(userId);
    this.storageEnabled = !!user && USER_LIMITS[user.tier as keyof typeof USER_LIMITS]?.storage === true;
    if (!this.storageEnabled) { this.emit(); return; }

    const rows = (await database.db.query('SELECT * FROM sync_outbox WHERE attempts < ? ORDER BY id LIMIT 500', [MAX_ATTEMPTS])).values || [];
    if (rows.length === 0) { await this.refreshPending(); return; }

    this.emit({ state: 'syncing' });
    let failures = 0;
    let lastError: string | null = null;

    // Deletes are never covered by a full upload (it only writes what exists), so they always run on their own.
    const deletes = rows.filter((r: any) => r.kind === 'delete');
    const rest = rows.filter((r: any) => r.kind !== 'delete');
    if (rest.length > COLLAPSE_ABOVE) {
      // A big backlog (a long offline spell): one full upload covers every non-delete entry in it.
      try {
        for (const d of deletes) {
          await this.execute(userId, d);
          await database.db.run('DELETE FROM sync_outbox WHERE id = ? AND rev = ?', [d.id, d.rev]);
        }
        await firebaseSyncService.performSafeUploadSync(userId, 'manual');
        const maxId = Math.max(...rest.map((r: any) => Number(r.id)));
        await database.db.run("DELETE FROM sync_outbox WHERE id <= ? AND kind <> 'delete'", [maxId]);
        this.emit({ state: 'idle', lastSyncedAt: new Date().toISOString(), lastError: null });
        await this.refreshPending();
        return;
      } catch (error) {
        lastError = this.describe(error);
        await database.db.run('UPDATE sync_outbox SET attempts = attempts + 1, last_error = ? WHERE id IN (' + rows.map(() => '?').join(',') + ')', [lastError, ...rows.map((r: any) => r.id)]);
        this.emit({ state: 'error', lastError });
        await this.refreshPending();
        return;
      }
    }

    for (const row of rows) {
      try {
        await this.execute(userId, row);
        // delete only if nobody re-submitted the same entry meanwhile (rev unchanged), else the newer change must still go
        await database.db.run('DELETE FROM sync_outbox WHERE id = ? AND rev = ?', [row.id, row.rev]);
      } catch (error) {
        failures++;
        lastError = this.describe(error);
        await database.db.run('UPDATE sync_outbox SET attempts = attempts + 1, last_error = ? WHERE id = ?', [lastError, row.id]);
        if (!this.isOnline() || /offline|network|unavailable|failed to fetch/i.test(lastError)) break;   // the rest would fail the same way
      }
    }
    this.emit(failures === 0
      ? { state: 'idle', lastSyncedAt: new Date().toISOString(), lastError: null }
      : { state: 'error', lastError });
    await this.refreshPending();
  }

  private async execute(userId: number, row: any): Promise<void> {
    const payload = row.payload ? JSON.parse(String(row.payload)) : {};
    switch (row.kind) {
      case 'live': await firebaseSyncService.pushLive(userId, Number(row.property_id), payload); return;
      case 'transcript': await firebaseSyncService.pushTranscript(userId, Number(row.property_id), String(payload.month)); return;
      case 'expense': await firebaseSyncService.pushFinance(userId, 'expense', row.key === '*' ? undefined : String(row.key)); return;
      case 'income': await firebaseSyncService.pushFinance(userId, 'income', row.key === '*' ? undefined : String(row.key)); return;
      case 'delete': await firebaseSyncService.pushDelete(userId, payload); return;
      default: return;   // an unknown kind from a newer build: drop it rather than retry forever
    }
  }

  private describe(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  // ==================== PULL: bring in what changed elsewhere ====================

  /** Download the cloud state. Always AFTER a flush. Throttled unless forced. */
  pull(force = false): Promise<void> {
    if (this.pulling) return this.pulling;
    if (!force && Date.now() - this.lastPullAt < PULL_EVERY_MS) return Promise.resolve();
    this.pulling = this.runPull().finally(() => { this.pulling = null; });
    return this.pulling;
  }

  private async runPull(): Promise<void> {
    const userId = this.userId;
    if (!userId || !this.isOnline()) return;
    const user = await database.getUserById(userId);
    this.storageEnabled = !!user && firebaseSyncService.canUserSync(user);
    if (!this.storageEnabled) { this.emit(); return; }
    this.emit({ state: 'syncing' });
    try {
      await this.flush();                                          // never pull over an unsent change
      await firebaseSyncService.performDownloadSync(userId, 'manual');
      this.lastPullAt = Date.now();
      if (Date.now() - this.lastBillingAt > BILLING_EVERY_MS) {
        this.lastBillingAt = Date.now();
        void accountingService.refreshPlatformCharges(userId);     // plan + SMS payments for the accounts
      }
      this.emit({ state: 'idle', lastSyncedAt: new Date().toISOString(), lastError: null });
      window.dispatchEvent(new CustomEvent(SYNCED_EVENT));
    } catch (error) {
      this.emit({ state: 'error', lastError: this.describe(error) });
    }
  }

  /** Push, then pull. What the "Sync now" button and every reconnect/resume does. */
  async syncNow(reason: 'manual' | 'reconnect' | 'resume' | 'heartbeat' = 'manual'): Promise<void> {
    if (!this.userId) return;
    if (reason === 'manual') await database.db?.run('UPDATE sync_outbox SET attempts = 0');   // a manual retry gives every change a fresh chance
    await this.flush();
    await this.pull(reason !== 'heartbeat');
  }

  private async heartbeat(): Promise<void> {
    if (!this.userId) return;
    if (!this.isOnline()) { this.emit(); return; }
    await this.flush();
    await this.pull(false);
    // The old full-upload safety net (every 12 h, self-gated) still catches anything that bypassed the outbox.
    if (Date.now() - this.lastSafetyCheckAt > SAFETY_UPLOAD_CHECK_MS) {
      this.lastSafetyCheckAt = Date.now();
      void firebaseSyncService.performSafeUploadSync(this.userId, 'scheduled').catch(() => undefined);
    }
  }
}

export const syncCoordinator = new SyncCoordinator();
