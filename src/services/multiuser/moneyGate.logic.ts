// Contract 8 — pure decision logic of the money gate (no Firebase). The transactional wrapper in moneyGate.ts feeds it the
// documents it read inside the Firestore transaction. First come, first served: the first writer to reach the server wins.
import type { ConflictKind } from '../../types/multiuser.ts';
import { toMinor } from '../../types/multiuser.ts';

export interface FpRecord { paymentUid: string; invoiceKey: string; amount: number }
export interface NearRecord { fp: string; paymentUid: string; amount: number }

export type PaymentGateDecision =
  | { kind: 'apply' }
  | { kind: 'duplicate'; reason: 'same_fingerprint' | 'idempotent_retry' }
  | { kind: 'conflict'; conflict: ConflictKind; first: NearRecord };

export interface IncomingPayment {
  paymentUid: string;
  fp: string;
  nfp: string;
  source: 'paystack' | 'manual' | 'desk' | 'import';
}

/**
 * 1. exact fingerprint already recorded  -> duplicate (silently dropped; counted in audit as payment.dedupe)
 * 2. same invoice + same day, other fp    -> conflict (payment_amount, or paystack_vs_manual when either side is Paystack)
 * 3. otherwise                            -> apply
 */
export function decidePayment(
  existingFp: FpRecord | null,
  existingNear: NearRecord | null,
  incoming: IncomingPayment,
  existingNearSource?: IncomingPayment['source'],
): PaymentGateDecision {
  if (existingFp) {
    return { kind: 'duplicate', reason: existingFp.paymentUid === incoming.paymentUid ? 'idempotent_retry' : 'same_fingerprint' };
  }
  if (existingNear && existingNear.fp !== incoming.fp) {
    const involvesPaystack = incoming.source === 'paystack' || existingNearSource === 'paystack';
    return { kind: 'conflict', conflict: involvesPaystack ? 'paystack_vs_manual' : 'payment_amount', first: existingNear };
  }
  return { kind: 'apply' };
}

export interface InvoiceKeyRecord { invoiceId: number; total: number }
export type InvoiceGateDecision =
  | { kind: 'apply' }
  | { kind: 'duplicate' }
  | { kind: 'conflict'; conflict: 'invoice_amount'; first: InvoiceKeyRecord };

/** Same invoiceKey created twice: identical total -> drop the second; different total -> conflict, second held. */
export function decideInvoice(existing: InvoiceKeyRecord | null, incomingInvoiceId: number, incomingTotal: number): InvoiceGateDecision {
  if (!existing) return { kind: 'apply' };
  if (existing.invoiceId === incomingInvoiceId) return { kind: 'duplicate' };
  if (toMinor(existing.total) === toMinor(incomingTotal)) return { kind: 'duplicate' };
  return { kind: 'conflict', conflict: 'invoice_amount', first: existing };
}

/** After applying: did the applied payments cross the invoice total? Compared in minor units to avoid float drift. */
export function isOverpay(appliedAmounts: readonly number[], invoiceTotal: number): boolean {
  const paid = appliedAmounts.reduce((s, a) => s + toMinor(a), 0);
  return paid > toMinor(invoiceTotal);
}

/** Which status a payment gets before the gate: low roles create pending payments that an approver confirms. */
export function initialStatus(role: string): 'applied' | 'pending_approval' {
  return role === 'caretaker' ? 'pending_approval' : 'applied';
}
