// Run:  npm run test:accounting      (Node's built-in runner; the modules under test are pure .ts files)
import test from 'node:test';
import assert from 'node:assert/strict';
import { allocateInvoice, buildPropertyMonth, commissionOn, percentOf, sumResults } from './rentAccounting.ts';
import type { InvoiceFacts, PaymentFact } from './rentAccounting.ts';
import { effectiveCostPct, feeTable, normalizeTier, platformFeePct, rentFeeBreakdown } from './feeSchedule.ts';

const inv = (over: Partial<InvoiceFacts> = {}): InvoiceFacts => ({
  id: 1, tenantId: 1, tenantName: 'Amina', unit: 'A1', billingMonth: '2026-11',
  rent: 10000, water: 0, power: 0, other: 0, total: 10000, amountPaid: 0, ...over,
});
const sys = (amount: number, cost: number, invoiceId = 1): PaymentFact => ({ invoiceId, amount, channel: 'system', collectionCost: cost });
const cash = (amount: number, invoiceId = 1): PaymentFact => ({ invoiceId, amount, channel: 'direct', collectionCost: 0 });
const opts = (over = {}) => ({ commissionRatePct: 10, includeBills: true, tier: 'free', ...over });

// ---------- fee schedule (pinned to the SAME vectors as PAY functions/test/rent-flat-split.check.js) ----------
test('fee schedule: the account holder receives 9,825 / 9,850 / 9,860 / 9,875 / 9,885 on KES 10,000 (free..enterprise)', () => {
  const net = (t: string) => rentFeeBreakdown(10000, t).netPayoutMinor / 100;
  assert.deepEqual(['free', 'solo', 'business', 'pro', 'enterprise'].map(net), [9825, 9850, 9860, 9875, 9885]);
});
test('fee schedule: platform % by plan, retired starter/low and unknown pay the free rate', () => {
  assert.deepEqual(['free', 'solo', 'business', 'pro', 'enterprise'].map(platformFeePct), [0.75, 0.5, 0.4, 0.25, 0.15]);
  for (const t of ['starter', 'low', '', undefined, null, 'toString', '__proto__']) assert.equal(platformFeePct(t as string), 0.75, String(t));
  assert.equal(normalizeTier('professional'), 'pro');
});
test('fee schedule: tenant surcharge is capped at KES 150, so the Paystack share is 1,350 on KES 100,000 (cost 1,850 on solo)', () => {
  const b = rentFeeBreakdown(100000, 'solo');
  assert.deepEqual([b.tenantFeeMinor, b.paystackEstimateMinor, b.paystackShareMinor, b.platformFeeMinor, b.collectionCostMinor], [15000, 150000, 135000, 50000, 185000]);
  assert.equal(effectiveCostPct(100000, 'solo'), 1.85);
  assert.equal(effectiveCostPct(10000, 'enterprise'), 1.15);
});
test('fee table has five rows and no starter', () => {
  const rows = feeTable(10000);
  assert.deepEqual(rows.map((r) => r.tier), ['free', 'solo', 'business', 'pro', 'enterprise']);
  assert.equal(rows[0].tenantPays, 10050);
});

// ---------- rules 1-3: collected, rent first, commission on rent only ----------
test('a part-paid invoice earns commission on what was paid, not on the billed rent', () => {
  const a = allocateInvoice(inv({ water: 1500, total: 11500, amountPaid: 4000 }), [cash(4000)]);
  assert.equal(a.rentCollected, 4000); assert.equal(a.billsCollected, 0); assert.equal(a.outstanding, 7500); assert.equal(a.status, 'partial');
  const r = buildPropertyMonth([inv({ water: 1500, total: 11500, amountPaid: 4000 })], [cash(4000)], opts());
  assert.equal(r.commission.earned, 400); assert.equal(r.commission.pendingOnOutstanding, 600);
});
test('rent is settled first, then water, power, other', () => {
  const i = inv({ water: 1500, power: 800, other: 200, total: 12500, amountPaid: 11000 });
  const a = allocateInvoice(i, [cash(11000)]);
  assert.deepEqual([a.rentCollected, a.water, a.power, a.other, a.outstanding], [10000, 1000, 0, 0, 1500]);
});
test('commission is never charged on bills', () => {
  const r = buildPropertyMonth([inv({ water: 2000, total: 12000, amountPaid: 12000 })], [cash(12000)], opts());
  assert.equal(r.commission.earned, 1000);   // 10% of 10,000 rent, not of 12,000
});

