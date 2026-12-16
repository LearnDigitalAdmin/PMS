// Thin client for the pmsLease callable (PAY functions). All lease data lives server-side; PMS only edits and generates the PDF.
import type { UnitCondition } from './unitCondition';
import { callable } from '../multiuser/firebase';
import type { Clause } from './defaultClauses';

export type LeaseStatus = 'draft' | 'active' | 'expiring' | 'expired' | 'terminated' | 'renewed';
export interface LeaseInput {
  id?: string; tenantId: number | string; propertyId: number | string; unitNumber: string; propertyName: string; premises: string;
  landlordName: string; landlordPhone?: string; tenantIdNo?: string; startDate: string; endDate: string;
  rent: number; deposit: number; dueDay: number; noticeDays: number; clauses: Clause[];
  /** Unit condition report, printed as Schedule 1 of the agreement. */
  condition?: UnitCondition;
  /** Rates and fixed charges that apply to the unit besides rent (water, power, garbage...), printed in the utilities clause. */
  charges?: string;
}
export interface Lease extends LeaseInput {
  id: string; status: LeaseStatus; officeId: string; tenantName: string; tenantPhone: string; link: string | null;
  pdfStale?: boolean; issuedAt?: string; renewsLeaseId?: string; createdAt: string;
}
export interface LeaseRequest {
  id: string; leaseId: string; kind: 'renew' | 'extend' | 'moveout'; status: 'pending' | 'approved' | 'rejected';
  tenantName: string; unitNumber: string; months?: number; moveOutDate?: string; note?: string; createdAt: string; officeId: string;
}
const fn = callable<Record<string, unknown>, unknown>('pmsLease');
const run = async <T,>(data: Record<string, unknown>): Promise<T> => (await fn(data)).data as T;

export const leaseApi = {
  list: () => run<{ leases: Lease[] }>({ op: 'list' }).then((r) => r.leases),
  save: (lease: LeaseInput) => run<{ id: string }>({ op: 'save', lease }),
  issue: (id: string, pdfBase64: string) => run<{ link: string; smsSent: boolean; status: LeaseStatus }>({ op: 'issue', id, pdfBase64 }),
  extend: (id: string, months: number) => run<{ endDate: string }>({ op: 'extend', id, months }),
  renew: (id: string, months: number) => run<{ id: string }>({ op: 'renew', id, months }),
  terminate: (id: string) => run<{ ok: true }>({ op: 'terminate', id }),
  requests: () => run<{ requests: LeaseRequest[] }>({ op: 'requests' }).then((r) => r.requests),
  decide: (requestId: string, decision: 'approved' | 'rejected', months?: number) => run<{ ok: true; newLeaseId?: string }>({ op: 'decide', requestId, decision, months }),
};
