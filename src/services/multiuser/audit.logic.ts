// Append-only audit entries (contract 11, P1). Pure builder; the writer in audit.ts persists them.
import type { ActorRef, AuditEntry } from '../../types/multiuser.ts';

export function newUid(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  const hex = () => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
  return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-a${hex().slice(1)}-${hex()}${hex()}${hex()}`;
}

export function makeAudit(
  actor: ActorRef,
  action: string,
  entity: { kind: string; id: string | number },
  summary: string,
  opts?: { before?: unknown; after?: unknown; now?: Date },
): AuditEntry {
  const entry: AuditEntry = {
    id: newUid(),
    at: (opts?.now ?? new Date()).toISOString(),
    actor,
    officeId: actor.officeId,
    action,
    entity: { kind: entity.kind, id: String(entity.id) },
    summary: summary.slice(0, 200),
  };
  if (opts?.before !== undefined) entry.before = opts.before;
  if (opts?.after !== undefined) entry.after = opts.after;
  return entry;
}
