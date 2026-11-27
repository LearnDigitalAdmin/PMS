// A PAY `transactions/{reference}` document -> one row of the local system_payments ledger. PURE.
// PAY fixes the exact fees when the charge starts and stamps them on the document (fee schedule v2: collectionCostMinor;
// v1: deductionsMinor). An older document without them is priced from the schedule and flagged `estimated`.
import { rentFeeBreakdown, FEE_SCHEDULE_VERSION } from './feeSchedule.ts';

export interface SystemPaymentRow {
  reference: string;
  invoiceId: number;
  billingMonth: string | null;
  amount: number;                  // KES credited to the invoice (rent + bills): what the tenant owed, NOT the surcharge
  tenantFee: number;
  paystackEstimate: number;
  landlordPaystackFee: number;
  platformPct: number;
  platformFee: number;
  collectionCost: number;          // borne by the account holder (cut from an agency's commission)
  netPayout: number;               // what the platform actually paid into the account holder's account
  paystackFeeActual: number | null;
  tier: string | null;
  feeVersion: number;
  estimated: boolean;
  paidAt: string;                  // ISO
}

type Doc = Record<string, unknown>;
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);
const kes = (minor: number): number => Math.round(minor) / 100;

function toIso(v: unknown): string {
  if (!v) return '';
  if (typeof v === 'number') return new Date(v).toISOString();
  if (typeof v === 'string') { const d = new Date(v); return Number.isNaN(d.getTime()) ? '' : d.toISOString(); }
  const o = v as { toDate?: () => Date; seconds?: number; _seconds?: number };
  if (typeof o.toDate === 'function') return o.toDate().toISOString();
  const sec = o.seconds ?? o._seconds;
  return typeof sec === 'number' ? new Date(sec * 1000).toISOString() : '';
}

export function systemPaymentFromTransaction(reference: string, t: Doc, fallbackTier?: string | null): SystemPaymentRow | null {
  if (t.status !== 'success') return null;
  const invoiceId = parseInt(String(t.invoiceId), 10);
  if (!Number.isFinite(invoiceId)) return null;
  const amount = isInt(t.rentMinor) ? kes(t.rentMinor) : typeof t.amount === 'number' ? Math.round(t.amount * 100) / 100 : 0;
  if (!(amount > 0)) return null;
  const paidAt = toIso(t.completedAt) || toIso(t.createdAt);
  if (!paidAt) return null;

  const tier = typeof t.tier === 'string' && t.tier ? t.tier : fallbackTier ?? null;
  const exactCost = isInt(t.collectionCostMinor) ? t.collectionCostMinor : isInt(t.deductionsMinor) ? t.deductionsMinor : null;
  const est = rentFeeBreakdown(amount, tier);

  const tenantFee = isInt(t.tenantFeeMinor) ? t.tenantFeeMinor : est.tenantFeeMinor;
  const landlordPaystack = isInt(t.landlordPaystackMinor) ? t.landlordPaystackMinor : est.paystackShareMinor;
  const platformFee = isInt(t.convenienceMinor) ? t.convenienceMinor : exactCost !== null ? Math.max(0, exactCost - landlordPaystack) : est.platformFeeMinor;
  const cost = exactCost !== null ? exactCost : est.collectionCostMinor;
  const netPayout = isInt(t.netPayoutMinor) ? t.netPayoutMinor : Math.round(amount * 100) - cost;

  return {
    reference, invoiceId,
    billingMonth: typeof t.billingMonth === 'string' && /^\d{4}-\d{2}$/.test(t.billingMonth) ? t.billingMonth : null,
    amount, tenantFee: kes(tenantFee),
    paystackEstimate: isInt(t.paystackEstimateMinor) ? kes(t.paystackEstimateMinor) : kes(est.paystackEstimateMinor),
    landlordPaystackFee: kes(landlordPaystack),
    platformPct: typeof t.conveniencePct === 'number' ? t.conveniencePct : est.platformPct,
    platformFee: kes(platformFee), collectionCost: kes(cost), netPayout: kes(netPayout),
    paystackFeeActual: isInt(t.paystackFeeMinor) ? kes(t.paystackFeeMinor) : null,
    tier, feeVersion: isInt(t.feeVersion) ? t.feeVersion : exactCost !== null ? 1 : 0,
    estimated: exactCost === null, paidAt,
  };
}

export { FEE_SCHEDULE_VERSION };