// ---------- rule 4: collection costs are the agent's, never the landlord's ----------
test('RENT 10,000 via the platform: landlord is owed 10,000 - commission, the transaction cost comes out of the agent', () => {
  const r = buildPropertyMonth([inv({ amountPaid: 10000 })], [sys(10000, 175)], opts());
  assert.equal(r.statement.netPayable, 9000);
  assert.ok(!r.statement.lines.some((l) => /fee|transaction|paystack|platform/i.test(l.label)), 'no fee line in the landlord statement');
  assert.deepEqual([r.agent.commission, r.agent.collectionCost, r.agent.netCommission], [1000, 175, 825]);
  assert.equal(r.funds.systemReceived, 9825);          // what actually reached the agent's account
  assert.equal(r.funds.balances, true);
});
test('the same rent paid in cash has the same landlord statement and no cost', () => {
  const a = buildPropertyMonth([inv({ amountPaid: 10000 })], [sys(10000, 175)], opts());
  const b = buildPropertyMonth([inv({ amountPaid: 10000 })], [cash(10000)], opts());
  assert.equal(a.statement.netPayable, b.statement.netPayable);
  assert.deepEqual(a.statement.lines, b.statement.lines);
  assert.equal(b.agent.netCommission, 1000);
});
test('a mix of channels: cost only on the platform part', () => {
  const r = buildPropertyMonth([inv({ amountPaid: 10000 })], [sys(6000, 105), cash(4000)], opts());
  assert.deepEqual([r.totals.systemCollected, r.totals.directCollected, r.agent.collectionCost], [6000, 4000, 105]);
  assert.equal(r.funds.balances, true);
});
test('a platform payment missing its transaction record is estimated from the schedule and flagged', () => {
  const r = buildPropertyMonth([inv({ amountPaid: 10000 })], [], opts({ tier: 'free' }));
  assert.equal(r.agent.collectionCost, 175); assert.equal(r.totals.estimatedCostPayments, 1);
  assert.ok(r.warnings.some((w) => /estimated/.test(w)));
  const pro = buildPropertyMonth([inv({ amountPaid: 10000 })], [], opts({ tier: 'pro' }));
  assert.equal(pro.agent.collectionCost, 125);
});

// ---------- rule 5: bills toggle ----------
test('bills ON adds them to the landlord, OFF leaves them out; commission is identical', () => {
  const i = inv({ water: 1500, total: 11500, amountPaid: 11500 });
  const on = buildPropertyMonth([i], [sys(11500, 200)], opts({ includeBills: true }));
  const off = buildPropertyMonth([i], [sys(11500, 200)], opts({ includeBills: false }));
  assert.equal(on.statement.netPayable, 10500);    // 10,000 + 1,500 - 1,000
  assert.equal(off.statement.netPayable, 9000);    // 10,000 - 1,000
  assert.equal(on.commission.earned, off.commission.earned);
  assert.equal(off.funds.billsKept, 1500); assert.equal(on.funds.billsKept, 0);
  assert.ok(on.statement.lines.some((l) => l.type === 'water')); assert.ok(!off.statement.lines.some((l) => l.type === 'water'));
  assert.equal(on.funds.balances && off.funds.balances, true);
});

// ---------- rule 6: agreed costs ----------
test('agreed costs: the agent\'s own fee is agent income, a third-party cost is passed on; both reduce the landlord', () => {
  const r = buildPropertyMonth([inv({ amountPaid: 10000 })], [cash(10000)], opts({
    agreedCosts: [{ description: 'Letting fee', amount: 500, retainedByAgent: true }, { description: 'Plumber', amount: 700, retainedByAgent: false }],
  }));
  assert.equal(r.statement.netPayable, 10000 - 1000 - 500 - 700);
  assert.equal(r.agent.agentFees, 500); assert.equal(r.agent.totalIncome, 1500);
  assert.equal(r.funds.owedToThirdParties, 700); assert.equal(r.funds.balances, true);
});

