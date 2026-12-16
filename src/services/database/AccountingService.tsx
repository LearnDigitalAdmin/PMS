// AccountingService — loads the facts (invoices, what was paid and how) from SQLite and hands them to the pure engine in
// src/services/accounting. Nothing here decides a number: it only fetches, caches the server-side facts (platform
// payments, plan + SMS costs) and shapes the result. Every screen asks this service, so every screen agrees.
import { feeShare } from '../billing/billing';
import { landlordDealCosts } from '../landlord/landlordApi';
import { getApp } from 'firebase/app';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { database } from './Database';
import {
  buildPropertyMonth,
  type AgreedCost,
  type ExtraCredit,
  type InvoiceFacts,
  type PaymentFact,
  type PropertyMonthResult,
} from '../accounting/rentAccounting';
import { systemPaymentFromTransaction } from '../accounting/systemPayment';
import { doc, getDoc } from 'firebase/firestore';
import { db as fireDb } from './FirebaseSync';
import { platformCostForMonth, withPlanFallback, addMonths, monthOf, type PlanFallback, type PlatformCharge, type PlatformCostMonth } from '../accounting/platformCosts';

const PLAN_DOC_ID: Record<string, string> = { solo: 'solo', business: 'business', pro: 'pro', professional: 'pro', enterprise: 'enterprise', custom: 'enterprise' };
const PLAN_LABEL: Record<string, string> = { solo: 'Solo', business: 'Business', pro: 'Pro', enterprise: 'Enterprise' };
const fallbackCache = new Map<number, { at: number; value: PlanFallback | null }>();

export interface PropertyMonthOptions {
  /** Overrides the transcript's / property's setting. Used by the live toggle on the economics tab. */
  includeBills?: boolean;
  /** Preview unsaved lines (the customize dialog). When omitted the saved manual lines are used. */
  agreedCosts?: AgreedCost[];
  extraCredits?: ExtraCredit[];
}

export interface PropertyMonthView extends PropertyMonthResult {
  propertyId: number;
  propertyName: string;
  /** Where the bills setting came from, so the UI can say "saved with this transcript" or "property default". */
  includeBillsSource: 'override' | 'transcript' | 'property';
}

const r2 = (n: number): number => Math.round(n * 100) / 100;

class AccountingService {
  // ==================== FACTS ====================

  /** Invoices of a property-month with their components. Restricted tenants/properties are left out, as everywhere else. */
  private async loadInvoiceFacts(propertyId: number, month: string): Promise<InvoiceFacts[]> {
    const result = await database.db!.query(
      `SELECT i.id, i.tenant_id, t.name AS tenant_name, t.unit_number, i.billing_month,
              i.rent_amount, i.total_amount, i.amount_paid, i.other_charges, i.rent_settlement, i.other_settlement,
              ((i.water_current_reading - i.water_previous_reading) * i.water_unit_price + i.water_standing_fee) AS water_calc,
              ((i.power_current_reading - i.power_previous_reading) * i.power_unit_price) AS power_calc
         FROM invoices i
         JOIN tenants t ON t.id = i.tenant_id AND t.is_restricted = 0
         JOIN properties p ON p.id = i.property_id AND p.is_restricted = 0
        WHERE i.property_id = ? AND (CASE WHEN i.billing_month LIKE 'ONCE-%' THEN substr(COALESCE(i.due_date, i.created_at), 1, 7) ELSE i.billing_month END) = ?
        ORDER BY t.unit_number, t.name`,
      [propertyId, month]
    );
    return (result.values || []).map((row: any): InvoiceFacts => {
      const total = Number(row.total_amount) || 0;
      const rent = Math.min(Number(row.rent_amount) || 0, total);
      // The stored total is the truth: the bills are whatever the invoice charges on top of the rent, split water -> power -> other.
      const bills = Math.max(0, r2(total - rent));
      const water = Math.min(bills, Math.max(0, Number(row.water_calc) || 0));
      const power = Math.min(bills - water, Math.max(0, Number(row.power_calc) || 0));
      return {
        id: Number(row.id), tenantId: Number(row.tenant_id), tenantName: String(row.tenant_name ?? ''), unit: row.unit_number ? String(row.unit_number) : undefined,
        billingMonth: String(row.billing_month),
        rentSettlement: row.rent_settlement || undefined, otherSettlement: row.other_settlement || undefined, rent: r2(rent), water: r2(water), power: r2(power), other: r2(bills - water - power),
        total: r2(rent + bills), amountPaid: Number(row.amount_paid) || 0,
      };
    });
  }

