// The rent accounting engine. PURE: no database, no clock, no UI. Every number the app shows about what was paid, what
// commission that earned, what the landlord is owed and what the agent really keeps comes from here, so the property
// economics tab, the landlord transcript, the agent dashboard and the Landlord Watch mirror can never disagree.
//
// THE RULES (each one is pinned by src/services/accounting/rentAccounting.test.ts)
//  1. COLLECTED, NOT BILLED. Only money actually received counts. A part-paid invoice counts what was paid.
//  2. RENT FIRST. Money received on an invoice settles its base rent first, then its bills (water, power, other).
//  3. COMMISSION IS ON RENT ONLY, on the rent actually collected. Never on bills, never on money not yet received.
//  4. COLLECTION COSTS ARE THE AGENT'S. A payment made through the platform costs (Paystack share + platform fee). That
//     cost comes out of the agent's COMMISSION. It is never in the landlord's statement: if the rent is 10,000 the
//     landlord is owed 10,000 - commission - agreed costs, whatever channel the tenant paid through.
//  5. BILLS TOGGLE. Bills collected are added to what the landlord receives (includeBills) or kept out of it. Either way
//     they never earn commission.
//  6. AGREED COSTS are deducted from the landlord. Each is either the agent's own fee (agent income) or a cost the agent
//     pays to a third party on the landlord's behalf (money the agent holds and passes on).
//  8. SETTLEMENT (per invoice, rent and other charges separately): 'commission' = landlord's, commission charged;
//     'full' = landlord's, no commission; 'agency' = the agency's own money, never in the landlord statement.
//     Unset: rent is 'commission'; other charges follow the bills toggle with no commission.
//  7. MONEY ALWAYS BALANCES: money in hand = owed to landlord + owed to third parties + bills kept + overpayments held
//     + what the agent keeps. `funds.balances` proves it for every result.
import { rentFeeBreakdown } from './feeSchedule.ts';

// ==================== INPUT ====================

export type Settlement = 'commission' | 'full' | 'agency';

export interface InvoiceFacts {
  rentSettlement?: Settlement;
  otherSettlement?: Settlement;
  id: number;
  tenantId: number;
  tenantName: string;
  unit?: string;
  billingMonth: string;
  rent: number;
  water: number;
  power: number;
  other: number;
  total: number;
  /** Amount recorded on the invoice (manual payments + payments synced down from the platform). */
  amountPaid: number;
}

export interface PaymentFact {
  invoiceId: number;
  amount: number;
  /** 'system' = paid through the platform (carries a collection cost); 'direct' = cash, bank, own M-Pesa (no cost). */
  channel: 'system' | 'direct';
  /** The cost of collecting this payment through the platform (KES). 0 for direct. */
  collectionCost: number;
  method?: string;
  date?: string;
  reference?: string;
  /** True when the cost was estimated from the fee schedule because the real transaction record is not on this device yet. */
  estimated?: boolean;
}

export interface AgreedCost {
  description: string;
  amount: number;
  /** true = the agent's own fee (agent income); false = paid to a third party for the landlord (agent passes it on). */
  retainedByAgent: boolean;
  category?: string;
}

export interface ExtraCredit {
  description: string;
  amount: number;
}

export interface StatementOptions {
  commissionRatePct: number;
  /** Add the bills collected to what the landlord receives. */
  includeBills: boolean;
  /** The account holder's plan, only used to estimate the cost of a platform payment missing its transaction record. */
  tier?: string;
  agreedCosts?: AgreedCost[];
  extraCredits?: ExtraCredit[];
}

// ==================== OUTPUT ====================

