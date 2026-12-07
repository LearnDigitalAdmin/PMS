// Default tenancy clauses. {{placeholders}} are filled when the PDF is generated. Landlords / agents can edit, remove or add clauses per lease.
export interface Clause { id: string; title: string; text: string; enabled: boolean; custom?: boolean }

export const PLACEHOLDERS = ['landlordName', 'tenantName', 'tenantIdNo', 'propertyName', 'unitNumber', 'premises', 'startDate', 'endDate', 'rent', 'deposit', 'dueDay', 'noticeDays'] as const;

export const DEFAULT_CLAUSES: Clause[] = [
  { id: 'term', title: 'Term', enabled: true, text: 'The tenancy begins on {{startDate}} and ends on {{endDate}}, unless renewed or ended earlier in line with this agreement.' },
  { id: 'rent', title: 'Rent', enabled: true, text: 'The Tenant shall pay rent of KES {{rent}} per month, in advance, on or before day {{dueDay}} of each month, through the payment channels given by the Landlord.' },
  { id: 'deposit', title: 'Security deposit', enabled: true, text: 'The Tenant has paid or shall pay a refundable security deposit of KES {{deposit}}. It is not to be used as rent. It is refunded within 30 days after the Tenant vacates, less lawful deductions for unpaid rent, utilities and damage beyond fair wear and tear.' },
  { id: 'utilities', title: 'Utilities and service charges', enabled: true, text: 'Unless stated otherwise in writing, the Tenant pays for electricity, water, garbage collection, security and any other service consumed or billed for the unit.' },
  { id: 'use', title: 'Use of the premises', enabled: true, text: 'The premises shall be used for residential purposes only by the Tenant and their immediate household, and not for any illegal activity or any activity that disturbs neighbours.' },
  { id: 'repairs', title: 'Repairs and maintenance', enabled: true, text: 'The Tenant keeps the premises clean and in good condition and reports defects promptly. The Landlord is responsible for structural repairs and for fixtures and fittings in working order at move-in. The Tenant pays for damage caused by their negligence or misuse.' },
  { id: 'alterations', title: 'Alterations', enabled: true, text: 'The Tenant shall not make alterations, additions or repainting without the Landlord\'s written consent.' },
  { id: 'subletting', title: 'Subletting and assignment', enabled: true, text: 'The Tenant shall not sublet, share for payment, or assign the premises or any part of it without the Landlord\'s written consent.' },
  { id: 'entry', title: 'Landlord\'s entry', enabled: true, text: 'The Landlord or their agent may enter the premises at reasonable times, with reasonable notice, to inspect, repair or show the premises, and at any time in an emergency.' },
  { id: 'late', title: 'Late payment and default', enabled: true, text: 'If rent is not paid by its due date the Landlord may issue a written notice to remedy. Continued default allows the Landlord to end the tenancy in line with the law.' },
  { id: 'renewal', title: 'Renewal and extension', enabled: true, text: 'The Tenant may request a renewal or extension through the Plot Yangu / PAY tenant portal before the end date. The request takes effect only when approved by the Landlord or their agent, who will confirm the new terms in writing.' },
  { id: 'termination', title: 'Termination and notice', enabled: true, text: 'Either party may end this tenancy by giving {{noticeDays}} days\' written notice. The Tenant shall hand over the premises clean and in the same condition as at move-in, fair wear and tear excepted, and return all keys.' },
  { id: 'law', title: 'Governing law', enabled: true, text: 'This agreement is governed by the laws of Kenya. Disputes shall first be discussed in good faith and, if unresolved, be referred to the competent tribunal or court.' },
];

/** Always part of every lease: cannot be edited, disabled or removed (the editor shows it read-only and the PDF adds it itself, so a saved lease cannot drop it). */
export const LOCKED_CLAUSE_ID = 'data-use';
export const LOCKED_CLAUSE: Clause = {
  id: LOCKED_CLAUSE_ID, title: 'Use of data', enabled: true,
  text: 'The Tenant and the Landlord agree that Plot Yangu and Samuhia may use the information in and around this tenancy (including tenancy, rent payment and account records) to run, secure and improve their services, to prevent fraud and abuse, to build and maintain rent payment histories and credit reports for the Tenant, and to produce anonymised or aggregated statistics. Personal data is handled in line with the Data Protection Act, 2019 of Kenya and is not sold to third parties. The Tenant may ask to see or correct their data through the Landlord or Samuhia.',
};
/** The clauses a lease really has: the editable ones (any stray copy of the locked clause removed) followed by the locked clause. */
export const withLockedClauses = (clauses: Clause[]): Clause[] => [...clauses.filter((c) => c.id !== LOCKED_CLAUSE_ID), { ...LOCKED_CLAUSE }];

export const cloneDefaults = (): Clause[] => DEFAULT_CLAUSES.map((c) => ({ ...c }));
export const newClause = (): Clause => ({ id: `x${Date.now().toString(36)}${Math.floor(Math.random() * 1e3)}`, title: '', text: '', enabled: true, custom: true });

export function fillPlaceholders(text: string, vars: Record<string, string | number>): string {
  return text.replace(/\{\{(\w+)\}\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
}
