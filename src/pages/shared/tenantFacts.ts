// Turns scoped invoice/payment rows into the plain facts the analytics functions take, and scores tenants.
import type { InvoiceRow, PaymentRow, TenantRow, TenantStatus } from '../../services/analytics/rows.ts';
import { monthOf, monthsBetween } from '../../services/analytics/dates.ts';
import type { InvoiceFact } from '../../services/analytics/paymentPattern.ts';
import { tenantScore, type TenantScore } from '../../services/analytics/tenantScore.ts';

/** Only applied payments count toward what a tenant has paid. Pending, held and reversed ones do not. */
export function factsByTenant(invoices: InvoiceRow[], payments: PaymentRow[]): Map<number, InvoiceFact[]> {
  const byInvoice = new Map<number, PaymentRow[]>();
  for (const p of payments) if (p.status === 'applied') byInvoice.set(p.invoiceId, [...(byInvoice.get(p.invoiceId) ?? []), p]);
  const out = new Map<number, InvoiceFact[]>();
  for (const i of invoices) {
    const f: InvoiceFact = { billingMonth: i.billingMonth, dueDate: i.dueDate, total: i.total, payments: (byInvoice.get(i.id) ?? []).map((p) => ({ amount: p.amount, paymentDate: p.paymentDate })) };
    out.set(i.tenantId, [...(out.get(i.tenantId) ?? []), f]);
  }
  return out;
}
export const scoreOf = (t: Pick<TenantRow, 'moveInDate'>, facts: InvoiceFact[] | undefined, asOf: string): TenantScore =>
  tenantScore({ invoices: facts ?? [], asOf, tenureMonths: Math.max(0, monthsBetween(monthOf(t.moveInDate), monthOf(asOf))) });

export const STATUS_LABEL: Record<TenantStatus, string> = { active: 'Paid up', arrears: 'In arrears', notice: 'On notice', moved_out: 'Moved out' };
export const STATUS_TONE: Record<TenantStatus, 'good' | 'bad' | 'warn' | 'muted'> = { active: 'good', arrears: 'bad', notice: 'warn', moved_out: 'muted' };