export interface InvoiceAllocation {
  commissionBase: number;      // collected money that earns commission
  pendingBase: number;         // uncollected money that will earn commission
  agencyCollected: number;     // collected money that belongs to the agency
  forcedOther: number;         // other charges that go to the landlord whatever the bills toggle says
  invoiceId: number;
  tenantId: number;
  tenantName: string;
  unit?: string;
  billed: number;
  rentBilled: number;
  billsBilled: number;
  paid: number;                // received (capped at the invoice total)
  rentCollected: number;
  water: number;
  power: number;
  other: number;
  billsCollected: number;
  systemCollected: number;     // part of `paid` that came through the platform
  directCollected: number;
  systemReceived: number;      // RAW money received through the platform, overpayment included (for the funds balance)
  directReceived: number;
  collectionCost: number;      // cost of every platform payment on this invoice
  commission: number;
  outstanding: number;
  outstandingRent: number;
  overpayment: number;
  status: 'paid' | 'partial' | 'unpaid';
  estimatedCost: boolean;
}

export interface StatementLine {
  key: string;
  label: string;
  amount: number;
  kind: 'income' | 'deduction';
  type: 'rent' | 'water' | 'power' | 'other' | 'commission' | 'agreed' | 'credit';
  retainedByAgent?: boolean;
}

export interface PropertyMonthResult {
  month?: string;
  commissionRatePct: number;
  includeBills: boolean;
  /** 0% commission: the owner collects for themselves, so the collection costs are their own. Same maths, different words. */
  selfManaged: boolean;
  invoices: InvoiceAllocation[];
  totals: {
    billed: number;
    rentBilled: number;
    billsBilled: number;
    collected: number;
    rentCollected: number;          // landlord's rent only
    agencyCollected: number;
    water: number;
    power: number;
    other: number;
    billsCollected: number;
    systemCollected: number;
    directCollected: number;
    outstanding: number;
    outstandingRent: number;
    overpayment: number;
    systemPayments: number;
    estimatedCostPayments: number;
  };
  commission: {
    earned: number;                 // % of rent collected
    pendingOnOutstanding: number;   // what the unpaid rent will earn when collected
  };
  /** What the landlord sees. Contains NO transaction or platform fee, by rule 4. */
  statement: {
    lines: StatementLine[];
    income: number;
    deductions: number;
    netPayable: number;
  };
  /** What the agent's business earns from this property-month. */
  agent: {
    commission: number;
    collectionCost: number;         // cut from the commission
    netCommission: number;          // commission - collectionCost (can be negative)
    agentFees: number;              // agreed costs that are the agent's own fee, plus agencyCharges
    agencyCharges: number;          // collected rent/charges marked as the agency's
    totalIncome: number;            // netCommission + agentFees
    costRatioPct: number;           // collectionCost as % of commission (0 when no commission)
  };
  funds: {
    systemReceived: number;         // what the platform actually paid into the agent's account: system amount - cost
    directReceived: number;
    extraCredits: number;
    inHand: number;
    owedToLandlord: number;
    owedToThirdParties: number;
    billsKept: number;              // bills collected but not passed to the landlord (includeBills off)
    overpaymentHeld: number;
    agentKeeps: number;
    balances: boolean;
  };
  warnings: string[];
}

// ==================== MONEY HELPERS (integer cents; KES at the edges) ====================

const toMinor = (kes: number): number => Math.round((Number.isFinite(kes) ? kes : 0) * 100);
const toKes = (minor: number): number => Math.round(minor) / 100;
const pos = (n: number): number => (n > 0 ? n : 0);

/** Half-up percentage of an integer amount; the rate may have 2 decimals (7.5, 7.55). */
export function percentOf(minor: number, ratePct: number): number {
  return Math.floor((minor * Math.round(Math.max(0, ratePct) * 100) + 5000) / 10000);
}

/** Commission on a rent amount (KES in, KES out). The one place commission is computed. */
export function commissionOn(rentCollectedKes: number, ratePct: number): number {
  return toKes(percentOf(toMinor(rentCollectedKes), ratePct));
}

// ==================== ALLOCATION ====================

/**
 * Settle one invoice from the money received on it. Rent first, then water, power, other.
 * Payments recorded on the invoice that the ledger does not explain (`amountPaid` > ledger) are treated as a platform
 * payment whose transaction record has not arrived yet, with an ESTIMATED cost, so totals always agree with the invoice.
 */
