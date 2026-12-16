// Thin client for the pmsLandlord callable (PAY functions): landlord details, payout setup, management agreement, deductions.
import { database } from '../database/Database';
import { callable } from '../multiuser/firebase';
import { resolveBrand } from '../settings/BrandingSettings';

/** Agency header for the agreement PDF: white-label profile when the plan allows it, else the agency name. The SAMUHIA footer is added server-side. */
export function brandForAgreement(officeId?: string): Record<string, unknown> {
  let user: { tier?: string; name?: string } | null = null;
  try { user = JSON.parse(localStorage.getItem('currentUser') || 'null'); } catch { /* none */ }
  const b = resolveBrand(user, officeId, null);
  return { displayName: b.whiteLabel ? b.displayName : (b.partyName || b.displayName), address: b.address, phone: b.phone, email: b.email, accent: b.accent, logo: b.logo };
}

export interface LandlordPayout { channel: 'mpesa' | 'bank'; accountNumber: string; bankCode?: string; bankName?: string; accountName?: string }
export interface LandlordDraft {
  name: string; phone: string; email: string; idNo: string; kraPin: string; address: string; payout: LandlordPayout;
  mode: 'direct' | 'legacy'; commissionPct: number; termMonths: number; noticeDays: number;
  collectByDay: number; settleKind: 'cycle' | 'within' | 'on'; settleWithinDays: number; settleOnDay: number;
  notifyPhones: string; notifyEmails: string; extraTerms: string; feeTenantPct: number; deductions: { label: string; amount: number; flag: DeductionFlag }[];
}
export const emptyLandlord = (commissionPct = 10): LandlordDraft => ({
  name: '', phone: '', email: '', idNo: '', kraPin: '', address: '', payout: { channel: 'mpesa', accountNumber: '' },
  mode: 'direct', commissionPct, termMonths: 12, noticeDays: 60, collectByDay: 5, settleKind: 'cycle', settleWithinDays: 3, settleOnDay: 10,
  notifyPhones: '', notifyEmails: '', extraTerms: '', feeTenantPct: 0, deductions: [],
});
/** agency_fee = the agency's own income; third_party = a cost the agency pays for the landlord (money it passes on). */
export type DeductionFlag = 'agency_fee' | 'third_party';
export interface Deduction { id: string; label: string; flag?: DeductionFlag; totalMinor: number; remainingMinor: number; status: 'open' | 'cleared' | 'cancelled'; createdAt: string }
export interface LandlordRecord {
  propertyId: string; propertyName: string; mode: 'direct' | 'legacy'; commissionPct: number; landlord: { name: string; phone: string; email?: string; idNo?: string; kraPin?: string; address?: string };
  payout: { channel: string; label: string; accountNumber: string; accountName?: string }; settlement: { collectByDay: number; settleWithinDays?: number; settleOnDay?: number };
  deductions: Deduction[]; feeSplit?: { tenantPct: number; agencyPct: number }; link: string | null; version: number; status: string; startDate: string; termMonths: number; noticeDays: number; notifyPhones: string[]; notifyEmails?: string[];
}
// Built on first use, NOT at import: this module is now pulled in by AccountingService (early in the sync graph), and callable()
// needs the Firebase app, which FirebaseSync initialises only after its imports have evaluated.
const run = async <T,>(data: Record<string, unknown>): Promise<T> => (await callable<Record<string, unknown>, unknown>('pmsLandlord')(data)).data as T;

