// A new tenant gets their lease automatically: created from the tenant's own details (unit, rent, deposit, dates) with the default
// clauses (+ the locked data clause, added by the PDF), then issued (PDF + SMS link) when we know the landlord's name. It never blocks or
// fails the tenant being added: any problem is logged and the landlord can still make the lease from Leases.
import { database } from '../database/Database';
import { leaseApi } from './leaseApi';
import { cloneDefaults } from './defaultClauses';
import { leaseExtrasForUnit } from './unitExtras';
import { generateLeasePDF } from '../pdf/LeasePDF';
import { pdfToBase64 } from '../pdf/PDFService';
import { storedPartyName } from '../settings/BrandingSettings';

/** true: create + generate the agreement PDF and send the tenant the link. false: only save the draft. */
const AUTO_ISSUE = true;

const iso = (d: Date) => d.toISOString().slice(0, 10);
const addMonths = (d: string, n: number) => { const t = new Date(d + 'T00:00:00Z'); t.setUTCMonth(t.getUTCMonth() + n); t.setUTCDate(t.getUTCDate() - 1); return iso(t); };

export async function autoCreateLease(t: { id: number | string; propertyId: number; name: string; phone?: string; nationalId?: string | number; unitNumber?: string; rentAmount: number; depositAmount?: number; leaseStart?: string; leaseEnd?: string }): Promise<void> {
  try {
    const property = await database.getPropertyById(t.propertyId);
    const start = t.leaseStart || iso(new Date());
    const end = t.leaseEnd && t.leaseEnd > start ? t.leaseEnd : addMonths(start, 12);
    const landlordName = (localStorage.getItem('lease.landlordName') || storedPartyName() || '').trim();
    const input = {
      tenantId: t.id, propertyId: t.propertyId, unitNumber: t.unitNumber || '', propertyName: property?.name || '', premises: property?.name || '',
      landlordName: landlordName || 'The Landlord', tenantIdNo: t.nationalId != null ? String(t.nationalId) : '', startDate: start, endDate: end,
      rent: t.rentAmount, deposit: t.depositAmount ?? t.rentAmount, dueDay: 5, noticeDays: 30, clauses: cloneDefaults(),
      ...((await leaseExtrasForUnit(t.propertyId, t.unitNumber || '')) ?? {}),
    };
    const { id } = await leaseApi.save(input);
    if (!AUTO_ISSUE || !landlordName) return;   // no landlord name yet: stays a draft (Leases > Edit / issue), so a lease never goes out in the name "The Landlord"
    const pdf = await generateLeasePDF({ ...input, tenantName: t.name, tenantPhone: t.phone }, `LSE-${id.slice(0, 6).toUpperCase()}`);
    await leaseApi.issue(id, pdfToBase64(pdf));
  } catch (e) {
    console.warn('Auto lease failed (tenant was added):', e);
  }
}
