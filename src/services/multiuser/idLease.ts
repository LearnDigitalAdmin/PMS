// Contract 7 / 18.13: leased ID blocks on a member (or multi-user owner) device. Storage = SQLite `id_leases`; the server call is
// injected (pmsLeaseIds) so this runs unchanged in tests. On accounts that are NOT multi-user, next() returns null and the
// caller keeps the legacy MAX(id)+1 generators: single-user behaviour is untouched.
import type { SqlDb } from './schema.ts';
import { takeId, needsRenewal, pruneBlocks, LEASE_SIZE } from './idLease.logic.ts';
import type { IdKind, LeaseBlock } from './idLease.logic.ts';
import { MU_ERRORS } from '../../types/multiuser.ts';

/** The legacy app ranges (Database.tsx generators). A leased id past the cap is never used: same limit errors as today. */
export const ID_CAPS: Record<IdKind, number> = { property: 11109, unit: Number.MAX_SAFE_INTEGER, tenant: 1111109, invoice: 999_999_999 };
const LIMIT_MESSAGE: Record<IdKind, string> = {
  property: 'Maximum properties limit reached (11,000). Cannot create more properties.',
  unit: 'Maximum units limit reached.',
  tenant: 'Maximum tenants limit reached (1.1M). Cannot create more tenants.',
  invoice: 'Maximum invoices limit reached.',
};

export interface LeaseDeps {
  db: SqlDb;
  /** Calls the pmsLeaseIds callable. */
  call(kind: IdKind, count: number): Promise<{ from: number; to: number }>;
  isOnline(): boolean;
  /** Reads session_member.multi_user (cached by the caller if it likes). */
  isMultiUser(): Promise<boolean>;
  now?(): Date;
}

export class IdLeaseError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; this.name = 'IdLeaseError'; }
}

export class IdLeaser {
  private deps: LeaseDeps;
  private chain: Promise<unknown> = Promise.resolve();
  private renewing = new Set<IdKind>();
  constructor(deps: LeaseDeps) { this.deps = deps; }

  /** Next id for `kind`, or null when this account is not multi-user (use the legacy generator). Serialised per device. */
  next(kind: IdKind): Promise<number | null> {
    const run = this.chain.then(() => this.take(kind));
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async load(): Promise<LeaseBlock[]> {
    const r = await this.deps.db.query('SELECT kind, from_id, to_id, next_id FROM id_leases ORDER BY kind, from_id');
    return (r.values || []).map((x) => ({ kind: x.kind as IdKind, from: Number(x.from_id), to: Number(x.to_id), next: Number(x.next_id) }));
  }

  private async take(kind: IdKind): Promise<number | null> {
  const tag = `[IdLease:${kind}#${Math.random().toString(36).slice(2, 6)}]`;
  const snap = (blocks: any[]) => JSON.stringify(blocks, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));

  const multiUser = await this.deps.isMultiUser();
  console.log(`${tag} start`, { multiUser, online: this.deps.isOnline(), renewing: [...this.renewing] });
  if (!multiUser) return null;

  let blocks = await this.load();
  console.log(`${tag} loaded blocks (before)`, snap(blocks));

  let taken = this.takeCapped(blocks, kind);
  console.log(`${tag} takeCapped #1`, taken ? { id: taken.id, block: taken.block } : null);

  if (!taken) {
    if (!this.deps.isOnline()) {
      console.warn(`${tag} exhausted locally and offline`);
      throw new IdLeaseError(MU_ERRORS.idLeaseExhausted, 'Connect once to keep adding.');
    }

    console.warn(`${tag} local blocks exhausted, calling renew()`);
    try {
      await this.renew(kind);
      console.log(`${tag} renew() finished OK`);
    } catch (e) {
      console.error(`${tag} renew() THREW`, e);
      throw e;
    }

    blocks = await this.load();
    console.log(`${tag} loaded blocks (after renew)`, snap(blocks));

    taken = this.takeCapped(blocks, kind);
    console.log(`${tag} takeCapped #2`, taken ? { id: taken.id, block: taken.block } : null);

    if (!taken) {
      console.error(`${tag} LIMIT THROWN after renew`, {
        kind,
        message: LIMIT_MESSAGE[kind],
        blocksAfterRenew: snap(blocks),
        blockCount: blocks.length,
      });
      throw new IdLeaseError('limit', LIMIT_MESSAGE[kind]);
    }
  }

  console.log(`${tag} UPDATE id_leases`, { kind, from: taken.block.from, newNext: taken.block.next, issuedId: taken.id });
  await this.deps.db.run('UPDATE id_leases SET next_id = ? WHERE kind = ? AND from_id = ?', [taken.block.next, kind, taken.block.from]);

  const needs = needsRenewal(taken.blocks, kind);
  console.log(`${tag} needsRenewal`, { needs, online: this.deps.isOnline(), alreadyRenewing: this.renewing.has(kind) });
  if (needs && this.deps.isOnline() && !this.renewing.has(kind)) {
    void this.renew(kind).catch((e) => console.error(`${tag} background renew FAILED`, e));
  }
  return taken.id;
}

  private takeCapped(blocks: LeaseBlock[], kind: IdKind): { id: number; block: LeaseBlock; blocks: LeaseBlock[] } | null {
    // clamp every block to the legacy cap before taking
    const clamped = blocks.map((b) => (b.kind === kind ? { ...b, to: Math.min(b.to, ID_CAPS[kind]) } : b));
    const t = takeId(clamped, kind);
    if (!t) return null;
    const block = t.blocks.find((b) => b.kind === kind && b.next - 1 === t.id) ?? t.blocks.find((b) => b.kind === kind && t.id >= b.from && t.id <= b.to)!;
    return { id: t.id, block, blocks: t.blocks };
  }

  /** Ask the server for another block and store it. Safe to call concurrently (one in flight per kind). */
  async renew(kind: IdKind): Promise<void> {
    if (this.renewing.has(kind)) return;
    this.renewing.add(kind);
    try {
      const { from, to } = await this.deps.call(kind, LEASE_SIZE[kind]);
      if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || to < from) throw new Error('bad lease from server');
      await this.deps.db.run('INSERT OR IGNORE INTO id_leases (kind, from_id, to_id, next_id, leased_at) VALUES (?, ?, ?, ?, ?)', [kind, from, to, from, (this.deps.now?.() ?? new Date()).toISOString()]);
      // drop used-up blocks of every kind so the table stays tiny
      const all = await this.load();
      const keep = new Set(pruneBlocks(all).map((b) => `${b.kind}:${b.from}`));
      for (const b of all) if (!keep.has(`${b.kind}:${b.from}`)) await this.deps.db.run('DELETE FROM id_leases WHERE kind = ? AND from_id = ?', [b.kind, b.from]);
    } finally {
      this.renewing.delete(kind);
    }
  }

  /** How many ids are left locally (UI hint: "12 invoices left offline"). */
  async remaining(kind: IdKind): Promise<number> {
    return (await this.load()).filter((b) => b.kind === kind).reduce((s, b) => s + Math.max(0, Math.min(b.to, ID_CAPS[kind]) - b.next + 1), 0);
  }
}
