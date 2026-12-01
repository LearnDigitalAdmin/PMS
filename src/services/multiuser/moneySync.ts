/* eslint-disable @typescript-eslint/no-explicit-any -- SQLite rows and Firestore documents are untyped at this boundary */
// Upload side of the money gate, called by FirebaseSync for multi-user roots (contract 8.2, 18). Invoices that are new to the
// cloud and payments that are not in the cloud yet go through the Firestore transaction in moneyGate.ts; the outcome is applied
// to the LOCAL database (a duplicate is dropped, a conflict is held and the invoice totals recomputed).
import { serverTimestamp } from 'firebase/firestore';
import { database } from '../database/Database';
import type { Invoice, Property } from '../database/Database';
import type { ActorRef } from '../../types/multiuser';
import { currentSession } from './runtime';
import { actorOf } from './stamp';
import { submitInvoice, submitPayment } from './moneyGate';
import { payFingerprint, nearFingerprint, invoiceKeyHash } from './fingerprint';
import { invoiceKey as muInvoiceKey } from '../../types/multiuser';

type Row = Record<string, any>;
const jsonArr = (v: unknown): string[] => { try { const a = JSON.parse(String(v ?? '[]')); return Array.isArray(a) ? a.map(String) : []; } catch { return []; } };
const jsonObj = (v: unknown): ActorRef | null => { try { return v ? (JSON.parse(String(v)) as ActorRef) : null; } catch { return null; } };
const day = (d: unknown) => String(d ?? '').slice(0, 10);

async function invoiceRow(id: number): Promise<Row | undefined> {
  return ((await database.db!.query('SELECT * FROM invoices WHERE id = ?', [id])).values || [])[0];
}

/** Create a NEW invoice in the cloud through the invoice gate. 'applied' = it is in the cloud now; anything else = do not upload. */
export async function createInvoiceViaGate(rootId: string, invoice: Invoice, property: Property): Promise<'applied' | 'idempotent' | 'duplicate' | 'conflict'> {
  const s = currentSession();
  if (!s) return 'applied';
  const row = await invoiceRow(invoice.id);
  if (!row) return 'applied';
  const key = muInvoiceKey(invoice.propertyId, invoice.tenantId, invoice.billingMonth);
  const actor = actorOf(s);
  const created = jsonObj(row.created_by);
  const doc = {
    ...invoice, userId: Number(rootId), tenantId: invoice.tenantId, propertyId: property.id, localId: invoice.id,
    ...(property.ownerId ? { ownerId: property.ownerId } : {}),
    uid: row.uid, invoiceKeyHash: row.invoice_key_hash || invoiceKeyHash(key),
    officeId: row.office_id || 'HO', assignedAgentUids: jsonArr(row.assigned_agent_uids),
    createdBy: created && created.uid === actor.uid ? created : actor, updatedBy: actor, rev: 1, updatedAt: new Date().toISOString(),
    status: invoice.isPaid ? 'paid' : invoice.amountPaid > 0 ? 'partial' : 'unpaid',
    lastSyncTime: serverTimestamp(), lastModified: new Date().toISOString(),
  } as Record<string, unknown>;
  const r = await submitInvoice({
    rootId, invoiceId: invoice.id, invoiceKey: key, keyHash: String(doc.invoiceKeyHash), propertyId: property.id, total: invoice.totalAmount, actor, officeId: String(doc.officeId), doc,
  });
  if (r.result === 'applied') return 'applied';
  if (r.result === 'duplicate') {
    if (r.idempotent) return 'idempotent';
    // the same tenant+month invoice already exists under another id with the same total: drop this one if nothing was recorded on it
    const paid = ((await database.db!.query('SELECT COUNT(*) AS n FROM payments WHERE invoice_id = ?', [invoice.id])).values || [])[0]?.n ?? 0;
    if (Number(paid) === 0) await database.db!.run('DELETE FROM invoices WHERE id = ?', [invoice.id]);
    else await database.db!.run('UPDATE invoices SET has_open_conflict = 1 WHERE id = ?', [invoice.id]);
    return 'duplicate';
  }
  await database.db!.run('UPDATE invoices SET has_open_conflict = 1 WHERE id = ?', [invoice.id]);
  await database.db!.run(`INSERT OR REPLACE INTO conflicts_cache (id, status, office_id, invoice_key, json, created_at) VALUES (?, 'open', ?, ?, ?, ?)`,
    [r.conflictId, String(doc.officeId), key, JSON.stringify({ id: r.conflictId, kind: 'invoice_amount' }), new Date().toISOString()]);
  return 'conflict';
}