export function allocateInvoice(inv: InvoiceFacts, payments: PaymentFact[], tier?: string): InvoiceAllocation {
  const rent = toMinor(inv.rent);
  const water = toMinor(inv.water);
  const power = toMinor(inv.power);
  const other = toMinor(inv.other);
  const total = rent + water + power + other;   // the components are the truth; a stale `total` must not skew the split

  let systemPaid = 0;
  let directPaid = 0;
  let cost = 0;
  let estimated = false;
  for (const p of payments) {
    const a = toMinor(p.amount);
    if (a <= 0) continue;
    if (p.channel === 'system') {
      systemPaid += a;
      cost += toMinor(p.collectionCost);
      if (p.estimated) estimated = true;
    } else {
      directPaid += a;
    }
  }
  const recorded = toMinor(inv.amountPaid);
  const unexplained = pos(recorded - (systemPaid + directPaid));
  if (unexplained > 0) {
    systemPaid += unexplained;
    cost += rentFeeBreakdown(unexplained / 100, tier).collectionCostMinor;
    estimated = true;
  }

  const received = systemPaid + directPaid;
  const settled = Math.min(received, total);
  const overpayment = received - settled;

  let left = settled;
  const take = (n: number): number => { const t = Math.min(left, n); left -= t; return t; };
  const rentC = take(rent);
  const waterC = take(water);
  const powerC = take(power);
  const otherC = take(other);

  // Of the money that settled the invoice, how much came through the platform: system money is counted first only for
  // reporting; overpayment is taken from the last payments, so it never changes rent/bill totals.
  const systemSettled = Math.min(systemPaid, settled);
  const directSettled = settled - systemSettled;

  const rentSet = inv.rentSettlement ?? 'commission';
  const otherSet = inv.otherSettlement;
  const llRent = rentSet === 'agency' ? 0 : rentC;
  const llOther = otherSet === 'agency' ? 0 : otherC;
  const agency = (rentC - llRent) + (otherC - llOther);
  const base = (r: number, o: number) => (rentSet === 'commission' ? r : 0) + (otherSet === 'commission' ? o : 0);

  const status: InvoiceAllocation['status'] = settled >= total && total > 0 ? 'paid' : settled > 0 ? 'partial' : 'unpaid';
  return {
    invoiceId: inv.id, tenantId: inv.tenantId, tenantName: inv.tenantName, unit: inv.unit,
    billed: toKes(total), rentBilled: toKes(rent), billsBilled: toKes(water + power + other),
    paid: toKes(settled), rentCollected: toKes(llRent),
    water: toKes(waterC), power: toKes(powerC), other: toKes(llOther), billsCollected: toKes(waterC + powerC + llOther),
    commissionBase: toKes(base(rentC, otherC)), pendingBase: toKes(base(rent - rentC, other - otherC)),
    agencyCollected: toKes(agency), forcedOther: toKes(otherSet === 'commission' || otherSet === 'full' ? otherC : 0),
    systemCollected: toKes(systemSettled), directCollected: toKes(directSettled),
    systemReceived: toKes(systemPaid), directReceived: toKes(directPaid),
    collectionCost: toKes(cost), commission: 0,
    outstanding: toKes(total - settled), outstandingRent: toKes(rentSet === 'agency' ? 0 : rent - rentC),
    overpayment: toKes(overpayment), status, estimatedCost: estimated,
  };
}

// ==================== THE PROPERTY MONTH ====================

