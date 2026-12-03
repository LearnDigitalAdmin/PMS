/* eslint-disable @typescript-eslint/no-explicit-any -- SQLite rows and Firestore documents are untyped at this boundary */
// Scoped reads from the LOCAL SQLite (the app is local-first): what the screens call through `scoped.*`. Every query narrows to
// the signed-in member's scope (contract 6) using the same plan the Firestore rules enforce, so a member's device only ever holds
// and shows what they may see. Maps database rows to AI2's row types (src/services/analytics/rows.ts).
import type { ScopePlan } from './scope';
import type { SqlDb } from './schema';
import type { PaymentStatus } from '../../types/multiuser';
import type { InvoiceRow, PaymentRow, PropertyRow, TenantRow, TenantStatus, Screening } from '../analytics/rows';

type Row = Record<string, any>;
let DB: SqlDb | null = null;
let PLAN: () => ScopePlan = () => ({ mode: 'account' });
/** Wire the repository to a database and to the signed-in member's scope (done once by the session layer; tests pass SQLite). */
export function configureRepo(db: SqlDb, plan: () => ScopePlan): void { DB = db; PLAN = plan; }
const q = async (sql: string, params: unknown[] = []): Promise<Row[]> => {
  if (!DB) throw new Error('repo not configured');
  return ((await DB.query(sql, params)).values || []) as Row[];
};

const jsonArr = (v: unknown): string[] => { try { const a = JSON.parse(String(v ?? '[]')); return Array.isArray(a) ? a.map(String) : []; } catch { return []; } };
const jsonObj = <T,>(v: unknown): T | undefined => { try { return v ? (JSON.parse(String(v)) as T) : undefined; } catch { return undefined; } };

/** SQL fragment + params restricting `alias` rows (which carry office_id / assigned_agent_uids) to the member's scope. */
export function scopeSql(alias: string, plan: ScopePlan = PLAN()): { sql: string; params: unknown[] } {
  if (plan.mode === 'account') return { sql: '1 = 1', params: [] };
  if (plan.mode === 'office') return { sql: `COALESCE(${alias}.office_id, 'HO') = ?`, params: [plan.value] };
  return { sql: `${alias}.assigned_agent_uids LIKE ?`, params: [`%"${plan.value}"%`] };
}

export async function listProperties(f?: { officeId?: string }): Promise<PropertyRow[]> {
  const sc = scopeSql('p');
  const where = [sc.sql, 'p.is_restricted = 0']; const params: unknown[] = [...sc.params];
  if (f?.officeId) { where.push(`COALESCE(p.office_id, 'HO') = ?`); params.push(f.officeId); }
  const props = await q(`SELECT p.* FROM properties p WHERE ${where.join(' AND ')} ORDER BY p.name COLLATE NOCASE`, params);
  const out: PropertyRow[] = [];
  for (const p of props) {
    const units = await q('SELECT id, unit_number, rent_amount, status FROM units WHERE property_id = ? ORDER BY unit_number', [p.id]);
    out.push({
      id: p.id, name: p.name, officeId: p.office_id || 'HO', assignedAgentUids: jsonArr(p.assigned_agent_uids), notes: p.description || undefined,
      units: units.map((u) => ({ id: u.id, label: String(u.unit_number ?? ''), rent: Number(u.rent_amount ?? 0), occupied: u.status === 'occupied' })),
    });
  }
  return out;
}

export async function listTenants(f?: { propertyId?: number; officeId?: string; status?: string; q?: string }, sensitive = false): Promise<TenantRow[]> {
  const sc = scopeSql('t');
  const where = [sc.sql, 't.is_restricted = 0']; const params: unknown[] = [...sc.params];
  if (f?.propertyId) { where.push('t.property_id = ?'); params.push(f.propertyId); }
  if (f?.officeId) { where.push(`COALESCE(t.office_id, 'HO') = ?`); params.push(f.officeId); }
  const rows = await q(
    `SELECT t.*, p.name AS property_name,
            COALESCE((SELECT SUM(MAX(0, i.total_amount - i.amount_paid)) FROM invoices i WHERE i.tenant_id = t.id), 0) AS balance,
            EXISTS (SELECT 1 FROM move_out_requests m WHERE m.tenant_id = t.id AND m.status = 'pending') AS has_notice
       FROM tenants t JOIN properties p ON p.id = t.property_id
      WHERE ${where.join(' AND ')} ORDER BY t.name COLLATE NOCASE`, params);
  const needle = f?.q?.trim().toLowerCase();
  const mapped: TenantRow[] = rows.map((t) => {
    const status: TenantStatus = !t.is_active ? 'moved_out' : t.has_notice ? 'notice' : Number(t.balance) > 0 ? 'arrears' : 'active';
    const row: TenantRow = {
      id: t.id, name: t.name, phone: t.phone || '', propertyId: t.property_id, propertyName: t.property_name, unit: String(t.unit_number ?? ''),
      officeId: t.office_id || 'HO', rent: Number(t.rent_amount ?? 0), status, balance: Number(t.balance ?? 0), moveInDate: String(t.lease_start ?? ''),
      assignedAgentUids: jsonArr(t.assigned_agent_uids),
    };
    if (sensitive) row.screening = jsonObj<Screening>(t.screening);
    return row;
  });
  return mapped.filter((t) => (!f?.status || t.status === f.status) && (!needle || `${t.name} ${t.unit} ${t.phone} ${t.propertyName}`.toLowerCase().includes(needle)));
}

