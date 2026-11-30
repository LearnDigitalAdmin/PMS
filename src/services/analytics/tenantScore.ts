// Contract section 11:
// score = round(100 * (0.40*onTimeRate + 0.25*(1-arrearsRatio) + 0.20*(1-min(avgDaysLate/30,1)) + 0.10*min(tenureMonths/24,1) + 0.05*(1-partialRate)))
// over the last 12 months; fewer than 3 invoices is flagged "low data".
import { addMonths, monthOf } from './dates.ts';
import { avgDaysLate, dueInvoices, onTimeRate, paidOf, partialRate, type InvoiceFact } from './paymentPattern.ts';

export type ScoreBand = 'Excellent' | 'Good' | 'Watch' | 'At risk';
export interface TenantScore {
  score: number | null;      // null when the tenant has no due invoice in the window (nothing to judge)
  band: ScoreBand | null;
  lowData: boolean;          // fewer than 3 invoices in the window
  invoices: number;          // invoices counted
  parts: { onTimeRate: number; arrearsRatio: number; avgDaysLate: number; tenureMonths: number; partialRate: number };
}
const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

export const scoreBand = (score: number): ScoreBand => (score >= 85 ? 'Excellent' : score >= 70 ? 'Good' : score >= 50 ? 'Watch' : 'At risk');

export function tenantScore(input: { invoices: InvoiceFact[]; asOf: string; tenureMonths: number }): TenantScore {
  const from = addMonths(monthOf(input.asOf), -11);
  const window = dueInvoices(input.invoices.filter((i) => i.billingMonth >= from), input.asOf);
  const invoiced = window.reduce((s, i) => s + i.total, 0);
  const outstanding = window.reduce((s, i) => s + Math.max(0, i.total - paidOf(i)), 0);
  const parts = {
    onTimeRate: onTimeRate(window, input.asOf),
    arrearsRatio: invoiced > 0 ? clamp01(outstanding / invoiced) : 0,
    avgDaysLate: avgDaysLate(window),
    tenureMonths: Math.max(0, input.tenureMonths),
    partialRate: partialRate(window, input.asOf),
  };
  if (!window.length) return { score: null, band: null, lowData: true, invoices: 0, parts };
  const score = Math.round(100 * (
    0.40 * parts.onTimeRate + 0.25 * (1 - parts.arrearsRatio) + 0.20 * (1 - Math.min(parts.avgDaysLate / 30, 1)) +
    0.10 * Math.min(parts.tenureMonths / 24, 1) + 0.05 * (1 - parts.partialRate)));
  return { score, band: scoreBand(score), lowData: window.length < 3, invoices: window.length, parts };
}