export interface MoneyUploadStats { applied: number; duplicates: number; conflicts: number }

/** Push this invoice's not-yet-uploaded payments through the payment gate. */
export async function uploadPaymentsViaGate(rootId: string, invoice: Invoice, property: Property): Promise<MoneyUploadStats> {
  const stats: MoneyUploadStats = { applied: 0, duplicates: 0, conflicts: 0 };
  const s = currentSession();
  if (!s) return stats;
  const actor = actorOf(s);
  const rows = ((await database.db!.query(
    `SELECT * FROM payments WHERE invoice_id = ? AND COALESCE(cloud_synced, 0) = 0 AND COALESCE(status, 'applied') IN ('applied', 'pending_approval') ORDER BY id`, [invoice.id])).values || []) as Row[];
  for (const p of rows) {
    const key = String(p.invoice_key || muInvoiceKey(invoice.propertyId, invoice.tenantId, invoice.billingMonth));
    const date = day(p.payment_date);
    const fpIn = { rootId, invoiceKey: key, amount: Number(p.amount), paymentDate: date, method: String(p.payment_method ?? ''), reference: p.reference ?? '' };
    const fp = p.fp || payFingerprint(fpIn);
    const nfp = p.nfp || nearFingerprint(fpIn);
    const created = jsonObj(p.created_by);
    const createdBy = created && created.uid === actor.uid ? created : actor;
    const officeId = String(p.office_id || 'HO');
    const doc = {
      id: p.id, invoiceId: invoice.id, amount: Number(p.amount), paymentDate: date, paymentMethod: p.payment_method ?? '', notes: p.notes ?? '', createdAt: p.created_at,
      userId: Number(rootId), tenantId: invoice.tenantId, propertyId: property.id, localId: p.id,
      ...(property.ownerId ? { ownerId: property.ownerId } : {}),
      uid: p.uid, invoiceKey: key, fp, nfp, method: p.payment_method ?? '', reference: p.reference ?? '', source: p.source ?? 'manual',
      status: p.status ?? 'applied', ...(p.reversal_of ? { reversalOf: p.reversal_of } : {}),
      officeId, assignedAgentUids: jsonArr(p.assigned_agent_uids), createdBy, updatedBy: actor, rev: 1, updatedAt: new Date().toISOString(),
      lastSyncTime: serverTimestamp(), lastModified: new Date().toISOString(),
    } as Record<string, unknown>;
    try {
      const r = await submitPayment({
        rootId, uid: String(p.uid), fp, nfp, invoiceId: invoice.id, invoiceKey: key, propertyId: property.id, amount: Number(p.amount), paymentDate: date,
        method: String(p.payment_method ?? ''), reference: p.reference || undefined, source: (p.source ?? 'manual') as 'manual', actor, officeId, doc,
      });
      if (r.result === 'applied' || (r.result === 'duplicate' && r.idempotent)) {
        await database.db!.run('UPDATE payments SET cloud_synced = 1, fp = ?, nfp = ? WHERE uid = ?', [fp, nfp, p.uid]);
        stats.applied++;
      } else if (r.result === 'duplicate') {
        await database.settleGatedPayment(String(p.uid), 'delete');
        stats.duplicates++;
      } else {
        await database.settleGatedPayment(String(p.uid), 'held');
        await database.db!.run(`INSERT OR REPLACE INTO conflicts_cache (id, status, office_id, invoice_key, json, created_at) VALUES (?, 'open', ?, ?, ?, ?)`,
          [r.conflictId, officeId, key, JSON.stringify({ id: r.conflictId, kind: 'payment_amount' }), new Date().toISOString()]);
        stats.conflicts++;
      }
    } catch (e) {
      // offline, denied or a transient error: the row stays cloud_synced = 0 and goes again on the next sync
      console.warn(`payment ${p.uid} not uploaded yet:`, e);
    }
  }
  return stats;
}