export function buildPropertyMonth(
  invoices: InvoiceFacts[],
  payments: PaymentFact[],
  opts: StatementOptions,
  month?: string,
): PropertyMonthResult {
  const rate = Math.max(0, Number.isFinite(opts.commissionRatePct) ? opts.commissionRatePct : 0);
  const byInvoice = new Map<number, PaymentFact[]>();
  for (const p of payments) {
    const list = byInvoice.get(p.invoiceId);
    if (list) list.push(p); else byInvoice.set(p.invoiceId, [p]);
  }

  const rows = invoices.map((inv) => {
    const a = allocateInvoice(inv, byInvoice.get(inv.id) ?? [], opts.tier);
    a.commission = commissionOn(a.commissionBase, rate);
    return a;
  });

  // Totals are summed in integer cents so rounding never drifts.
  const sum = (pick: (r: InvoiceAllocation) => number): number => rows.reduce((s, r) => s + toMinor(pick(r)), 0);
  const rentCollectedM = sum((r) => r.rentCollected);
  const waterM = sum((r) => r.water);
  const powerM = sum((r) => r.power);
  const otherM = sum((r) => r.other);
  const billsCollectedM = waterM + powerM + otherM;
  const agencyM = sum((r) => r.agencyCollected);
  const forcedOtherM = sum((r) => r.forcedOther);
  const commissionBaseM = sum((r) => r.commissionBase);
  const systemM = sum((r) => r.systemCollected);
  const directM = sum((r) => r.directCollected);
  const costM = sum((r) => r.collectionCost);
  const overpayM = sum((r) => r.overpayment);
  const outstandingRentM = sum((r) => r.outstandingRent);

  const commissionM = percentOf(commissionBaseM, rate);
  const pendingCommissionM = percentOf(sum((r) => r.pendingBase), rate);

  // ---- landlord statement ----
  const lines: StatementLine[] = [];
  lines.push({ key: 'rent', label: 'Rent collected', amount: toKes(rentCollectedM), kind: 'income', type: 'rent' });
  if (opts.includeBills) {
    if (waterM > 0) lines.push({ key: 'water', label: 'Water charges collected', amount: toKes(waterM), kind: 'income', type: 'water' });
    if (powerM > 0) lines.push({ key: 'power', label: 'Power charges collected', amount: toKes(powerM), kind: 'income', type: 'power' });
  }
  const landlordOtherM = opts.includeBills ? otherM : forcedOtherM;
  if (landlordOtherM > 0) lines.push({ key: 'other', label: 'Other charges collected', amount: toKes(landlordOtherM), kind: 'income', type: 'other' });
  const credits = (opts.extraCredits ?? []).filter((c) => toMinor(c.amount) > 0);
  credits.forEach((c, i) => lines.push({ key: `credit-${i}`, label: c.description, amount: toKes(toMinor(c.amount)), kind: 'income', type: 'credit' }));
  if (rate > 0) {
    lines.push({ key: 'commission', label: `Agent commission (${trimPct(rate)}% of ${commissionBaseM === rentCollectedM ? 'rent collected' : 'commissionable collections'})`, amount: toKes(commissionM), kind: 'deduction', type: 'commission' });
  }
  const costs = (opts.agreedCosts ?? []).filter((c) => toMinor(c.amount) > 0);
  costs.forEach((c, i) => lines.push({ key: `agreed-${i}`, label: c.description, amount: toKes(toMinor(c.amount)), kind: 'deduction', type: 'agreed', retainedByAgent: c.retainedByAgent }));

  const incomeM = lines.filter((l) => l.kind === 'income').reduce((s, l) => s + toMinor(l.amount), 0);
  const deductionsM = lines.filter((l) => l.kind === 'deduction').reduce((s, l) => s + toMinor(l.amount), 0);
  const netPayableM = incomeM - deductionsM;

  // ---- agent ----
  const agentFeesM = costs.filter((c) => c.retainedByAgent).reduce((s, c) => s + toMinor(c.amount), 0);
  const thirdPartyM = costs.filter((c) => !c.retainedByAgent).reduce((s, c) => s + toMinor(c.amount), 0);
  const netCommissionM = commissionM - costM;

  // ---- funds ----
  const creditsM = credits.reduce((s, c) => s + toMinor(c.amount), 0);
  const systemReceivedM = sum((r) => r.systemReceived) - costM;
  const directReceivedM = sum((r) => r.directReceived);
  const inHandM = systemReceivedM + directReceivedM + creditsM;
  const billsKeptM = opts.includeBills ? 0 : billsCollectedM - forcedOtherM;
  const agentKeepsM = netCommissionM + agentFeesM + agencyM;
  const balances = inHandM === netPayableM + thirdPartyM + billsKeptM + overpayM + agentKeepsM;

  const warnings: string[] = [];
  if (rate === 0 && costM > 0) warnings.push('This property has 0% commission, so the collection costs are yours: nothing is taken from the landlord.');
  if (rate > 0 && costM > commissionM && costM > 0) warnings.push('Collection costs on platform payments are higher than the commission earned this month.');
  if (netPayableM < 0) warnings.push('Deductions are higher than what was collected: the landlord statement is negative.');
  if (overpayM > 0) warnings.push('A tenant paid more than the invoice total. The excess is held for the tenant and is not in any statement.');
  if (rows.some((r) => r.estimatedCost)) warnings.push('Some platform payments have not synced their exact fees yet, so their cost is estimated from the fee schedule.');
  if (!balances) warnings.push('Internal check failed: the funds do not balance. Please report this.');

  return {
    month, commissionRatePct: rate, includeBills: opts.includeBills, selfManaged: rate === 0,
    invoices: rows,
    totals: {
      billed: toKes(sum((r) => r.billed)), rentBilled: toKes(sum((r) => r.rentBilled)), billsBilled: toKes(sum((r) => r.billsBilled)),
      collected: toKes(rentCollectedM + billsCollectedM + agencyM), rentCollected: toKes(rentCollectedM), agencyCollected: toKes(agencyM),
      water: toKes(waterM), power: toKes(powerM), other: toKes(otherM), billsCollected: toKes(billsCollectedM),
      systemCollected: toKes(systemM), directCollected: toKes(directM),
      outstanding: toKes(sum((r) => r.outstanding)), outstandingRent: toKes(outstandingRentM), overpayment: toKes(overpayM),
      systemPayments: payments.filter((p) => p.channel === 'system' && p.amount > 0).length,
      estimatedCostPayments: rows.filter((r) => r.estimatedCost).length,
    },
    commission: { earned: toKes(commissionM), pendingOnOutstanding: toKes(pendingCommissionM) },
    statement: { lines, income: toKes(incomeM), deductions: toKes(deductionsM), netPayable: toKes(netPayableM) },
    agent: {
      commission: toKes(commissionM), collectionCost: toKes(costM), netCommission: toKes(netCommissionM),
      agentFees: toKes(agentFeesM + agencyM), agencyCharges: toKes(agencyM), totalIncome: toKes(netCommissionM + agentFeesM + agencyM),
      costRatioPct: commissionM > 0 ? Math.round((costM / commissionM) * 10000) / 100 : 0,
    },
    funds: {
      systemReceived: toKes(systemReceivedM), directReceived: toKes(directReceivedM), extraCredits: toKes(creditsM),
      inHand: toKes(inHandM), owedToLandlord: toKes(netPayableM), owedToThirdParties: toKes(thirdPartyM),
      billsKept: toKes(billsKeptM), overpaymentHeld: toKes(overpayM), agentKeeps: toKes(agentKeepsM), balances,
    },
    warnings,
  };
}