  /** What was received on those invoices, and through which channel. */
  private async loadPaymentFacts(invoiceIds: number[]): Promise<PaymentFact[]> {
    if (invoiceIds.length === 0) return [];
    const marks = invoiceIds.map(() => '?').join(',');
    const facts: PaymentFact[] = [];

    // Platform payments: exact fees from the ledger.
    const sys = await database.db!.query(
      `SELECT reference, invoice_id, amount, collection_cost, estimated, paid_at FROM system_payments WHERE invoice_id IN (${marks})`,
      invoiceIds
    );
    for (const r of sys.values || []) {
      facts.push({
        invoiceId: Number(r.invoice_id), amount: Number(r.amount) || 0, channel: 'system', collectionCost: Number(r.collection_cost) || 0,
        reference: String(r.reference), date: String(r.paid_at ?? '').slice(0, 10), estimated: Number(r.estimated) === 1, method: 'Platform (M-Pesa)',
      });
    }

    // Direct payments: the manual ledger, netted per invoice so a reversal (negative row) is honoured.
    const manual = await database.db!.query(
      `SELECT invoice_id, SUM(amount) AS amount, MAX(payment_date) AS last_date FROM payments WHERE invoice_id IN (${marks}) AND COALESCE(status, 'applied') = 'applied' GROUP BY invoice_id`,
      invoiceIds
    );
    for (const r of manual.values || []) {
      const amount = r2(Number(r.amount) || 0);
      if (amount > 0) facts.push({ invoiceId: Number(r.invoice_id), amount, channel: 'direct', collectionCost: 0, date: r.last_date ? String(r.last_date) : undefined, method: 'Direct (cash, bank, own M-Pesa)' });
    }
    return facts;
  }

  /** The agent's own lines for the month: agreed costs (deductions) and extra credits. Auto lines are never read back. */
  private async loadManualItems(propertyId: number, month: string): Promise<{ agreedCosts: AgreedCost[]; extraCredits: ExtraCredit[] }> {
    const result = await database.db!.query(
      `SELECT description, amount, is_deductible, retained_by_agent, category
         FROM transcript_items
        WHERE property_id = ? AND billing_month = ? AND COALESCE(source, 'manual') = 'manual'
        ORDER BY sort_order, id`,
      [propertyId, month]
    );
    const agreedCosts: AgreedCost[] = []; const extraCredits: ExtraCredit[] = [];
    for (const r of result.values || []) {
      const amount = Number(r.amount) || 0;
      if (amount <= 0) continue;
      if (Number(r.is_deductible) === 1) agreedCosts.push({ description: String(r.description), amount, retainedByAgent: Number(r.retained_by_agent) === 1, category: r.category ? String(r.category) : undefined });
      else extraCredits.push({ description: String(r.description), amount });
    }
    return { agreedCosts, extraCredits };
  }

  // ==================== THE PROPERTY MONTH ====================

  /** The landlord's share of the property's fixed fees (payer = landlord, or the shortfall when fewer tenants than units share a fee).

   *  It shows as a deduction on the landlord's statement; the agent pays the vendor. */

  async landlordFixedFeeCosts(propertyId: number): Promise<{ description: string; amount: number; retainedByAgent: boolean; category: string }[]> {

    try {

      const prop = await database.getPropertyById(propertyId); const fees = prop?.config?.fixedFees ?? []; if (!fees.length) return [];

      const units = await database.getUnitsByProperty(propertyId);

      const occupied = units.filter((u) => u.status === 'occupied').length;

      return fees.map((f) => { const b = feeShare(f, units.length, occupied).landlordBears; return { description: `${f.name} (landlord's share)`, amount: b, retainedByAgent: false, category: 'fixed-fee' }; }).filter((c) => c.amount > 0);

    } catch { return []; }

  }


