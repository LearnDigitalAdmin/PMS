import { daysBetween } from './dates.ts';

export interface PaymentFact { amount: number; paymentDate: string }
export interface InvoiceFact { billingMonth: string; dueDate: string; total: number; payments: PaymentFact[] }

const EPS = 0.005;
export const paidOf = (i: InvoiceFact): number => i.payments.reduce((s, p) => s + p.amount, 0);

/** Date on which cumulative payments first covered the invoice total, or null while it is not fully paid. */
export function settledOn(i: InvoiceFact): string | null {
  if (i.total <= 0) return null;
  let sum = 0;
  for (const p of [...i.payments].sort((a, b) => a.paymentDate.localeCompare(b.paymentDate))) {
    sum += p.amount;
    if (sum + EPS >= i.total) return p.paymentDate;
  }
  return null;
}
/** Invoices that were due on `asOf` (due date on or before it): the population every rate below is measured on. */
export const dueInvoices = (invoices: InvoiceFact[], asOf: string): InvoiceFact[] =>
  invoices.filter((i) => i.total > 0 && daysBetween(i.dueDate, asOf) >= 0);

const mean = (xs: number[]): number => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

/** Average of (settle date - due date) over fully paid invoices; negative means early. 0 when none are paid. */
export function avgDaysToPay(invoices: InvoiceFact[]): number {
  return mean(invoices.flatMap((i) => { const s = settledOn(i); return s ? [daysBetween(i.dueDate, s)] : []; }));
}
/** Like avgDaysToPay but early payments count as 0 days late. Used by the tenant score. */
export function avgDaysLate(invoices: InvoiceFact[]): number {
  return mean(invoices.flatMap((i) => { const s = settledOn(i); return s ? [Math.max(0, daysBetween(i.dueDate, s))] : []; }));
}
/** Share of due invoices fully paid on or before the due date, 0..1. */
export function onTimeRate(invoices: InvoiceFact[], asOf: string): number {
  const due = dueInvoices(invoices, asOf);
  if (!due.length) return 0;
  return due.filter((i) => { const s = settledOn(i); return !!s && daysBetween(i.dueDate, s) <= 0; }).length / due.length;
}
/** Share of due invoices with some money received but not the full total, 0..1. */
export function partialRate(invoices: InvoiceFact[], asOf: string): number {
  const due = dueInvoices(invoices, asOf);
  if (!due.length) return 0;
  return due.filter((i) => paidOf(i) > EPS && paidOf(i) + EPS < i.total).length / due.length;
}