// ---------- edges ----------
test('overpayment is held for the tenant and in no statement', () => {
  const r = buildPropertyMonth([inv({ amountPaid: 10500 })], [cash(10500)], opts());
  assert.equal(r.totals.rentCollected, 10000); assert.equal(r.totals.overpayment, 500); assert.equal(r.funds.overpaymentHeld, 500);
  assert.equal(r.funds.balances, true);
});
test('overpayment through the platform still balances (cost is on the whole payment)', () => {
  const r = buildPropertyMonth([inv({ amountPaid: 10500 })], [sys(10500, 184)], opts());
  assert.equal(r.funds.balances, true); assert.equal(r.funds.inHand, 10500 - 184);
});
test('0% commission: self-managed, no commission line, costs are the owner\'s', () => {
  const r = buildPropertyMonth([inv({ amountPaid: 10000 })], [sys(10000, 175)], opts({ commissionRatePct: 0 }));
  assert.equal(r.selfManaged, true); assert.ok(!r.statement.lines.some((l) => l.type === 'commission'));
  assert.equal(r.statement.netPayable, 10000); assert.equal(r.agent.netCommission, -175);
  assert.ok(r.warnings.some((w) => /0% commission/.test(w)));
});
test('costs above the commission raise a warning', () => {
  const r = buildPropertyMonth([inv({ rent: 1000, total: 1000, amountPaid: 1000 })], [sys(1000, 80)], opts({ commissionRatePct: 5 }));
  assert.ok(r.warnings.some((w) => /higher than the commission/.test(w)));
});
test('an unpaid invoice contributes nothing collected', () => {
  const r = buildPropertyMonth([inv()], [], opts());
  assert.deepEqual([r.totals.collected, r.commission.earned, r.statement.netPayable, r.totals.outstanding], [0, 0, 0, 10000]);
});
test('commission rounding is half-up on cents and uses integer maths', () => {
  assert.equal(commissionOn(3333.33, 7.5), 250); assert.equal(percentOf(333333, 7.5), 25000);
  assert.equal(commissionOn(0.1 + 0.2, 10), 0.03);
});
test('range totals add the months', () => {
  const a = buildPropertyMonth([inv({ amountPaid: 10000 })], [sys(10000, 175)], opts());
  const b = buildPropertyMonth([inv({ amountPaid: 5000 })], [cash(5000)], opts());
  const t = sumResults([a, b]);
  assert.deepEqual([t.commission, t.collectionCost, t.netCommission, t.owedToLandlords], [1500, 175, 1325, 13500]);
});

// ---------- the invariant, for any input ----------
test('INVARIANT: the funds balance to the cent for random portfolios, channels, bills, costs and overpayments', () => {
  let seed = 12345;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  for (let n = 0; n < 400; n++) {
    const invoices: InvoiceFacts[] = []; const payments: PaymentFact[] = [];
    const count = 1 + Math.floor(rnd() * 6);
    for (let k = 1; k <= count; k++) {
      const rent = Math.round(rnd() * 80000 * 100) / 100 + 1;
      const water = rnd() < 0.5 ? Math.round(rnd() * 3000 * 100) / 100 : 0;
      const power = rnd() < 0.3 ? Math.round(rnd() * 2000 * 100) / 100 : 0;
      const other = rnd() < 0.2 ? Math.round(rnd() * 1000 * 100) / 100 : 0;
      const total = Math.round((rent + water + power + other) * 100) / 100;
      const paidFraction = [0, 0.3, 0.7, 1, 1.15][Math.floor(rnd() * 5)];
      const paid = Math.round(total * paidFraction * 100) / 100;
      invoices.push({ id: k, tenantId: k, tenantName: `T${k}`, billingMonth: '2026-11', rent, water, power, other, total, amountPaid: paid });
      const viaSystem = rnd() < 0.5 ? Math.round(paid * rnd() * 100) / 100 : 0;
      if (viaSystem > 0) payments.push({ invoiceId: k, amount: viaSystem, channel: 'system', collectionCost: rentFeeBreakdown(viaSystem, 'solo').collectionCostMinor / 100 });
      if (paid - viaSystem > 0 && rnd() < 0.9) payments.push({ invoiceId: k, amount: Math.round((paid - viaSystem) * 100) / 100, channel: 'direct', collectionCost: 0 });
    }
    const agreedCosts = rnd() < 0.5 ? [{ description: 'x', amount: Math.round(rnd() * 2000), retainedByAgent: rnd() < 0.5 }] : [];
    const r = buildPropertyMonth(invoices, payments, { commissionRatePct: [0, 5, 7.5, 10, 12.25][Math.floor(rnd() * 5)], includeBills: rnd() < 0.5, tier: 'solo', agreedCosts });
    assert.equal(r.funds.balances, true, `run ${n} failed to balance`);
    assert.ok(r.agent.commission >= 0);
    assert.ok(!r.statement.lines.some((l) => /fee|transaction/i.test(l.label)));
    assert.equal(Math.round((r.totals.rentCollected + r.totals.billsCollected) * 100), Math.round(r.totals.collected * 100));
  }
});

