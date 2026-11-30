// Contract 7 — leased ID blocks. Pure allocator over a list of blocks; storage (SQLite) and the pmsLeaseIds callable live in
// idLease.ts. A block is the inclusive range [from, to]; `next` is the next unused id.
export type IdKind = 'property' | 'unit' | 'tenant' | 'invoice';

export interface LeaseBlock { kind: IdKind; from: number; to: number; next: number }

export const LEASE_SIZE: Record<IdKind, number> = { property: 20, unit: 100, tenant: 100, invoice: 200 };
export const RENEW_BELOW = 0.25; // renew when less than 25% of the block is left

export function remaining(b: LeaseBlock): number {
  return Math.max(0, b.to - b.next + 1);
}

/** Take the next id of `kind` from the first block that still has room. Returns null when every block is exhausted. */
export function takeId(blocks: readonly LeaseBlock[], kind: IdKind): { id: number; blocks: LeaseBlock[] } | null {
  const next = blocks.map((b) => ({ ...b }));
  for (const b of next) {
    if (b.kind === kind && b.next <= b.to) {
      const id = b.next;
      b.next += 1;
      return { id, blocks: next };
    }
  }
  return null;
}

export function totalRemaining(blocks: readonly LeaseBlock[], kind: IdKind): number {
  return blocks.filter((b) => b.kind === kind).reduce((s, b) => s + remaining(b), 0);
}

/** True when the device should ask the server for another block (online only). */
export function needsRenewal(blocks: readonly LeaseBlock[], kind: IdKind): boolean {
  return totalRemaining(blocks, kind) < LEASE_SIZE[kind] * RENEW_BELOW;
}

/** Drop fully used blocks so the local table stays tiny. */
export function pruneBlocks(blocks: readonly LeaseBlock[]): LeaseBlock[] {
  return blocks.filter((b) => b.next <= b.to);
}
