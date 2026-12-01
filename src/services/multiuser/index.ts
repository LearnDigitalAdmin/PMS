/* eslint-disable @typescript-eslint/no-explicit-any -- SQLite rows and Firestore documents are untyped at this boundary */
// The multi-user ports the screens use (MULTIUSER_CONTRACT sections 14, 17). REAL implementations: session from the Firebase
// claims, scoped reads from the local SQLite, callables from PAY, Firestore reads for the cloud-only data. Same export names and
// signatures as the in-memory mock (`__mocks__/index.ts`, kept for UI development), so screens do not change.
import { useMemo, useSyncExternalStore } from 'react';
import { planCan as realPlanCan } from '../../types/multiuser';
import type { PlanFeature } from '../../types/multiuser';
import type { AuditEntry, MemberCollection, MoveOutRequest, PmsMember, PmsRole, ScopeMode, StaffPay, SyncConflict, NotificationDoc, Rollup, Office } from '../../types/multiuser';
import { can as realCan } from './permissions';
import type { Ctx } from './permissions';
import type { InvoiceRow, JournalEntry, MoveOutRow, PaymentRow, PropertyRow, RecordPaymentInput, Screening, TenantRow } from '../analytics/rows';
import { accountingService } from '../database/AccountingService';
import { database } from '../database/Database';
import { getSession, subscribeSession, bootstrapSession, refreshAssigned } from './sessionStore';
import type { SessionSnapshot } from './sessionStore';
import { configureRepo, listProperties, listTenants, listInvoices, listPayments, setScreening } from './repo';
import { scopePlan } from './scope';
import * as cloud from './cloud';
import * as moneyOps from './money';
import { writeAudit } from './audit';
import { actorOf } from './stamp';
import { newUid } from './audit.logic';
import { currentAuthUser } from './firebase';
import { currentSession } from './runtime';

export type Capability = string;
export type { PlanFeature } from '../../types/multiuser';

const ymNow = () => { const d = new Date(); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };
export const CURRENT_MONTH = ymNow();

// The repository reads the local SQLite narrowed to the signed-in member's scope.
configureRepo(
  { run: (sql, params) => database.db!.run(sql, params as any[]), query: (sql, params) => database.db!.query(sql, params as any[]) as Promise<{ values?: any[] }> },
  () => { const s = getSession(); return scopePlan({ uid: s.me.uid, role: s.me.role, officeId: s.me.officeId, scope: s.me.scope }); },
);

// ---------------- session + permissions ----------------
export function useSession(): Pick<SessionSnapshot, 'rootId' | 'accountType' | 'plan' | 'me' | 'offices' | 'ready'> {
  return useSyncExternalStore(subscribeSession, getSession, getSession);
}

export function usePermissions() {
  const s = useSyncExternalStore(subscribeSession, getSession, getSession);
  return useMemo(() => ({
    can: (capability: Capability, ctx?: Ctx) => realCan({ role: s.me.role, officeId: s.me.officeId, scope: s.me.scope, assignedPropertyIds: s.assignedPropertyIds }, capability, ctx),
    planCan: (feature: PlanFeature) => realPlanCan(s.plan, feature),
  }), [s]);
}
const canNow = (cap: Capability, ctx?: Ctx) => { const s = getSession(); return realCan({ role: s.me.role, officeId: s.me.officeId, scope: s.me.scope, assignedPropertyIds: s.assignedPropertyIds }, cap, ctx); };

class PortError extends Error {
  code: string;
  constructor(message: string, code = 'functions/failed-precondition') { super(message); this.code = code; }
}

const refreshSession = async () => { const u = currentAuthUser(); if (u) await bootstrapSession(u); };

// ---------------- section 14 ports ----------------
export const scoped = {
  properties: (f?: { officeId?: string }): Promise<PropertyRow[]> => listProperties(f),
  tenants: (f?: { propertyId?: number; officeId?: string; status?: string; q?: string }): Promise<TenantRow[]> => listTenants(f, canNow('tenant.viewSensitive')),
  invoices: (f?: { tenantId?: number; propertyId?: number; officeId?: string; month?: string }): Promise<InvoiceRow[]> => listInvoices(f),
  payments: (f?: { tenantId?: number; propertyId?: number; officeId?: string; status?: string; q?: string }): Promise<PaymentRow[]> => listPayments(f),
  rollups: (period: string, kind: 'office' | 'agent'): Promise<Rollup[]> => cloud.listRollups(period, kind),
  audit: (f?: { actor?: string; officeId?: string; entityKind?: string; from?: string; to?: string }): Promise<AuditEntry[]> => cloud.listAudit(f),
  notifications: (): Promise<NotificationDoc[]> => cloud.listNotifications(),
};