export async function listInvoices(f?: { tenantId?: number; propertyId?: number; officeId?: string; month?: string }): Promise<InvoiceRow[]> {
  const sc = scopeSql('i');
  const where = [sc.sql]; const params: unknown[] = [...sc.params];
  if (f?.tenantId) { where.push('i.tenant_id = ?'); params.push(f.tenantId); }
  if (f?.propertyId) { where.push('i.property_id = ?'); params.push(f.propertyId); }
  if (f?.officeId) { where.push(`COALESCE(i.office_id, 'HO') = ?`); params.push(f.officeId); }
  if (f?.month) { where.push("(CASE WHEN i.billing_month LIKE 'ONCE-%' THEN substr(COALESCE(i.due_date, i.created_at), 1, 7) ELSE i.billing_month END) = ?"); params.push(f.month); }
  const rows = await q(
    `SELECT i.*, t.name AS tenant_name, t.unit_number FROM invoices i JOIN tenants t ON t.id = i.tenant_id
      WHERE ${where.join(' AND ')} ORDER BY i.billing_month DESC, i.id DESC`, params);
  return rows.map((i) => ({
    id: i.id, number: i.invoice_number, tenantId: i.tenant_id, tenantName: i.tenant_name, propertyId: i.property_id, officeId: i.office_id || 'HO',
    unit: String(i.unit_number ?? ''), billingMonth: i.billing_month, dueDate: String(i.due_date ?? ''), total: Number(i.total_amount ?? 0), amountPaid: Number(i.amount_paid ?? 0),
  }));
}

export async function listPayments(f?: { tenantId?: number; propertyId?: number; officeId?: string; status?: string; q?: string }): Promise<PaymentRow[]> {
  const sc = scopeSql('p');
  const where = [sc.sql]; const params: unknown[] = [...sc.params];
  if (f?.tenantId) { where.push('i.tenant_id = ?'); params.push(f.tenantId); }
  if (f?.propertyId) { where.push('i.property_id = ?'); params.push(f.propertyId); }
  if (f?.officeId) { where.push(`COALESCE(p.office_id, 'HO') = ?`); params.push(f.officeId); }
  if (f?.status) { where.push(`COALESCE(p.status, 'applied') = ?`); params.push(f.status); }
  const rows = await q(
    `SELECT p.*, i.tenant_id, i.property_id, i.billing_month, t.name AS tenant_name, t.unit_number, pr.name AS property_name,
            EXISTS (SELECT 1 FROM conflicts_cache c WHERE c.status = 'open' AND c.invoice_key = p.invoice_key) AS conflict_open
       FROM payments p JOIN invoices i ON i.id = p.invoice_id JOIN tenants t ON t.id = i.tenant_id JOIN properties pr ON pr.id = i.property_id
      WHERE ${where.join(' AND ')} ORDER BY p.payment_date DESC, p.id DESC`, params);
  const needle = f?.q?.trim().toLowerCase();
  return rows.map((p): PaymentRow => ({
    uid: String(p.uid), invoiceId: p.invoice_id, invoiceKey: String(p.invoice_key ?? ''), tenantId: p.tenant_id, tenantName: p.tenant_name, unit: String(p.unit_number ?? ''),
    propertyId: p.property_id, propertyName: p.property_name, officeId: p.office_id || 'HO', amount: Number(p.amount), paymentDate: String(p.payment_date).slice(0, 10),
    method: String(p.payment_method ?? ''), reference: p.reference || undefined, source: (p.source ?? 'manual') as PaymentRow['source'], status: (p.status ?? 'applied') as PaymentStatus,
    hasOpenConflict: !!p.has_open_conflict || !!p.conflict_open, recordedBy: jsonObj<{ uid?: string }>(p.created_by)?.uid, notes: p.notes || undefined,
  })).filter((p) => !needle || `${p.tenantName} ${p.unit} ${p.reference ?? ''}`.toLowerCase().includes(needle));
}

export async function setScreening(tenantId: number, s: Screening): Promise<void> {
  if (!DB) throw new Error('repo not configured');
  await DB.run('UPDATE tenants SET screening = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [JSON.stringify(s), tenantId]);
}

export async function localPaymentOutcome(uid: string): Promise<{ exists: boolean; status?: PaymentStatus; invoiceKey?: string }> {
  const r = await q('SELECT status, invoice_key FROM payments WHERE uid = ?', [uid]);
  return r[0] ? { exists: true, status: (r[0].status ?? 'applied') as PaymentStatus, invoiceKey: r[0].invoice_key } : { exists: false };
}
