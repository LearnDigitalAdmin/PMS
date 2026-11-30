// Run:  npm run test:analytics   (Node's built-in runner, same as test:accounting)
import test from 'node:test';
import assert from 'node:assert/strict';
import { addMonths, daysBetween, monthsBetween } from './dates.ts';
import { occupancyRate, potentialRent, vacancyLoss } from './occupancy.ts';
import { arrearsAgeing, ageingTotal, bucketOf } from './ageing.ts';
import { avgDaysLate, avgDaysToPay, onTimeRate, partialRate, settledOn, type InvoiceFact } from './paymentPattern.ts';
import { scoreBand, tenantScore } from './tenantScore.ts';
import { agencyProfit, allocateSalary, collectionRate, landlordProfit, rankRollups, totalRollups } from './propertyEconomics.ts';
import type { Rollup } from '../../types/multiuser.ts';

const inv = (billingMonth: string, dueDate: string, total: number, payments: Array<[number, string]>): InvoiceFact =>
  ({ billingMonth, dueDate, total, payments: payments.map(([amount, paymentDate]) => ({ amount, paymentDate })) });

test('dates: day and month arithmetic', () => {
  assert.equal(daysBetween('2026-11-01', '2026-11-30'), 29);
  assert.equal(daysBetween('2026-11-05', '2026-11-01'), -4);
  assert.equal(addMonths('2026-11', -11), '2025-12');
  assert.equal(addMonths('2026-01', -1), '2025-12');
  assert.equal(monthsBetween('2025-11', '2026-11'), 12);
});

test('occupancy, potential rent and vacancy loss', () => {
  const units = [{ rent: 10000, occupied: true }, { rent: 12000, occupied: false }, { rent: 8000, occupied: true }, { rent: 10000, occupied: false }];
  assert.equal(occupancyRate(units), 0.5);
  assert.equal(potentialRent(units), 40000);
  assert.equal(vacancyLoss(units), 22000);
  assert.equal(occupancyRate([]), 0);
  assert.equal(vacancyLoss([]), 0);
});

test('ageing: bucket edges are 30/60/90 days past due; not-yet-due and zero balances are ignored', () => {
  assert.deepEqual([0, 30, 31, 60, 61, 90, 91, 400].map(bucketOf), ['d0_30', 'd0_30', 'd31_60', 'd31_60', 'd61_90', 'd61_90', 'd90p', 'd90p']);
  const a = arrearsAgeing([
    { balance: 100, dueDate: '2026-11-10' },   // 19 days
    { balance: 200, dueDate: '2026-10-01' },   // 59 days
    { balance: 300, dueDate: '2026-09-01' },   // 89 days
    { balance: 400, dueDate: '2026-06-01' },   // 181 days
    { balance: 999, dueDate: '2026-12-05' },   // not due yet
    { balance: 0, dueDate: '2026-01-01' },     // settled
  ], '2026-11-29');
  assert.deepEqual(a, { d0_30: 100, d31_60: 200, d61_90: 300, d90p: 400 });
  assert.equal(ageingTotal(a), 1000);
});

test('payment pattern: settle date, days to pay, days late, on-time and partial rates', () => {
  const asOf = '2026-11-29';
  const early = inv('2026-09', '2026-09-05', 1000, [[1000, '2026-09-03']]);                 // -2
  const late = inv('2026-10', '2026-10-05', 1000, [[400, '2026-10-06'], [600, '2026-10-15']]); // +10, settled by 2nd payment
  const partial = inv('2026-11', '2026-11-05', 1000, [[300, '2026-11-07']]);                // part paid
  const unpaid = inv('2026-08', '2026-08-05', 1000, []);
  const future = inv('2026-12', '2026-12-05', 1000, []);                                    // not due: excluded
  assert.equal(settledOn(late), '2026-10-15');
  assert.equal(settledOn(partial), null);
  const all = [early, late, partial, unpaid, future];
  assert.equal(avgDaysToPay(all), 4);       // (-2 + 10) / 2
  assert.equal(avgDaysLate(all), 5);        // (0 + 10) / 2
  assert.equal(onTimeRate(all, asOf), 0.25); // 1 of 4 due invoices
  assert.equal(partialRate(all, asOf), 0.25);
  assert.equal(onTimeRate([], asOf), 0);
});

