import { daysBetween } from './dates.ts';

export interface AgeingBuckets { d0_30: number; d31_60: number; d61_90: number; d90p: number }
export interface OpenBalance { balance: number; dueDate: string }

export const emptyAgeing = (): AgeingBuckets => ({ d0_30: 0, d31_60: 0, d61_90: 0, d90p: 0 });
export const bucketOf = (daysPastDue: number): keyof AgeingBuckets =>
  daysPastDue <= 30 ? 'd0_30' : daysPastDue <= 60 ? 'd31_60' : daysPastDue <= 90 ? 'd61_90' : 'd90p';

/** Buckets unpaid balances by days past due on `asOf`. Balances not yet due (due date after asOf) and zero balances are left out. */
export function arrearsAgeing(items: OpenBalance[], asOf: string): AgeingBuckets {
  const out = emptyAgeing();
  for (const it of items) {
    if (!(it.balance > 0)) continue;
    const days = daysBetween(it.dueDate, asOf);
    if (days < 0) continue;
    out[bucketOf(days)] += it.balance;
  }
  return out;
}
export const ageingTotal = (a: AgeingBuckets): number => a.d0_30 + a.d31_60 + a.d61_90 + a.d90p;
