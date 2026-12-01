// The payment operations behind `money.*`: they change the LOCAL database through Database (which stamps, fingerprints and keeps
// invoice totals right), queue the live push, and let the money gate (moneySync) decide in the cloud. Contract 8, 18.
import { doc, updateDoc } from 'firebase/firestore';
import { database } from '../database/Database';
import type { RecordPaymentInput } from '../analytics/rows';
import { fdb, isOnline } from './firebase';
import { currentSession } from './runtime';
import { localPaymentOutcome } from './repo';
import { writeAudit } from './audit';
import { syncCoordinator } from '../sync/SyncCoordinator';

export type RecordOutcome = { result: 'applied' | 'pending' | 'duplicate' | 'conflict'; conflictId?: string };

export class MoneyError extends Error {
  code: string;
  constructor(code: string, message?: string) { super(message ?? code); this.code = code; }
}

/** Give the live push a moment (online only) so the screen can say what the gate decided; offline it stays queued. */
async function settle(uid: string, invoiceKey: string): Promise<RecordOutcome | null> {
  if (!isOnline() || !currentSession()?.multiUser) return null;
  try { await Promise.race([syncCoordinator.flush(), new Promise((r) => setTimeout(r, 6000))]); } catch { /* retried by the outbox */ }
  const o = await localPaymentOutcome(uid);
  if (!o.exists) return { result: 'duplicate' };
  if (o.status === 'held') {
    const row = (await database.db!.query(`SELECT id FROM conflicts_cache WHERE status = 'open' AND invoice_key = ? ORDER BY created_at DESC LIMIT 1`, [invoiceKey])).values?.[0] as { id?: string } | undefined;
    return { result: 'conflict', conflictId: row?.id };
  }
  return null;
}

export async function recordPayment(input: RecordPaymentInput): Promise<RecordOutcome> {
  const invoice = await database.getInvoiceById(input.invoiceId);
  if (!invoice) throw new MoneyError('not-found', 'Invoice not found');
  const created = await database.recordInvoicePayment(input.invoiceId, {
    amount: input.amount, paymentDate: input.paymentDate, paymentMethod: input.method, notes: input.notes, reference: input.reference,
  });
  database.queueLiveSync(invoice.propertyId, { invoiceId: invoice.id });
  void writeAudit(created.status === 'pending_approval' ? 'payment.recordPending' : 'payment.record', { kind: 'payment', id: created.uid ?? created.id },
    `Recorded KES ${input.amount} (${input.method}) on invoice ${invoice.invoiceNumber}`, { officeId: created.officeId });
  const key = `${invoice.propertyId}:${invoice.tenantId}:${invoice.billingMonth}`;
  const outcome = created.uid ? await settle(created.uid, key) : null;
  if (outcome) return outcome;
  return { result: created.status === 'pending_approval' ? 'pending' : 'applied' };
}

async function cloudStatus(uid: string, patch: Record<string, unknown>): Promise<void> {
  const s = currentSession();
  if (!s) return;
  const r = (await database.db!.query(
    `SELECT p.invoice_id FROM payments p WHERE p.uid = ?`, [uid])).values?.[0] as { invoice_id?: number } | undefined;
  if (!r?.invoice_id) return;
  await updateDoc(doc(fdb(), `users/${s.rootId}/invoices/${r.invoice_id}/payments/${uid}`), { ...patch, updatedAt: new Date().toISOString() });
}

export async function approvePending(uid: string): Promise<void> {
  if (!isOnline()) throw new MoneyError('offline', 'Connect to the internet to approve a payment.');
  const { invoiceId } = await database.approvePendingPayment(uid);
  await cloudStatus(uid, { status: 'applied' });
  const inv = await database.getInvoiceById(invoiceId);
  if (inv) database.queueLiveSync(inv.propertyId, { invoiceId });
  void writeAudit('payment.approve', { kind: 'payment', id: uid }, 'Approved a pending payment');
}

export async function reversePayment(uid: string, note: string): Promise<void> {
  if ((note ?? '').trim().length < 5) throw new MoneyError('note-required', 'A note of at least 5 characters is required.');
  const row = (await database.db!.query('SELECT invoice_id FROM payments WHERE uid = ?', [uid])).values?.[0] as { invoice_id?: number } | undefined;
  await database.reversePaymentByUid(uid, note.trim());
  const inv = row?.invoice_id ? await database.getInvoiceById(row.invoice_id) : null;
  if (inv) database.queueLiveSync(inv.propertyId, { invoiceId: inv.id });
  void writeAudit('payment.reverse', { kind: 'payment', id: uid }, `Reversed a payment: ${note.trim()}`);
}