test('tenant score: contract formula and band edges', () => {
  assert.deepEqual([100, 85, 84, 70, 69, 50, 49, 0].map(scoreBand), ['Excellent', 'Excellent', 'Good', 'Good', 'Watch', 'Watch', 'At risk', 'At risk']);
  // perfect payer, 24 months tenure, 12 invoices: 100
  const perfect = Array.from({ length: 12 }, (_, i) => { const m = addMonths('2026-11', -i); return inv(m, `${m}-05`, 1000, [[1000, `${m}-04`]]); });
  const p = tenantScore({ invoices: perfect, asOf: '2026-11-29', tenureMonths: 24 });
  assert.equal(p.score, 100); assert.equal(p.band, 'Excellent'); assert.equal(p.lowData, false); assert.equal(p.invoices, 12);
  // same payer, zero tenure loses exactly the 10% tenure weight
  assert.equal(tenantScore({ invoices: perfect, asOf: '2026-11-29', tenureMonths: 0 }).score, 90);
  // never pays: on-time 0, arrears 100%, late 0 (nothing settled), tenure 0, partial 0 => 0.20 + 0.05 = 25
  const none = ['2026-09', '2026-10', '2026-11'].map((m) => inv(m, `${m}-05`, 1000, []));
  const n = tenantScore({ invoices: none, asOf: '2026-11-29', tenureMonths: 0 });
  assert.equal(n.score, 25); assert.equal(n.band, 'At risk');
});

test('tenant score: window is the last 12 months, low data under 3 invoices, null with nothing due', () => {
  const old = inv('2025-10', '2025-10-05', 1000, []);                        // 13 months back: outside the window
  const recent = inv('2026-11', '2026-11-05', 1000, [[1000, '2026-11-05']]);
  const s = tenantScore({ invoices: [old, recent], asOf: '2026-11-29', tenureMonths: 12 });
  assert.equal(s.invoices, 1); assert.equal(s.lowData, true); assert.equal(s.parts.arrearsRatio, 0);
  const empty = tenantScore({ invoices: [inv('2026-12', '2026-12-05', 1000, [])], asOf: '2026-11-29', tenureMonths: 3 });
  assert.deepEqual([empty.score, empty.band, empty.lowData], [null, null, true]);
});

test('economics: collection rate clamps, salary allocates by units, profit definitions', () => {
  assert.equal(collectionRate(50, 100), 0.5);
  assert.equal(collectionRate(150, 100), 1);
  assert.equal(collectionRate(10, 0), 0);
  assert.equal(allocateSalary(60000, 10, 40), 15000);
  assert.equal(allocateSalary(60000, 10, 0), 0);
  assert.equal(agencyProfit({ netCommission: 30000, propertyCosts: 5000, allocatedSalary: 15000 }), 10000);
  assert.equal(landlordProfit({ rentCollected: 90000, propertyExpenses: 12000 }), 78000);
});

test('rollups: ranking direction and totals', () => {
  const r = (id: string, o: Partial<Rollup>): Rollup => ({ period: '2026-11', subjectKind: 'office', subjectId: id, properties: 1, units: 10, occupiedUnits: 8, tenants: 8, invoiced: 100, collected: 80, arrears: 20, arrearsAgeing: { d0_30: 20, d31_60: 0, d61_90: 0, d90p: 0 }, collectionRate: 0.8, commissionNet: 5, collectionCost: 1, salaryCost: 2, expenses: 1, profit: 1, openConflicts: 0, generatedAt: '', ...o });
  const rows = [r('a', { collected: 50, arrears: 50 }), r('b', { collected: 90, arrears: 10 }), r('c', { collected: 70, arrears: 30, openConflicts: 2 })];
  assert.deepEqual(rankRollups(rows, 'collected').map((x) => x.subjectId), ['b', 'c', 'a']);
  assert.deepEqual(rankRollups(rows, 'arrears').map((x) => x.subjectId), ['b', 'c', 'a']);
  assert.deepEqual(rankRollups(rows, 'openConflicts').map((x) => x.subjectId), ['a', 'b', 'c']);
  const t = totalRollups(rows);
  assert.equal(t.collected, 210); assert.equal(t.invoiced, 300); assert.equal(t.collectionRate, 0.7); assert.equal(t.openConflicts, 2);
});
