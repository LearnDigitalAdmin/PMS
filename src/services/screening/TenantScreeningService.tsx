// services/screening/TenantScreeningService.tsx
// LOCAL tenant screening for the landlord's own tenant list: the same scoring model (PYS-2.0) the server uses for the credit
// ledger, computed on this device from this account's invoices and dated payments, and kept in the local quick-view table.
//
// Nothing is uploaded from here any more. The old version wrote every tenant's name, phone, email and full payment history to a
// shared Firestore `screening` collection that any signed-in user could read. The credit ledger is now built on the server from
// the invoices and payments this app already syncs (users/{uid}/invoices), so it updates on every transaction by itself.
import { database, setInvoicePaymentHook } from '../database/Database';
import type { Tenant } from '../database/Database';
import { firebaseSyncService } from '../database/FirebaseSync';
import { computeCredit, dataHealth, type CreditResult, type Obligation, type Pay } from './creditEngine';

const DAY = 86_400_000;
const SCREENING_INTERVAL_MS = 24 * 60 * 60 * 1000;

const asMs = (v: unknown): number | null => { if (!v) return null; const t = Date.parse(String(v)); return Number.isFinite(t) ? t : null; };

/** Local obligations for one tenant: every invoice with a due date, and the dated payments applied to it (reconciled to amount_paid). */
export async function obligationsForTenant(tenantId: number, now = Date.now()): Promise<{ list: Obligation[]; lastActivityAt: number | null }> {
  const invoices = await database.getInvoices({ tenantId });
  const rows = await database.getAppliedPaymentsForInvoices(invoices.map((i) => i.id));
  const list: Obligation[] = [];
  let last: number | null = null;
  for (const inv of invoices) {
    const dueAt = asMs(inv.dueDate), billed = Number(inv.totalAmount) || 0;
    if (!dueAt || billed <= 0) continue;
    let pays: Pay[] = rows.filter((r) => r.invoiceId === inv.id).map((r) => ({ at: asMs(r.paymentDate) ?? 0, amount: r.amount })).filter((p) => p.at > 0 && p.amount > 0).sort((a, b) => a.at - b.at);
    let have = pays.reduce((s, p) => s + p.amount, 0);
    const total = Number(inv.amountPaid) || 0;
    while (pays.length && have > total + 1) { have -= pays[pays.length - 1].amount; pays = pays.slice(0, -1); }   // a reversal: drop the newest first
    if (total > have + 1) pays.push({ at: asMs(inv.paidDate) ?? asMs((inv as any).updatedAt) ?? now, amount: Math.round((total - have) * 100) / 100 });
    for (const p of pays) if (p.at <= now) last = Math.max(last ?? 0, p.at);
    if (dueAt <= now) last = Math.max(last ?? 0, dueAt);
    list.push({ id: String(inv.id), month: String(inv.billingMonth || '').slice(0, 7), dueAt, billed, pays, verified: true });
  }
  return { list, lastActivityAt: last };
}

/** Indicative score for history typed in by hand. Never signed, never shared: the signed report comes from the server. */
export function scoreManual(rows: Array<{ month: string; dueDate?: string; billed: number; paid: number; paidDate?: string }>, now = Date.now()): CreditResult {
  const at = (d: string) => Date.parse(`${d}T12:00:00+03:00`);
  return computeCredit(rows.map((r) => ({ id: `manual:${r.month}`, month: r.month, dueAt: at(r.dueDate || `${r.month}-05`), billed: r.billed, pays: r.paid > 0 && r.paidDate ? [{ at: at(r.paidDate), amount: r.paid }] : [], verified: false })), now);
}

const flagsOf = (r: CreditResult): string[] => {
  const f: string[] = [], m = r.metrics;
  if (m.openCount > 0) f.push('overdue_rent');
  if (m.buckets.d31_60 + m.buckets.d61_90 + m.buckets.d90p > 0) f.push('payments_over_30_days_late');
  if (m.partialRate >= 0.15) f.push('frequent_partial_payments');
  if (m.trend === 'declining') f.push('payment_delays_worsening');
  if (m.longestMissStreak >= 2) f.push('repeated_missed_payments');
  return f;
};

export class TenantScreeningService {
  private static instance: TenantScreeningService;
  private miningInProgress = false;
  static getInstance(): TenantScreeningService { if (!this.instance) this.instance = new TenantScreeningService(); return this.instance; }

  async performScreeningMining(userId: number): Promise<void> {
    if (this.miningInProgress) return;
    try {
      this.miningInProgress = true;
      const tenants = await this.getAllUserTenants(userId);
      const scored: Array<{ id: number; score: number }> = [];
      for (const t of tenants) {
        try { const s = await this.mineTenant(t); if (s !== null) scored.push({ id: t.id, score: s }); } catch (e) { console.error(`Screening failed for tenant ${t.id}:`, e); }
      }
      await this.writePercentiles(scored);
      localStorage.setItem('lastScreeningMining', new Date().toISOString());
    } finally { this.miningInProgress = false; }
  }

  /** One tenant, right now (called after every payment on one of their invoices). */
  async refreshTenant(tenantId: number): Promise<void> {
    const t = await database.getTenantById(tenantId);
    if (t && !t.isRestricted) await this.mineTenant(t);
  }