export const landlordApi = {
  list: () => run<{ landlords: LandlordRecord[] }>({ op: 'list' }).then((r) => r.landlords),
  get: (propertyId: string | number) => run<{ landlord: LandlordRecord }>({ op: 'get', propertyId: String(propertyId) }).then((r) => r.landlord),
  /** Saves details, sets up Paystack payout and (re)generates + sends the agreement. */
  save: async (propertyId: string | number, p: { propertyName: string; propertyAddress?: string; officeId?: string; draft: LandlordDraft; brand?: Record<string, unknown> }) => {
    const d = p.draft;
    // The property's fixed fees (garbage...) go into the agreement as their own article.
    const fixedFees = (await database.getPropertyById(Number(propertyId)).catch(() => null))?.config?.fixedFees ?? [];
    return run<{ landlord: LandlordRecord; link: string }>({ fixedFees,
      op: 'save', propertyId: String(propertyId), propertyName: p.propertyName, propertyAddress: p.propertyAddress, officeId: p.officeId, brand: p.brand,
      landlord: { name: d.name, phone: d.phone, email: d.email, idNo: d.idNo, kraPin: d.kraPin, address: d.address, payout: { ...d.payout, accountName: d.payout.accountName || d.name } },
      mode: d.mode, commissionPct: d.commissionPct, termMonths: d.termMonths, noticeDays: d.noticeDays,
      settlement: { collectByDay: d.collectByDay, ...(d.settleKind === 'cycle' ? { cycle: true } : d.settleKind === 'on' ? { settleOnDay: d.settleOnDay } : { settleWithinDays: d.settleWithinDays }) },
      notifyPhones: d.notifyPhones.split(/[,\s]+/).filter(Boolean), notifyEmails: d.notifyEmails.split(/[,\s;]+/).filter(Boolean), extraTerms: d.extraTerms, feeSplit: { tenantPct: d.feeTenantPct },
      deductions: d.deductions.filter((x) => x.label.trim() && x.amount > 0),
    });
  },
  addDeduction: (propertyId: string | number, label: string, amount: number, flag: DeductionFlag = 'third_party') => run<{ id: string }>({ op: 'addDeduction', propertyId: String(propertyId), label, amount, flag }),
  /** Server decides: only the internal account can use direct pay / held-funds payouts. */
  caps: () => run<{ internal: boolean }>({ op: 'caps' }).then((r) => r.internal).catch(() => false),
  cancelDeduction: (propertyId: string | number, id: string) => run<{ ok: true }>({ op: 'cancelDeduction', propertyId: String(propertyId), id }),
  /** Re-send the current agreement (SMS link + email with the PDF) to landlord and agency, without regenerating. */
  resend: (propertyId: string | number) => run<{ ok: true }>({ op: 'resend', propertyId: String(propertyId) }),
  ledger: (propertyId: string | number, month?: string) => run<{ rows: { applied?: { label: string; flag?: string; amountMinor: number }[]; deductionsMinor: number }[] }>({ op: 'ledger', propertyId: String(propertyId), month }),
  owed: (propertyId: string | number) => run<{ owedMinor: number; count: number }>({ op: 'owed', propertyId: String(propertyId) }),
  payout: (propertyId: string | number) => run<{ result: { paidMinor: number; count: number } }>({ op: 'payout', propertyId: String(propertyId) }).then((r) => r.result),
};

const noDeal = new Set<string>();
/** Deductions recovered from rent under the landlord agreement in `month`, as statement lines (agent passes them on). [] when none or offline. */
export async function landlordDealCosts(propertyId: number, month: string): Promise<{ description: string; amount: number; retainedByAgent: boolean; category: string }[]> {
  const k = String(propertyId); if (noDeal.has(k)) return [];
  try {
    const { rows } = await landlordApi.ledger(propertyId, month);
    const by = new Map<string, { m: number; own: boolean }>();
    for (const r of rows) for (const a of r.applied ?? []) { const k = `${a.flag ?? ''}|${a.label}`; by.set(k, { m: (by.get(k)?.m ?? 0) + a.amountMinor, own: a.flag === 'agency_fee' }); }
    return [...by].filter(([, v]) => v.m > 0).map(([k, v]) => ({ description: k.slice(k.indexOf('|') + 1), amount: v.m / 100, retainedByAgent: v.own, category: 'landlord-agreement' }));
  } catch (e) { if (/not-found|No landlord record/i.test(String((e as Error)?.message))) noDeal.add(k); return []; }
}
