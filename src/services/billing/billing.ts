// Per-unit billing set-up and property fixed fees. Everything here is whole shillings (no decimals) and pure, so the invoice form,
// the bulk generator, the lease and the landlord statement all use the same numbers.
import type { UnitCondition } from '../database/Units';

export interface MeterConfig { has: boolean; /** last reading on the meter (becomes "previous" on the next invoice) */ reading: number; /** KES per unit */ price: number; /** monthly standing fee */ standing: number }
export interface UnitFee { name: string; amount: number }
export interface UnitConfig { water: MeterConfig; power: MeterConfig; fees: UnitFee[]; /** false until the agent answered the meter question (or skipped it) */ billingSetUp: boolean }

export type FeePayer = 'tenant' | 'landlord';
/** Property-level fixed fee, e.g. garbage collection KES 1,000 a month for the whole property. */
export interface FixedFee {
  id: string; name: string; /** total per month for the property */ amount: number;
  /** who ultimately pays it */ payer: FeePayer;
  /** payer = tenant only: when fewer tenants than units share it, who covers the gap? landlord = each unit pays total/units and the landlord bears the rest;
   *  tenant = the occupied units share the whole amount (total/occupied) */
  shortfall: 'landlord' | 'tenant';
}
export interface PropertyConfig { fixedFees: FixedFee[] }

const meter = (m?: Partial<MeterConfig>): MeterConfig => ({ has: !!m?.has, reading: Math.max(0, Number(m?.reading) || 0), price: Math.max(0, Number(m?.price) || 0), standing: Math.max(0, Number(m?.standing) || 0) });
export const emptyUnitConfig = (): UnitConfig => ({ water: meter(), power: meter(), fees: [], billingSetUp: false });
export function parseUnitConfig(v: unknown): UnitConfig {
  try {
    const o = (typeof v === 'string' ? JSON.parse(v) : v) as Partial<UnitConfig> | null; if (!o || typeof o !== 'object') return emptyUnitConfig();
    return { water: meter(o.water), power: meter(o.power), billingSetUp: !!o.billingSetUp, fees: (Array.isArray(o.fees) ? o.fees : []).map((f) => ({ name: String(f?.name ?? '').slice(0, 60), amount: Math.max(0, Math.round(Number(f?.amount) || 0)) })).filter((f) => f.name && f.amount > 0) };
  } catch { return emptyUnitConfig(); }
}
export function parsePropertyConfig(v: unknown): PropertyConfig {
  try {
    const o = (typeof v === 'string' ? JSON.parse(v) : v) as Partial<PropertyConfig> | null; if (!o || typeof o !== 'object') return { fixedFees: [] };
    return { fixedFees: (Array.isArray(o.fixedFees) ? o.fixedFees : []).map((f, i) => ({ id: String(f?.id || `f${i + 1}`), name: String(f?.name ?? '').slice(0, 60), amount: Math.max(0, Math.round(Number(f?.amount) || 0)), payer: f?.payer === 'landlord' ? 'landlord' as const : 'tenant' as const, shortfall: f?.shortfall === 'tenant' ? 'tenant' as const : 'landlord' as const })).filter((f) => f.name && f.amount > 0) };
  } catch { return { fixedFees: [] }; }
}
export const stringifyConfig = (c: UnitConfig | PropertyConfig | null | undefined): string | null => (c ? JSON.stringify(c) : null);

/**
 * What each unit pays toward a property fixed fee, and what the landlord bears.
 * payer landlord                : tenants pay nothing, landlord bears the whole amount.
 * payer tenant, shortfall landlord: every unit's share is total/units (rounded up); empty units' shares are the landlord's.
 * payer tenant, shortfall tenant  : the occupied units share it all, total/occupied (rounded up).
 */
export function feeShare(fee: FixedFee, totalUnits: number, occupiedUnits: number): { perTenant: number; landlordBears: number } {
  const units = Math.max(1, totalUnits), occ = Math.max(0, Math.min(occupiedUnits, units));
  if (fee.payer === 'landlord') return { perTenant: 0, landlordBears: fee.amount };
  const per = Math.ceil(fee.amount / (fee.shortfall === 'tenant' ? Math.max(1, occ) : units));
  return { perTenant: per, landlordBears: Math.max(0, fee.amount - per * occ) };
}

/** Other-charges line items for one tenant's invoice: the unit's own fixed fees plus its share of each property fee. */
export function otherChargeLines(unit: UnitConfig, fees: FixedFee[], totalUnits: number, occupiedUnits: number): UnitFee[] {
  return [...unit.fees, ...fees.map((f) => ({ name: f.name, amount: feeShare(f, totalUnits, occupiedUnits).perTenant }))].filter((l) => l.amount > 0);
}
export const sumLines = (l: UnitFee[]): number => l.reduce((s, x) => s + x.amount, 0);
export const describeLines = (l: UnitFee[]): string => l.map((x) => `${x.name} ${x.amount.toLocaleString('en-KE')}`).join(', ');

/** Whole-shilling metered charge. */
export const meterAmount = (current: number, previous: number, price: number): number => Math.round(Math.max(0, current - previous) * price);

/** Prepaid: January's invoice is due on 5 January (the 5th of the billing month), and a payment more than 5 days late is in default. */
export const GRACE_DAYS = 5;
export const defaultDueDate = (billingMonth: string, day = 5): string => `${billingMonth}-${String(day).padStart(2, '0')}`;
export const graceEnds = (dueDate: string): string => { const d = new Date(dueDate + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + GRACE_DAYS); return d.toISOString().slice(0, 10); };
export const isInDefault = (dueDate: string | null | undefined, unpaid: boolean, today = new Date().toISOString().slice(0, 10)): boolean => !!dueDate && unpaid && today > graceEnds(dueDate);

/** Unit condition -> default ticks for the lease's condition report. */
export const conditionNote = (c: UnitCondition): string => (c === 'new' ? 'New unit' : c === 'old' ? 'Older unit: normal visible wear' : 'Maintained unit');

/** One readable sentence list of what a unit pays besides rent, for the lease ("Water KES 120 per unit, standing KES 100; ..."). */
export function chargesText(unit: UnitConfig, fees: FixedFee[], totalUnits: number, occupiedUnits: number): string {
  const kes = (n: number) => `KES ${n.toLocaleString('en-KE')}`;
  const parts: string[] = [];
  if (unit.water.has) parts.push(`water at ${kes(unit.water.price)} per unit consumed${unit.water.standing ? `, plus a standing fee of ${kes(unit.water.standing)} a month` : ''}`);
  if (unit.power.has) parts.push(`electricity at ${kes(unit.power.price)} per unit consumed`);
  for (const f of unit.fees) parts.push(`${f.name.toLowerCase()} ${kes(f.amount)} a month`);
  for (const f of fees) {
    const s = feeShare(f, totalUnits, occupiedUnits);
    if (f.payer === 'landlord') parts.push(`${f.name.toLowerCase()} (paid by the landlord, not charged to the tenant)`);
    else parts.push(`${f.name.toLowerCase()} ${kes(s.perTenant)} a month${f.shortfall === 'tenant' ? ' (the monthly total is shared by the occupied units, so this share rises if units are vacant)' : ' (the landlord bears any unshared part)'}`);
  }
  return parts.length ? parts.join('; ') : 'none other than the rent';
}
