// Thin client for the pmsLandlord callable (PAY functions): landlord details, payout setup, management agreement, deductions.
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
  collectByDay: number; settleKind: 'within' | 'on'; settleWithinDays: number; settleOnDay: number;
  notifyPhones: string; notifyEmails: string; extraTerms: string; deductions: { label: string; amount: number }[];
}
export const emptyLandlord = (commissionPct = 10): LandlordDraft => ({
  name: '', phone: '', email: '', idNo: '', kraPin: '', address: '', payout: { channel: 'mpesa', accountNumber: '' },
  mode: 'direct', commissionPct, termMonths: 12, noticeDays: 60, collectByDay: 5, settleKind: 'within', settleWithinDays: 3, settleOnDay: 10,
  notifyPhones: '', notifyEmails: '', extraTerms: '', deductions: [],
});
export interface Deduction { id: string; label: string; totalMinor: number; remainingMinor: number; status: 'open' | 'cleared' | 'cancelled'; createdAt: string }
export interface LandlordRecord {
  propertyId: string; propertyName: string; mode: 'direct' | 'legacy'; commissionPct: number; landlord: { name: string; phone: string; email?: string; idNo?: string; kraPin?: string; address?: string };
  payout: { channel: string; label: string; accountNumber: string; accountName?: string }; settlement: { collectByDay: number; settleWithinDays?: number; settleOnDay?: number };
  deductions: Deduction[]; link: string | null; version: number; status: string; startDate: string; termMonths: number; noticeDays: number; notifyPhones: string[]; notifyEmails?: string[];
}
const fn = callable<Record<string, unknown>, unknown>('pmsLandlord');
const run = async <T,>(data: Record<string, unknown>): Promise<T> => (await fn(data)).data as T;

export const landlordApi = {
  list: () => run<{ landlords: LandlordRecord[] }>({ op: 'list' }).then((r) => r.landlords),
  get: (propertyId: string | number) => run<{ landlord: LandlordRecord }>({ op: 'get', propertyId: String(propertyId) }).then((r) => r.landlord),
  /** Saves details, sets up Paystack payout and (re)generates + sends the agreement. */
  save: (propertyId: string | number, p: { propertyName: string; propertyAddress?: string; officeId?: string; draft: LandlordDraft; brand?: Record<string, unknown> }) => {
    const d = p.draft;
    return run<{ landlord: LandlordRecord; link: string }>({
      op: 'save', propertyId: String(propertyId), propertyName: p.propertyName, propertyAddress: p.propertyAddress, officeId: p.officeId, brand: p.brand,
      landlord: { name: d.name, phone: d.phone, email: d.email, idNo: d.idNo, kraPin: d.kraPin, address: d.address, payout: { ...d.payout, accountName: d.payout.accountName || d.name } },
      mode: d.mode, commissionPct: d.commissionPct, termMonths: d.termMonths, noticeDays: d.noticeDays,
      settlement: { collectByDay: d.collectByDay, ...(d.settleKind === 'on' ? { settleOnDay: d.settleOnDay } : { settleWithinDays: d.settleWithinDays }) },
      notifyPhones: d.notifyPhones.split(/[,\s]+/).filter(Boolean), notifyEmails: d.notifyEmails.split(/[,\s;]+/).filter(Boolean), extraTerms: d.extraTerms,
      deductions: d.deductions.filter((x) => x.label.trim() && x.amount > 0),
    });
  },
  addDeduction: (propertyId: string | number, label: string, amount: number) => run<{ id: string }>({ op: 'addDeduction', propertyId: String(propertyId), label, amount }),
  cancelDeduction: (propertyId: string | number, id: string) => run<{ ok: true }>({ op: 'cancelDeduction', propertyId: String(propertyId), id }),
  /** Re-send the current agreement (SMS link + email with the PDF) to landlord and agency, without regenerating. */
  resend: (propertyId: string | number) => run<{ ok: true }>({ op: 'resend', propertyId: String(propertyId) }),
  owed: (propertyId: string | number) => run<{ owedMinor: number; count: number }>({ op: 'owed', propertyId: String(propertyId) }),
  payout: (propertyId: string | number) => run<{ result: { paidMinor: number; count: number } }>({ op: 'payout', propertyId: String(propertyId) }).then((r) => r.result),
};