// ---------- PAY transaction document -> ledger row ----------
import { systemPaymentFromTransaction } from './systemPayment.ts';
const txDoc = (over: Record<string, unknown> = {}) => ({
  status: 'success', invoiceId: '77', billingMonth: '2026-11', amount: 10000, tier: 'free', completedAt: { seconds: 1793000000 },
  rentMinor: 1000000, tenantFeeMinor: 5000, paystackEstimateMinor: 15000, landlordPaystackMinor: 10000, conveniencePct: 0.75,
  convenienceMinor: 7500, deductionsMinor: 17500, collectionCostMinor: 17500, netPayoutMinor: 982500, feeVersion: 2, ...over,
});
test('ledger: a v2 transaction document gives the exact cost PAY fixed at charge time', () => {
  const r = systemPaymentFromTransaction('INV_1', txDoc())!;
  assert.deepEqual([r.invoiceId, r.amount, r.tenantFee, r.landlordPaystackFee, r.platformFee, r.collectionCost, r.netPayout, r.estimated, r.feeVersion],
    [77, 10000, 50, 100, 75, 175, 9825, false, 2]);
});
test('ledger: a v1 document (deductionsMinor only) is exact too; a document with no fee fields is estimated and flagged', () => {
  const v1 = systemPaymentFromTransaction('A', txDoc({ collectionCostMinor: undefined, feeVersion: undefined }))!;
  assert.equal(v1.collectionCost, 175); assert.equal(v1.estimated, false); assert.equal(v1.feeVersion, 1);
  const old = systemPaymentFromTransaction('B', { status: 'success', invoiceId: 5, amount: 10000, completedAt: 1793000000000 }, 'pro')!;
  assert.equal(old.estimated, true); assert.equal(old.collectionCost, 125); assert.equal(old.netPayout, 9875);
});
test('ledger: only successful, valid, positive transactions become rows', () => {
  assert.equal(systemPaymentFromTransaction('x', txDoc({ status: 'pending' })), null);
  assert.equal(systemPaymentFromTransaction('x', txDoc({ invoiceId: 'abc' })), null);
  assert.equal(systemPaymentFromTransaction('x', txDoc({ rentMinor: 0, amount: 0 })), null);
  assert.equal(systemPaymentFromTransaction('x', txDoc({ completedAt: undefined })), null);
});
test('ledger: the tenant surcharge is recorded but is never part of the amount credited to the invoice', () => {
  const r = systemPaymentFromTransaction('x', txDoc())!;
  assert.equal(r.amount, 10000); assert.equal(r.tenantFee, 50);
});

