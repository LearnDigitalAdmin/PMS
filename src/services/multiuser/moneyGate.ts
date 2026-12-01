// Contract 8.2 — the first-come-first-served gate. One Firestore TRANSACTION per payment / invoice: it reads the key documents,
// decides with the pure logic (moneyGate.logic.ts) and writes the key docs + the payment in the same commit, which is exactly
// what the security rules demand (existsAfter). The loser of a race never gets a key: it records a syncConflict instead.
import { doc, runTransaction } from 'firebase/firestore';
import type { ActorRef, ConflictKind, Contender, SyncConflict } from '../../types/multiuser';
import { decideInvoice, decidePayment } from './moneyGate.logic';
import { fdb } from './firebase';

export type PaymentGateResult =
  | { result: 'applied' }
  | { result: 'duplicate'; idempotent: boolean }
  | { result: 'conflict'; conflictId: string };

export interface PaymentToSubmit {
  rootId: string;
  uid: string;
  fp: string;
  nfp: string;
  invoiceId: number;
  invoiceKey: string;
  propertyId: number;
  amount: number;
  paymentDate: string;
  method: string;
  reference?: string;
  source: 'paystack' | 'manual' | 'desk' | 'import';
  actor: ActorRef;
  officeId: string;
  /** The full Firestore payment document (everything the app stores; the gate adds nothing to it). */
  doc: Record<string, unknown>;
}

const nowIso = () => new Date().toISOString();
const clean = <T extends Record<string, unknown>>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

function contenderOf(p: PaymentToSubmit): Contender {
  return clean({ actor: p.actor, at: nowIso(), source: p.source, amount: p.amount, paymentDate: p.paymentDate, method: p.method, reference: p.reference, payload: p.doc }) as Contender;
}

export async function submitPayment(p: PaymentToSubmit): Promise<PaymentGateResult> {
  const db = fdb();
  const base = `users/${p.rootId}`;
  const fpRef = doc(db, `${base}/paymentKeys/${p.fp}`);
  const nearRef = doc(db, `${base}/paymentNear/${p.nfp}`);
  const payRef = doc(db, `${base}/invoices/${p.invoiceId}/payments/${p.uid}`);
  const conflictId = `c-${p.uid}`;                                   // deterministic: a retried transaction never creates a second conflict
  return runTransaction(db, async (tx) => {
    const [fpSnap, nearSnap] = await Promise.all([tx.get(fpRef), tx.get(nearRef)]);
    const fpData = fpSnap.exists() ? (fpSnap.data() as { paymentUid: string; invoiceKey: string; amount: number }) : null;
    const nearData = nearSnap.exists() ? (nearSnap.data() as { fp: string; paymentUid: string; amount: number; source?: PaymentToSubmit['source']; method?: string; paymentDate?: string; actor?: ActorRef; at?: string }) : null;
    const d = decidePayment(fpData, nearData, { paymentUid: p.uid, fp: p.fp, nfp: p.nfp, source: p.source }, nearData?.source);
    if (d.kind === 'duplicate') return { result: 'duplicate', idempotent: d.reason === 'idempotent_retry' } as PaymentGateResult;
    if (d.kind === 'conflict') {
      const first: Contender = clean({
        actor: nearData?.actor ?? { uid: 'unknown', role: 'system', officeId: p.officeId }, at: nearData?.at ?? nowIso(), source: nearData?.source ?? 'manual',
        amount: d.first.amount, paymentDate: nearData?.paymentDate ?? p.paymentDate, method: nearData?.method, payload: { paymentUid: d.first.paymentUid, fp: d.first.fp },
      }) as Contender;
      const conflict: SyncConflict = {
        id: conflictId, kind: d.conflict as ConflictKind, invoiceKey: p.invoiceKey, propertyId: p.propertyId, officeId: p.officeId,
        first, second: contenderOf(p), status: 'open', createdAt: nowIso(), nag: { count: 0, lastAt: null, level: 0, escalatedAt: null },
      };
      tx.set(doc(db, `${base}/syncConflicts/${conflictId}`), conflict as unknown as Record<string, unknown>);
      return { result: 'conflict', conflictId } as PaymentGateResult;
    }
    const meta = { source: p.source, method: p.method, paymentDate: p.paymentDate };
    tx.set(fpRef, clean({ paymentUid: p.uid, invoiceKey: p.invoiceKey, invoiceId: p.invoiceId, amount: p.amount, at: nowIso(), actor: p.actor, ...meta }));
    tx.set(nearRef, clean({ fp: p.fp, paymentUid: p.uid, amount: p.amount, at: nowIso(), actor: p.actor, ...meta }));
    tx.set(payRef, clean(p.doc));
    return { result: 'applied' } as PaymentGateResult;
  });
}

export type InvoiceGateResult =
  | { result: 'applied' }
  | { result: 'duplicate'; existingInvoiceId: number; idempotent: boolean }
  | { result: 'conflict'; conflictId: string };

export interface InvoiceToSubmit {
  rootId: string;
  invoiceId: number;
  invoiceKey: string;
  keyHash: string;
  propertyId: number;
  total: number;
  actor: ActorRef;
  officeId: string;
  doc: Record<string, unknown>;
}

export async function submitInvoice(i: InvoiceToSubmit): Promise<InvoiceGateResult> {
  const db = fdb();
  const base = `users/${i.rootId}`;
  const keyRef = doc(db, `${base}/invoiceKeys/${i.keyHash}`);
  const invRef = doc(db, `${base}/invoices/${i.invoiceId}`);
  const conflictId = `c-inv-${i.invoiceId}`;
  return runTransaction(db, async (tx) => {
    const keySnap = await tx.get(keyRef);
    const existing = keySnap.exists() ? (keySnap.data() as { invoiceId: number; total: number; actor?: ActorRef; at?: string }) : null;
    const d = decideInvoice(existing ? { invoiceId: existing.invoiceId, total: existing.total } : null, i.invoiceId, i.total);
    if (d.kind === 'duplicate') return { result: 'duplicate', existingInvoiceId: existing!.invoiceId, idempotent: existing!.invoiceId === i.invoiceId } as InvoiceGateResult;
    if (d.kind === 'conflict') {
      const conflict: SyncConflict = {
        id: conflictId, kind: 'invoice_amount', invoiceKey: i.invoiceKey, propertyId: i.propertyId, officeId: i.officeId,
        first: clean({ actor: existing?.actor ?? { uid: 'unknown', role: 'system', officeId: i.officeId }, at: existing?.at ?? nowIso(), source: 'invoice', amount: d.first.total, payload: { invoiceId: d.first.invoiceId } }) as Contender,
        second: clean({ actor: i.actor, at: nowIso(), source: 'invoice', amount: i.total, payload: i.doc }) as Contender,
        status: 'open', createdAt: nowIso(), nag: { count: 0, lastAt: null, level: 0, escalatedAt: null },
      };
      tx.set(doc(db, `${base}/syncConflicts/${conflictId}`), conflict as unknown as Record<string, unknown>);
      return { result: 'conflict', conflictId } as InvoiceGateResult;
    }
    tx.set(keyRef, { invoiceKey: i.invoiceKey, invoiceId: i.invoiceId, total: i.total, at: nowIso(), actor: i.actor });
    tx.set(invRef, clean(i.doc));
    return { result: 'applied' } as InvoiceGateResult;
  });
}