  async getPropertyMonth(propertyId: number, month: string, options: PropertyMonthOptions = {}): Promise<PropertyMonthView | null> {
    const propRows = await database.db!.query(
      `SELECT p.id, p.name, p.user_id, p.agent_commission_rate, COALESCE(p.include_bills_default, 1) AS include_bills_default,
              (SELECT include_bills FROM monthly_transcripts mt WHERE mt.property_id = p.id AND mt.billing_month = ?) AS transcript_include_bills
         FROM properties p WHERE p.id = ?`,
      [month, propertyId]
    );
    const prop: any = propRows.values?.[0];
    if (!prop) return null;

    const user = await database.getUserById(Number(prop.user_id));
    const invoices = await this.loadInvoiceFacts(propertyId, month);
    const payments = await this.loadPaymentFacts(invoices.map((i) => i.id));
    const saved = options.agreedCosts && options.extraCredits ? null : await this.loadManualItems(propertyId, month);
    // Landlord-agreement deductions actually recovered from this month's rent come off the landlord's statement too (server ledger lines,
    // never manual transcript rows, so nothing is counted twice).
    const dealCosts = options.agreedCosts ? [] : await landlordDealCosts(propertyId, month);
    const feeCosts = options.agreedCosts ? [] : await this.landlordFixedFeeCosts(propertyId);
    const agreedCosts = options.agreedCosts ?? [...saved!.agreedCosts, ...dealCosts, ...feeCosts];
    const extraCredits = options.extraCredits ?? saved!.extraCredits;

    let includeBills: boolean; let source: PropertyMonthView['includeBillsSource'];
    if (options.includeBills !== undefined) { includeBills = options.includeBills; source = 'override'; }
    else if (prop.transcript_include_bills !== null && prop.transcript_include_bills !== undefined) { includeBills = Number(prop.transcript_include_bills) === 1; source = 'transcript'; }
    else { includeBills = Number(prop.include_bills_default) === 1; source = 'property'; }

    const result = buildPropertyMonth(invoices, payments, {
      commissionRatePct: Number(prop.agent_commission_rate) || 0, includeBills, tier: user?.tier, agreedCosts, extraCredits,
    }, month);
    return { ...result, propertyId, propertyName: String(prop.name), includeBillsSource: source };
  }

  /** Every non-restricted property of the user for one month (or just the one given). `opts.officeId` narrows to one office ('HO' = head office; unset = all). */
  async getPortfolioMonth(userId: number, month: string, propertyId?: number, opts?: { officeId?: string }): Promise<PropertyMonthView[]> {
    const params: Array<number | string> = [userId];
    let extra = '';
    if (propertyId) { extra += ' AND id = ?'; params.push(propertyId); }
    if (opts?.officeId) { extra += " AND COALESCE(office_id, 'HO') = ?"; params.push(opts.officeId); }
    const rows = await database.db!.query(
      `SELECT id FROM properties WHERE user_id = ? AND is_restricted = 0${extra} ORDER BY name`,
      params
    );
    const out: PropertyMonthView[] = [];
    for (const r of rows.values || []) {
      const v = await this.getPropertyMonth(Number(r.id), month);
      if (v) out.push(v);
    }
    return out;
  }

