// Pure helpers the data layer uses to stamp new rows (contract 6, 8, 18.11). No database, no Firebase: unit-testable.
import { HO_OFFICE_ID, invoiceKey, toMinor } from '../../types/multiuser.ts';
import type { ActorRef, PaymentSource, PaymentStatus, PmsRole, ScopeMode } from '../../types/multiuser.ts';
import { payFingerprint, nearFingerprint } from './fingerprint.ts';
import { initialStatus } from './moneyGate.logic.ts';
import { newUid } from './audit.logic.ts';

export interface SessionLite {
  rootId: string;
  uid: string;
  role: PmsRole;
  officeId: string;
  scope: ScopeMode;
  multiUser: boolean;
  deviceId?: string;
}

export function actorOf(s: SessionLite): ActorRef {
  const a: ActorRef = { uid: s.uid, role: s.role, officeId: s.officeId || HO_OFFICE_ID };
  if (s.deviceId) a.deviceId = s.deviceId;
  return a;
}

export interface RowStamp { office_id: string; assigned_agent_uids: string; created_by: string; updated_by: string }

/**
 * Column values for a NEW row. `null` on an account that is not multi-user: the row then keeps the DB defaults
 * (office 'HO', no assignees, no actor), exactly as before multi-user existed.
 * `inherit` = scope of the parent (a tenant/unit/invoice copies its property's office and assignees).
 */
export function stampFor(s: SessionLite | null, inherit?: { officeId?: string | null; assignedAgentUids?: readonly string[] | null }): RowStamp | null {
  if (!s || !s.multiUser) return null;
  const actor = JSON.stringify(actorOf(s));
  // A property created by an office-scoped member belongs to that office; the owner/manager create at HO unless told otherwise.
  const officeId = inherit?.officeId || s.officeId || HO_OFFICE_ID;
  return { office_id: officeId, assigned_agent_uids: JSON.stringify(inherit?.assignedAgentUids ?? []), created_by: actor, updated_by: actor };
}

export interface PaymentIdentityInput {
  rootId: string;
  propertyId: number;
  tenantId: number;
  billingMonth: string;
  amount: number;
  paymentDate: string;   // YYYY-MM-DD
  method: string;
  reference?: string | null;
  source?: PaymentSource;
}
export interface PaymentIdentity {
  uid: string; invoice_key: string; fp: string; nfp: string;
  source: PaymentSource; status: PaymentStatus; reference: string;
}

/** Identity of a new payment row. Always computed (single-user accounts too) so converting to multi-user needs no backfill for new rows. */
export function paymentIdentity(s: SessionLite | null, i: PaymentIdentityInput): PaymentIdentity {
  const key = invoiceKey(i.propertyId, i.tenantId, i.billingMonth);
  const date = String(i.paymentDate).slice(0, 10);
  const fpIn = { rootId: i.rootId, invoiceKey: key, amount: i.amount, paymentDate: date, method: i.method, reference: i.reference ?? '' };
  return {
    uid: newUid().replace(/-/g, ''),
    invoice_key: key,
    fp: payFingerprint(fpIn),
    nfp: nearFingerprint(fpIn),
    source: i.source ?? 'manual',
    // a caretaker's cash is only a pending record until an approver confirms it (contract 4); everyone else applies at once
    status: s?.multiUser ? initialStatus(s.role) : 'applied',
    reference: i.reference ?? '',
  };
}

/** Only applied payments move invoice totals and accounting (contract 18.11). Legacy rows without a status are applied. */
export const APPLIED_SQL = `COALESCE(status, 'applied') = 'applied'`;

/** Invoice number on an account with offices: unique because the invoice id is leased (contract 7). Legacy numbering otherwise. */
export function officeInvoiceNumber(officeCode: string | null | undefined, invoiceId: number, now: Date = new Date()): string | null {
  if (!officeCode) return null;
  const yy = String(now.getFullYear()).slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  return `INV-${officeCode.toUpperCase()}-${yy}${mm}-${invoiceId}`;
}

/** True when this payment should change the invoice totals right now. */
export function movesInvoice(status: PaymentStatus): boolean {
  return status === 'applied';
}

/** Amount helper used by reversals: a client-side reversal is a NEGATIVE applied row linked to the original (contract 18.11). */
export function reversalAmount(original: number): number {
  return -Math.abs(toMinor(original) / 100);
}
