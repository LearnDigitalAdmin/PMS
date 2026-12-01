// The app's own cost to the agent's business: the plan subscription and SMS credits. PURE.
// A plan paid for N months is an expense of amount/N in each of the N months starting with the month it was paid (accrual:
// an annual plan is not a one-month loss). SMS credits are expensed in the month bought.

export interface PlatformCharge {
  reference: string;
  kind: 'subscription' | 'sms';
  amount: number;
  paidAt: string;          // ISO
  periodMonths: number;
  planName?: string | null;
  tokens?: number | null;
}

export const monthOf = (iso: string): string => iso.slice(0, 7);
const index = (month: string): number => { const [y, m] = month.split('-').map(Number); return y * 12 + (m - 1); };

/** This charge's share of `month` (KES, 2 dp). The shares of a charge always add up to its amount. */
export function chargeShare(c: PlatformCharge, month: string): number {
  const periods = Math.max(1, Math.round(c.periodMonths || 1));
  const offset = index(month) - index(monthOf(c.paidAt));
  if (offset < 0 || offset >= periods) return 0;
  const cents = Math.round(c.amount * 100);
  const base = Math.floor(cents / periods);
  // the first months carry the remainder cents, so the shares sum exactly to the amount
  const extra = offset < cents - base * periods ? 1 : 0;
  return (base + extra) / 100;
}

export interface PlatformCostMonth { subscription: number; sms: number; total: number; items: Array<{ reference: string; kind: 'subscription' | 'sms'; label: string; amount: number }> }

export function platformCostForMonth(charges: PlatformCharge[], month: string): PlatformCostMonth {
  let subscription = 0; let sms = 0;
  const items: PlatformCostMonth['items'] = [];
  for (const c of charges) {
    const share = chargeShare(c, month);
    if (share <= 0) continue;
    if (c.kind === 'subscription') subscription += Math.round(share * 100); else sms += Math.round(share * 100);
    const label = c.kind === 'subscription'
      ? `${c.planName || 'Plot Yangu'} plan${c.periodMonths > 1 ? ` (1/${c.periodMonths} of ${c.amount.toLocaleString('en-KE')})` : ''}`
      : `SMS credits${c.tokens ? ` (${c.tokens.toLocaleString('en-KE')})` : ''}`;
    items.push({ reference: c.reference, kind: c.kind, label, amount: share });
  }
  return { subscription: subscription / 100, sms: sms / 100, total: (subscription + sms) / 100, items };
}

/** The plan price from the plans collection (Firestore), used for months where no plan payment row exists. */
export interface PlanFallback { planName: string; monthlyPrice: number; startMonth: string; endMonth: string }

export function addMonths(month: string, n: number): string { const i = index(month) + n; return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`; }

/** Months that have no recorded plan payment but fall inside the active paid plan get the plan's monthly price. Recorded payments always win. */
export function withPlanFallback(cost: PlatformCostMonth, month: string, fb: PlanFallback | null): PlatformCostMonth {
  if (!fb || !(fb.monthlyPrice > 0) || cost.subscription > 0 || month < fb.startMonth || month > fb.endMonth) return cost;
  const amount = Math.round(fb.monthlyPrice * 100) / 100;
  return { ...cost, subscription: amount, total: Math.round((amount + cost.sms) * 100) / 100, items: [{ reference: `plan:${month}`, kind: 'subscription', label: `${fb.planName} plan (monthly)`, amount }, ...cost.items] };
}