  private async mineTenant(tenant: Tenant): Promise<number | null> {
    if (!database.db) return null;
    const now = Date.now();
    const { list, lastActivityAt } = await obligationsForTenant(tenant.id, now);
    const r = computeCredit(list, now);
    if (r.score === null) return null;
    const health = dataHealth({ months: r.months, lastActivityAt }, now);
    const rated = r.rows.filter((x) => x.status !== 'pending');
    const lastRow = rated[rated.length - 1];
    const lastPay = rated.filter((x) => x.settled).map((x) => x.settled as string).sort().pop();
    const lastStatus = !lastRow ? 'unpaid' : lastRow.status === 'early' || lastRow.status === 'on_time' ? lastRow.status : lastRow.status === 'unpaid' ? 'unpaid' : 'late';
    const action = r.recommendation === 'decline' ? 'reject' : r.recommendation!;
    await database.db.run(`
      REPLACE INTO tenant_screening_quick_view (
        tenant_id, tenant_name, tenant_phone, property_id, unit_number, current_rent, screening_score, risk_level, on_time_payment_rate,
        total_arrears, months_tracked, last_payment_status, days_since_last_payment, early_warning_flags, data_quality_score,
        recommended_action, portfolio_percentile, last_updated
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
    [tenant.id, tenant.name || 'Unknown Tenant', tenant.phone || '', tenant.propertyId, tenant.unitNumber || '', tenant.rentAmount || 0, r.score100, r.risk, r.metrics.onTimeRate,
      r.metrics.openAmount, r.months, lastStatus, lastPay ? Math.max(0, Math.floor((now - Date.parse(lastPay)) / DAY)) : null, JSON.stringify(flagsOf(r)), health.score / 100, action, null]);
    return r.score;
  }

  private async writePercentiles(scored: Array<{ id: number; score: number }>): Promise<void> {
    if (!database.db || scored.length < 5) return;
    for (const s of scored) {
      const pct = Math.round((scored.filter((x) => s.score > x.score).length / scored.length) * 100);
      await database.db.run('UPDATE tenant_screening_quick_view SET portfolio_percentile = ? WHERE tenant_id = ?', [pct, s.id]);
    }
  }

  async schedulePeriodicMining(userId: number): Promise<void> {
    const last = localStorage.getItem('lastScreeningMining');
    if (!last || Date.now() - new Date(last).getTime() >= SCREENING_INTERVAL_MS) await this.performScreeningMining(userId);
    setTimeout(() => { void this.schedulePeriodicMining(userId); }, SCREENING_INTERVAL_MS);   // overdue rent ages daily
  }

  async getQuickScreeningView(userId: number): Promise<any[]> {
    const ids = (await database.getProperties(userId)).map((p) => p.id);
    return ids.length ? this.query(`WHERE qv.property_id IN (${ids.map(() => '?').join(',')}) ORDER BY qv.screening_score DESC`, ids) : [];
  }
  async getQuickScreeningByProperty(propertyId: number): Promise<any[]> { return this.query('WHERE qv.property_id = ? ORDER BY qv.screening_score DESC', [propertyId]); }
  async getHighRiskTenants(userId: number): Promise<any[]> {
    const ids = (await database.getProperties(userId)).map((p) => p.id);
    return ids.length ? this.query(`WHERE qv.property_id IN (${ids.map(() => '?').join(',')}) AND (qv.risk_level = 'high' OR qv.recommended_action = 'reject' OR qv.early_warning_flags != '[]') ORDER BY qv.screening_score ASC`, ids) : [];
  }
  private async query(tail: string, args: unknown[]): Promise<any[]> {
    if (!database.db) return [];
    try {
      const res: any = await database.db.query(`SELECT qv.*, t.lease_end FROM tenant_screening_quick_view qv LEFT JOIN tenants t ON qv.tenant_id = t.id ${tail}`, args);
      const rows = Array.isArray(res) ? res : (res?.values ?? Object.values(res ?? {}));
      return rows.map((row: any) => ({ ...row, early_warning_flags: row.early_warning_flags ? JSON.parse(row.early_warning_flags) : [] }));
    } catch (e) { console.error('Quick screening query failed:', e); return []; }
  }

  private async getAllUserTenants(userId: number): Promise<Tenant[]> {
    const out: Tenant[] = [];
    for (const property of await database.getProperties(userId)) {
      if (property.isRestricted) continue;
      out.push(...(await database.getTenantsByProperty(property.id)).filter((t) => !t.isRestricted));
    }
    return out;
  }
}

export const tenantScreeningService = TenantScreeningService.getInstance();

let integrated = false;
/** Runs the local screening after each sync and after every payment. Called once from FirebaseSync. */
export const integrateWithFirebaseSync = async (userId: number) => {
  if (!integrated) {
    integrated = true;
    const upload = firebaseSyncService.performSafeUploadSync, download = firebaseSyncService.performDownloadSync;
    firebaseSyncService.performSafeUploadSync = async function (u: number, source: 'scheduled' | 'manual' = 'manual') {
      const r = await upload.call(this, u, source);
      void tenantScreeningService.performScreeningMining(u).catch((e) => console.error('Post-upload screening failed:', e));
      return r;
    };
    firebaseSyncService.performDownloadSync = async function (u: number, source: 'signin' | 'manual' = 'manual') {
      const r = await download.call(this, u, source);
      void tenantScreeningService.performScreeningMining(u).catch((e) => console.error('Post-download screening failed:', e));
      return r;
    };
    setInvoicePaymentHook((tenantId) => { void tenantScreeningService.refreshTenant(tenantId).catch(() => undefined); });
  }
  const user = await database.getUserById(userId);
  if (!firebaseSyncService.canUserSync(user)) void tenantScreeningService.schedulePeriodicMining(userId);
};
