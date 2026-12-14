// Rent transaction fees: the single PMS-side copy of the schedule. PURE (no imports), integer minor units (KES x 100).
// It MIRRORS PAY functions/src/desk/rentFees.ts (the server is authoritative and stamps the real numbers on every
// transaction). PMS uses it for two things only: the pricing page, and the estimate for a payment whose transaction
// document has not reached this device yet. Both repos are pinned to the same vectors in their tests.
//
//   tenant surcharge   = min(KES 150, 0.5% of rent)      added on top, paid by the TENANT
//   Paystack estimate  = 1.5% of rent (cap KES 3,000)
//   Paystack share     = Paystack estimate - tenant surcharge        (the "tenant cut removed")
//   platform fee       = plan % of rent: free 0.75 | solo 0.50 | business 0.40 | pro 0.25 | enterprise 0.15
//   collection cost    = Paystack share + platform fee      -> borne by the account holder
//                        An AGENCY's cost comes out of its COMMISSION, never out of the landlord's rent.

export type PlanTier = 'free' | 'solo' | 'business' | 'pro' | 'enterprise';

/** Selling order. Starter is retired and has no entry. */
export const PLAN_TIERS: readonly PlanTier[] = ['free', 'solo', 'business', 'pro', 'enterprise'];

export const PLATFORM_FEE_PCT: Readonly<Record<PlanTier, number>> = {
  free: 0.75,
  solo: 0.5,
  business: 0.4,
  pro: 0.25,
  enterprise: 0.15,
};

export const FEE_SCHEDULE_VERSION = 2;
export const TENANT_SURCHARGE_PCT = 0.5;
export const TENANT_SURCHARGE_CAP_MINOR = 15_000;     // KES 150
export const PAYSTACK_PCT = 1.5;
export const PAYSTACK_CAP_MINOR = 300_000;            // KES 3,000

/** Plan -> tier the schedule prices. The retired Starter plan (`starter`, and the legacy `low`) pays the Free rate. */
export function normalizeTier(tier?: string | null): PlanTier {
  const t = String(tier ?? '').trim().toLowerCase();
  if (t === 'professional') return 'pro';
  if (t === 'custom') return 'enterprise';   // negotiated plan: priced at the top tier
  return (Object.prototype.hasOwnProperty.call(PLATFORM_FEE_PCT, t) ? t : 'free') as PlanTier;
}

export function platformFeePct(tier?: string | null): number {
  return PLATFORM_FEE_PCT[normalizeTier(tier)];
}

/** Half-up percentage of an integer amount; `pct` has at most 2 decimals (0.15, 1.5). Same arithmetic as PAY. */
const pctOf = (minor: number, pct: number): number => Math.floor((minor * Math.round(pct * 100) + 5000) / 10000);

export interface RentFeeBreakdown {
  rentMinor: number;
  tenantFeeMinor: number;
  chargeMinor: number;            // what the tenant pays: rent + surcharge
  paystackEstimateMinor: number;
  paystackShareMinor: number;     // Paystack estimate less the tenant's surcharge
  platformPct: number;
  platformFeeMinor: number;
  collectionCostMinor: number;    // paystackShare + platformFee
  netPayoutMinor: number;         // rent - collectionCost: what reaches the account holder
}

export function rentFeeBreakdown(rentKes: number, tier?: string | null): RentFeeBreakdown {
  const rentMinor = Math.round(rentKes * 100);
  if (!Number.isSafeInteger(rentMinor) || rentMinor <= 0) {
    return { rentMinor: 0, tenantFeeMinor: 0, chargeMinor: 0, paystackEstimateMinor: 0, paystackShareMinor: 0, platformPct: platformFeePct(tier), platformFeeMinor: 0, collectionCostMinor: 0, netPayoutMinor: 0 };
  }
  const tenantFeeMinor = Math.min(pctOf(rentMinor, TENANT_SURCHARGE_PCT), TENANT_SURCHARGE_CAP_MINOR);
  const paystackEstimateMinor = Math.min(pctOf(rentMinor, PAYSTACK_PCT), PAYSTACK_CAP_MINOR);
  const paystackShareMinor = Math.max(0, paystackEstimateMinor - tenantFeeMinor);
  const platformPct = platformFeePct(tier);
  const platformFeeMinor = pctOf(rentMinor, platformPct);
  const collectionCostMinor = paystackShareMinor + platformFeeMinor;
  return {
    rentMinor, tenantFeeMinor, chargeMinor: rentMinor + tenantFeeMinor, paystackEstimateMinor, paystackShareMinor,
    platformPct, platformFeeMinor, collectionCostMinor, netPayoutMinor: rentMinor - collectionCostMinor,
  };
}

/** Collection cost as a % of the rent, for display (e.g. "1.15%"). */
export function effectiveCostPct(rentKes: number, tier?: string | null): number {
  const b = rentFeeBreakdown(rentKes, tier);
  return b.rentMinor > 0 ? Math.round((b.collectionCostMinor / b.rentMinor) * 10000) / 100 : 0;
}

/** One row of the pricing page "Rent transaction fees" table, for a sample rent. All amounts in KES. */
export interface FeeTableRow {
  tier: PlanTier;
  platformPct: number;
  paystackSharePct: number;        // at the sample rent (the tenant surcharge cap raises it for large rents)
  totalPct: number;
  tenantPays: number;
  youReceive: number;
  costKes: number;
}

export function feeTable(sampleRentKes: number): FeeTableRow[] {
  return PLAN_TIERS.map((tier) => {
    const b = rentFeeBreakdown(sampleRentKes, tier);
    return {
      tier, platformPct: b.platformPct,
      paystackSharePct: Math.round((b.paystackShareMinor / b.rentMinor) * 10000) / 100,
      totalPct: Math.round((b.collectionCostMinor / b.rentMinor) * 10000) / 100,
      tenantPays: b.chargeMinor / 100, youReceive: b.netPayoutMinor / 100, costKes: b.collectionCostMinor / 100,
    };
  });
}