  /** Persist the bills choice of a property (the default for every month without a saved transcript). */
  async setPropertyIncludeBillsDefault(propertyId: number, includeBills: boolean): Promise<void> {
    await database.db!.run('UPDATE properties SET include_bills_default = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [includeBills ? 1 : 0, propertyId]);
  }

  // ==================== PLATFORM PAYMENTS LEDGER ====================

  /** Called for every successful PAY transaction document (live listener and offline recovery). Idempotent. */
  async ingestTransaction(userId: number, reference: string, doc: Record<string, unknown>): Promise<void> {
    try {
      const user = await database.getUserById(userId);
      const row = systemPaymentFromTransaction(reference, doc, user?.tier);
      if (!row) return;
      const inv = await database.db!.query('SELECT property_id, tenant_id, billing_month FROM invoices WHERE id = ?', [row.invoiceId]);
      const local: any = inv.values?.[0];
      await database.db!.run(
        `INSERT OR REPLACE INTO system_payments (
           reference, user_id, invoice_id, property_id, tenant_id, billing_month, amount, tenant_fee, paystack_estimate,
           landlord_paystack_fee, platform_pct, platform_fee, collection_cost, net_payout, paystack_fee_actual, tier,
           fee_version, estimated, paid_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          row.reference, userId, row.invoiceId, local?.property_id ?? null, local?.tenant_id ?? null, local?.billing_month ?? row.billingMonth,
          row.amount, row.tenantFee, row.paystackEstimate, row.landlordPaystackFee, row.platformPct, row.platformFee, row.collectionCost,
          row.netPayout, row.paystackFeeActual, row.tier, row.feeVersion, row.estimated ? 1 : 0, row.paidAt,
        ]
      );
    } catch (error) {
      console.warn('[Accounting] could not record platform payment', reference, error);
    }
  }

  // ==================== THE APP'S OWN COST (plan + SMS) ====================

  /** Fetch what this account paid Samuhia (server-only data) and cache it locally. Offline: the cache is used as is. */
  async refreshPlatformCharges(userId: number): Promise<boolean> {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return false;
    try {
      const call = httpsCallable<unknown, { rows: Array<{ reference: string; kind: 'subscription' | 'sms'; amount: number; paidAt: string; planId?: string; planName?: string; periodMonths: number; tokens?: number }> }>(
        getFunctions(getApp(), 'africa-south1'), 'pmsAccountingBilling'
      );
      const { data } = await call({});
      for (const r of data.rows || []) {
        await database.db!.run(
          `INSERT OR REPLACE INTO platform_charges (reference, user_id, kind, amount, paid_at, plan_id, plan_name, period_months, tokens)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [r.reference, userId, r.kind, r.amount, r.paidAt, r.planId ?? null, r.planName ?? null, r.periodMonths || 1, r.tokens ?? null]
        );
      }
      return true;
    } catch (error) {
      console.warn('[Accounting] could not refresh plan/SMS payments (the cached ones are used)', error);
      return false;
    }
  }

  async getPlatformCharges(userId: number): Promise<PlatformCharge[]> {
    const result = await database.db!.query('SELECT * FROM platform_charges WHERE user_id = ? ORDER BY paid_at DESC', [userId]);
    return (result.values || []).map((r: any): PlatformCharge => ({
      reference: String(r.reference), kind: r.kind, amount: Number(r.amount) || 0, paidAt: String(r.paid_at), periodMonths: Number(r.period_months) || 1,
      planName: r.plan_name ?? null, tokens: r.tokens ?? null,
    }));
  }

  /** The user's current paid plan priced from Firestore plans/{plan}_monthly (same source as the Plans page). Null offline, on free/trial. */
  private async planFallback(userId: number, charges: PlatformCharge[]): Promise<PlanFallback | null> {
    const hit = fallbackCache.get(userId);
    if (hit && Date.now() - hit.at < 10 * 60_000) return hit.value;
    let value: PlanFallback | null = null;
    try {
      const snap = await getDoc(doc(fireDb, 'users', String(userId)));
      const u: any = snap.exists() ? snap.data() : null;
      const plan = u ? PLAN_DOC_ID[String(u.tier)] : undefined;
      if (u && plan && !u.isTrial) {
        const expiry: Date | null = u.subscriptionExpiry?.toDate?.() ?? null;
        const now = new Date().toISOString();
        const endMonth = monthOf(expiry && expiry.toISOString() < now ? expiry.toISOString() : now);
        const subs = charges.filter((c) => c.kind === 'subscription').map((c) => monthOf(c.paidAt)).sort();
        const startMonth = subs[0] ?? (expiry ? addMonths(monthOf(expiry.toISOString()), -1) : monthOf(now));
        const monthly = await getDoc(doc(fireDb, 'plans', `${plan}_monthly`));
        let price = Number(monthly.exists() ? monthly.data().price : 0);
        if (!(price > 0)) { const annual = await getDoc(doc(fireDb, 'plans', `${plan}_annual`)); price = annual.exists() ? Number(annual.data().price) / 12 : 0; }
        if (price > 0) value = { planName: String(u.planName || PLAN_LABEL[plan]), monthlyPrice: price, startMonth, endMonth };
      }
      fallbackCache.set(userId, { at: Date.now(), value });
    } catch (e) { console.warn('[Accounting] plan price unavailable', e); }
    return value;
  }

  async getPlatformCostForMonth(userId: number, month: string): Promise<PlatformCostMonth> {
    const charges = await this.getPlatformCharges(userId);
    const cost = platformCostForMonth(charges, month);
    return cost.subscription > 0 ? cost : withPlanFallback(cost, month, await this.planFallback(userId, charges));
  }
}

export const accountingService = new AccountingService();