// ---------- the app's own cost (plan + SMS) ----------
import { chargeShare, platformCostForMonth } from './platformCosts.ts';
test('platform cost: a monthly plan is an expense of the month it was paid', () => {
  const c = { reference: 'S1', kind: 'subscription' as const, amount: 1900, paidAt: '2026-11-03T08:00:00Z', periodMonths: 1 };
  assert.equal(chargeShare(c, '2026-11'), 1900); assert.equal(chargeShare(c, '2026-12'), 0); assert.equal(chargeShare(c, '2026-10'), 0);
});
test('platform cost: an annual plan is spread over its 12 months and the shares add up to exactly what was paid', () => {
  const c = { reference: 'S2', kind: 'subscription' as const, amount: 19000, paidAt: '2026-06-20T00:00:00Z', periodMonths: 12 };
  let total = 0;
  for (let m = 0; m < 14; m++) { const d = new Date(Date.UTC(2026, 5 + m, 1)); total += Math.round(chargeShare(c, d.toISOString().slice(0, 7)) * 100); }
  assert.equal(total, 1900000); assert.equal(chargeShare(c, '2027-06'), 0); assert.equal(chargeShare(c, '2026-05'), 0);
  assert.equal(Math.round(chargeShare(c, '2026-06') * 100), 158334);   // the odd cents land in the first months
});
test('platform cost: month totals split subscription and SMS', () => {
  const m = platformCostForMonth([
    { reference: 'S', kind: 'subscription', amount: 1900, paidAt: '2026-11-03T00:00:00Z', periodMonths: 1, planName: 'Business' },
    { reference: 'M', kind: 'sms', amount: 350, paidAt: '2026-11-09T00:00:00Z', periodMonths: 1, tokens: 500 },
    { reference: 'Z', kind: 'sms', amount: 70, paidAt: '2026-10-09T00:00:00Z', periodMonths: 1 },
  ], '2026-11');
  assert.deepEqual([m.subscription, m.sms, m.total, m.items.length], [1900, 350, 2250, 2]);
});

// ---------- CSV export ----------
import { buildReportCsv, csvCell } from './exportCsv.ts';
test('csv: text cells are quoted, quotes doubled, formula-looking cells neutralised, numbers plain', () => {
  assert.equal(csvCell('He said "hi"'), '"He said ""hi"""');
  assert.equal(csvCell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
  assert.equal(csvCell('-5 plumber'), `"'-5 plumber"`);
  assert.equal(csvCell(1234.5), '1234.50'); assert.equal(csvCell(-0.1 - 0.2), '-0.30');
});
test('csv: the report shows commission gross, then collection cost taken off, then net income', () => {
  const csv = buildReportCsv({
    month: '2026-11', generatedOn: '2026-11-27', commissionGross: 1000, agentFees: 500, externalIncome: 300, totalRevenue: 1800, collectionCosts: 175,
    grossProfit: 1625, operatingExpenses: 2250, netIncome: -625,
    properties: [{ name: 'Mwangaza', commissionRatePct: 10, rentBilled: 10000, rentCollected: 10000, billsCollected: 0, systemCollected: 10000, directCollected: 0, commission: 1000, collectionCost: 175, netCommission: 825, agentFees: 500, owedToLandlord: 8500, outstandingRent: 0, includeBills: true }],
    income: [{ source: 'Consulting', description: 'Valuation', propertyName: 'Business', amount: 300 }], expenses: [{ category: 'software', description: 'Plan', amount: 1900, repeats: false }],
  });
  assert.ok(csv.includes('"Less: collection costs (transaction and platform fees, cut from commission)",-175.00'));
  assert.ok(csv.includes('"Net income",-625.00'));
  assert.ok(csv.includes('"Mwangaza",10.00,10000.00'));
  assert.ok(csv.endsWith('\r\n'));
});

test('settlement: agency money stays out of the landlord statement, full settlement earns no commission', () => {
  const inv = (id: number, extra: object) => ({ id, tenantId: id, tenantName: 'T', billingMonth: '2026-12', rent: 0, water: 0, power: 0, other: 0, total: 0, amountPaid: 1000, ...extra });
  const r = buildPropertyMonth(
    [inv(1, { rent: 1000 }), inv(2, { rent: 1000, rentSettlement: 'full' }), inv(3, { rent: 1000, rentSettlement: 'agency' }),
     inv(4, { other: 1000, otherSettlement: 'agency' }), inv(5, { other: 1000, otherSettlement: 'commission' }), inv(6, { other: 1000 })],
    [1, 2, 3, 4, 5, 6].map((invoiceId) => ({ invoiceId, amount: 1000, channel: 'direct' as const, collectionCost: 0 })),
    { commissionRatePct: 10, includeBills: false },
  );
  assert.equal(r.totals.rentCollected, 2000);
  assert.equal(r.agent.commission, 200);
  assert.equal(r.agent.agencyCharges, 2000);
  assert.equal(r.statement.netPayable, 2800);
  assert.equal(r.funds.billsKept, 1000);
  assert.equal(r.totals.collected, 6000);
  assert.ok(r.funds.balances);
});
