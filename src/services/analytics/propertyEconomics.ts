// Pure helpers over figures that ALREADY came from the accounting engine / rollups. Nothing here derives cash.
import type { Rollup } from '../../types/multiuser.ts';

/** collected / invoiced, clamped to 0..1 (matches Rollup.collectionRate). */
export const collectionRate = (collected: number, invoiced: number): number => (invoiced > 0 ? Math.min(1, Math.max(0, collected / invoiced)) : 0);

/** Salary share of a property: pro rata by unit count. */
export const allocateSalary = (totalSalary: number, propertyUnits: number, totalUnits: number): number =>
  totalUnits > 0 ? Math.round((totalSalary * propertyUnits) / totalUnits * 100) / 100 : 0;

/** Agency profit = net commission - property costs - allocated salary. */
export const agencyProfit = (i: { netCommission: number; propertyCosts: number; allocatedSalary: number }): number => i.netCommission - i.propertyCosts - i.allocatedSalary;
/** Landlord profit = rent collected - property expenses. */
export const landlordProfit = (i: { rentCollected: number; propertyExpenses: number }): number => i.rentCollected - i.propertyExpenses;

// ---- rollup helpers (leaderboards, totals, comparisons) ----
export type RollupMetric = 'collected' | 'arrears' | 'collectionRate' | 'profit' | 'tenants' | 'openConflicts';
/** Sorted copy; arrears and openConflicts rank lowest-first (less is better), everything else highest-first. */
export function rankRollups(rows: Rollup[], metric: RollupMetric): Rollup[] {
  const lowerIsBetter = metric === 'arrears' || metric === 'openConflicts';
  return [...rows].sort((a, b) => (lowerIsBetter ? a[metric] - b[metric] : b[metric] - a[metric]));
}
export function totalRollups(rows: Rollup[]): { properties: number; tenants: number; invoiced: number; collected: number; arrears: number; profit: number; openConflicts: number; collectionRate: number } {
  const t = rows.reduce((s, r) => ({ properties: s.properties + r.properties, tenants: s.tenants + r.tenants, invoiced: s.invoiced + r.invoiced, collected: s.collected + r.collected, arrears: s.arrears + r.arrears, profit: s.profit + r.profit, openConflicts: s.openConflicts + r.openConflicts }),
    { properties: 0, tenants: 0, invoiced: 0, collected: 0, arrears: 0, profit: 0, openConflicts: 0 });
  return { ...t, collectionRate: collectionRate(t.collected, t.invoiced) };
}
