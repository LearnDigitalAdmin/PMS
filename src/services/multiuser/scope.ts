// Contract 6 — how a member's reads are narrowed. Firestore cannot filter a list by a per-document get(), so scope is
// denormalised (officeId + assignedAgentUids on every doc). This module turns a member into the query constraint to use.
import type { PmsRole, ScopeMode } from '../../types/multiuser.ts';

export type ScopePlan =
  | { mode: 'account' }
  | { mode: 'office'; field: 'officeId'; op: '=='; value: string }
  | { mode: 'assigned'; field: 'assignedAgentUids'; op: 'array-contains'; value: string };

export interface ScopeMember { uid: string; role: PmsRole; officeId: string; scope: ScopeMode }

export function scopePlan(m: ScopeMember): ScopePlan {
  // Owner and accountant are account-wide (accountant is HO-level, read-only; rules enforce the read-only part).
  if (m.role === 'owner' || m.role === 'accountant' || m.role === 'manager') return { mode: 'account' };
  if (m.role === 'office_admin') return { mode: 'office', field: 'officeId', op: '==', value: m.officeId };
  // agent and caretaker
  if (m.scope === 'assigned' || m.role === 'caretaker') return { mode: 'assigned', field: 'assignedAgentUids', op: 'array-contains', value: m.uid };
  if (m.scope === 'office') return { mode: 'office', field: 'officeId', op: '==', value: m.officeId };
  return { mode: 'account' };
}

/** In-memory predicate with the same semantics as the query/rule, used for local SQLite rows and for tests. */
export function inScope(plan: ScopePlan, doc: { officeId?: string; assignedAgentUids?: readonly string[] }): boolean {
  if (plan.mode === 'account') return true;
  if (plan.mode === 'office') return (doc.officeId ?? 'HO') === plan.value;
  return (doc.assignedAgentUids ?? []).includes(plan.value);
}