/** Keep the local conflict cache in step with the cloud (the payments list flags rows with an open conflict from it). */
async function cacheConflicts(list: SyncConflict[], all: boolean): Promise<void> {
  try {
    if (all) await database.db!.run('DELETE FROM conflicts_cache');
    else await database.db!.run(`DELETE FROM conflicts_cache WHERE status = 'open'`);
    for (const c of list) {
      await database.db!.run('INSERT OR REPLACE INTO conflicts_cache (id, status, office_id, invoice_key, json, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        [c.id, c.status, c.officeId, c.invoiceKey, JSON.stringify(c), c.createdAt]);
    }
  } catch (e) { console.warn('conflict cache skipped:', e); }
}

export const conflictService = {
  listOpen: async (): Promise<SyncConflict[]> => { const l = await cloud.conflicts.listOpen(); void cacheConflicts(l, false); return l; },
  listAll: async (): Promise<SyncConflict[]> => cloud.conflicts.listAll(),
  get: (id: string): Promise<SyncConflict> => cloud.conflicts.get(id),
  resolve: async (id: string, kind: 'keep_first' | 'accept_second' | 'modify' | 'keep_both', note: string, amount?: number): Promise<void> => {
    if (!canNow('conflict.resolve')) throw new PortError('forbidden-role', 'functions/permission-denied');
    if ((note ?? '').trim().length < 5) throw new PortError('note-required');
    if (kind === 'modify' && !(amount && amount > 0)) throw new PortError('amount-required');
    await cloud.fn.resolveConflict({ conflictId: id, kind, note: note.trim(), ...(kind === 'modify' ? { amount } : {}) });
    void cloud.conflicts.listOpen().then((l) => cacheConflicts(l, false));
    // pull the corrected payment/invoice figures the resolution produced
    void import('../sync/SyncCoordinator').then((m) => m.syncCoordinator.syncNow('manual')).catch(() => undefined);
  },
  subscribe: (cb: () => void): (() => void) => cloud.conflicts.subscribe(cb),
};

export const memberService = {
  list: (): Promise<PmsMember[]> => cloud.listMembers(),
  findExisting: (q: { email?: string; nationalId?: string; phone?: string }) => cloud.fn.findExistingUser(q),
  create: async (req: { role: Exclude<PmsRole, 'owner'>; officeId: string; person: { name: string; phone: string; email: string; nationalId: string }; scope?: ScopeMode; assignedPropertyIds?: number[]; pay?: Omit<StaffPay, 'memberUid' | 'updatedAt' | 'officeId'>; existingUid?: string; confirmLinkExisting?: boolean; invite?: 'sms' | 'none' }): Promise<{ uid: string; linked: boolean; collection: MemberCollection }> => {
    const r = await cloud.fn.createMember({ invite: 'sms', ...req });
    await refreshSession();   // the root now has multiUser = true
    return r;
  },
  update: async (req: { uid: string; patch: Partial<Pick<PmsMember, 'name' | 'phone' | 'email' | 'scope' | 'officeId'>>; pay?: Partial<StaffPay> }): Promise<void> => { await cloud.fn.updateMember(req); },
  setStatus: async (uid: string, status: 'active' | 'suspended' | 'removed'): Promise<void> => { await cloud.fn.setMemberStatus({ uid, status }); },
  assignProperties: async (uid: string, ids: number[], mode: 'set' | 'add' | 'remove'): Promise<void> => {
    await cloud.fn.assignProperties({ memberUid: uid, propertyIds: ids, mode });
    void import('../sync/SyncCoordinator').then((m) => m.syncCoordinator.syncNow('manual')).catch(() => undefined);
  },
  staffPay: (uid?: string): Promise<StaffPay[]> => cloud.listStaffPay(uid),
};

export const officeService = {
  list: (): Promise<Office[]> => cloud.listOfficesCloud(),
  create: async (req: { name: string; code: string; admin: { person: { name: string; phone: string; email: string; nationalId: string }; existingUid?: string; confirmLinkExisting?: boolean; pay: Omit<StaffPay, 'memberUid' | 'updatedAt' | 'officeId'> } }): Promise<{ officeId: string; adminUid: string }> => {
    const r = await cloud.fn.createOffice(req);
    await refreshSession();
    return r;
  },
  setPaystack: async (officeId: string, mode: 'ho' | 'own'): Promise<void> => { await cloud.fn.setOfficePaystack({ officeId, mode }); await refreshSession(); },
};

export const money = {
  recordPayment: (input: RecordPaymentInput) => moneyOps.recordPayment(input),
  approvePending: (uid: string) => moneyOps.approvePending(uid),
  reversePayment: (uid: string, note: string) => moneyOps.reversePayment(uid, note),
};

/** Same API as today's accounting service. Optional { officeId } is accepted on getPortfolioMonth (office filter: next step). */
export const accountingScoped = {
  getPropertyMonth: accountingService.getPropertyMonth.bind(accountingService),
  // `opts.officeId` is accepted so screens can pass it now; it is applied once the accounting engine takes an office filter.
  getPortfolioMonth: (userId: number, month: string, propertyId?: number, opts?: { officeId?: string }) => { void opts; return accountingService.getPortfolioMonth(userId, month, propertyId); },
};

// ---- extra ports (contract 17.4) ----
export const officeAdmin = {
  convertToAgency: async (req: { confirmHeadOfficeAdmin: true; companyName: string }): Promise<void> => { await cloud.fn.convertToAgency(req); await refreshSession(); },
  moveProperty: async (propertyId: number, toOfficeId: string): Promise<void> => {
    await cloud.fn.moveProperty({ propertyId, toOfficeId });
    void import('../sync/SyncCoordinator').then((m) => m.syncCoordinator.syncNow('manual')).catch(() => undefined);
  },
};

export const tenantService = {
  setScreening: async (tenantId: number, s: Screening): Promise<void> => {
    await setScreening(tenantId, s);
    const t = await database.getTenantById(tenantId);
    if (t) database.queueLiveSync(t.propertyId, { tenantId });
    void writeAudit('tenant.screening', { kind: 'tenant', id: tenantId }, `Updated screening for ${t?.name ?? tenantId}`);
  },
};

const withNames = async (rows: MoveOutRequest[]): Promise<MoveOutRow[]> => {
  const tenants = await listTenants();
  const by = new Map(tenants.map((t) => [t.id, t]));
  return rows.map((m) => { const t = by.get(m.tenantId); return { ...m, tenantName: t?.name ?? `Tenant ${m.tenantId}`, unit: t?.unit ?? '', propertyName: t?.propertyName ?? '' }; });
};

export const moveOutService = {
  list: async (status?: 'pending' | 'confirmed' | 'rejected'): Promise<MoveOutRow[]> => {
    const rows = await cloud.listMoveOutsCloud(status);
    try {
      await database.db!.run('DELETE FROM move_out_requests');
      for (const m of rows) await database.db!.run('INSERT OR REPLACE INTO move_out_requests (id, tenant_id, property_id, office_id, status, json, requested_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [m.id, m.tenantId, m.propertyId, m.officeId, m.status, JSON.stringify(m), m.requestedAt]);
    } catch { /* cache only */ }
    return withNames(rows);
  },
  request: async (r: { tenantId: number; moveOutDate: string; reason?: string }): Promise<void> => {
    const s = currentSession();
    if (!s) throw new PortError('not-signed-in');
    const t = (await listTenants({})).find((x) => x.id === r.tenantId);
    if (!t) throw new PortError('not-found');
    const req = { id: newUid().replace(/-/g, ''), tenantId: t.id, propertyId: t.propertyId, officeId: t.officeId, requestedBy: actorOf(s), requestedAt: new Date().toISOString(), moveOutDate: r.moveOutDate, ...(r.reason ? { reason: r.reason } : {}), status: 'pending' as const };
    await cloud.createMoveOut(req);
    await database.db!.run('INSERT OR REPLACE INTO move_out_requests (id, tenant_id, property_id, office_id, status, json, requested_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [req.id, req.tenantId, req.propertyId, req.officeId, 'pending', JSON.stringify(req), req.requestedAt]);
    void writeAudit('moveout.request', { kind: 'tenant', id: t.id }, `Move-out requested for ${t.name}`, { officeId: t.officeId });
  },
  decide: async (id: string, decision: 'confirmed' | 'rejected'): Promise<void> => {
    await cloud.fn.decideMoveOut({ requestId: id, decision });
    void import('../sync/SyncCoordinator').then((m) => m.syncCoordinator.syncNow('manual')).catch(() => undefined);
  },
};

export const journalService = {
  list: async (period: string): Promise<JournalEntry[]> => (await cloud.listJournal(period)).map((j) => ({ id: j.uid, period: j.period, officeId: j.officeId, account: j.account, amount: j.amount, note: j.note, by: j.createdBy.uid, at: j.createdAt })),
  add: async (e: Omit<JournalEntry, 'id' | 'by' | 'at'>): Promise<void> => {
    const s = currentSession();
    if (!s) throw new PortError('not-signed-in');
    if (!canNow('accounting.adjust')) throw new PortError('forbidden-role', 'functions/permission-denied');
    if ((e.note ?? '').trim().length < 5) throw new PortError('note-required');
    const a = actorOf(s);
    await cloud.addJournal({ uid: newUid().replace(/-/g, ''), period: e.period, officeId: e.officeId, account: e.account, amount: e.amount, note: e.note.trim(), createdBy: { uid: a.uid, role: a.role, officeId: a.officeId }, createdAt: new Date().toISOString(), deleted: false });
    void writeAudit('accounting.adjust', { kind: 'journal', id: e.account }, `Adjustment ${e.account}: ${e.amount}`, { officeId: e.officeId });
  },
};

// Android/web: keep the assigned-property list fresh after every download (the 'assigned' scope reads it).
export { refreshAssigned };