function trimPct(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}

// ==================== RANGES (the agent dashboard sums months) ====================

export function sumResults(results: PropertyMonthResult[]): {
  rentCollected: number; billsCollected: number; collected: number; commission: number; collectionCost: number;
  netCommission: number; agentFees: number; owedToLandlords: number; outstandingRent: number; pendingCommission: number;
  systemCollected: number; directCollected: number; systemPayments: number;
} {
  const s = (pick: (r: PropertyMonthResult) => number): number => results.reduce((a, r) => a + toMinor(pick(r)), 0) / 100;
  return {
    rentCollected: s((r) => r.totals.rentCollected), billsCollected: s((r) => r.totals.billsCollected), collected: s((r) => r.totals.collected),
    commission: s((r) => r.agent.commission), collectionCost: s((r) => r.agent.collectionCost), netCommission: s((r) => r.agent.netCommission),
    agentFees: s((r) => r.agent.agentFees), owedToLandlords: s((r) => r.statement.netPayable),
    outstandingRent: s((r) => r.totals.outstandingRent), pendingCommission: s((r) => r.commission.pendingOnOutstanding),
    systemCollected: s((r) => r.totals.systemCollected), directCollected: s((r) => r.totals.directCollected),
    systemPayments: results.reduce((a, r) => a + r.totals.systemPayments, 0),
  };
}
