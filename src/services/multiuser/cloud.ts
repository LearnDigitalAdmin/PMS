/* eslint-disable @typescript-eslint/no-explicit-any -- SQLite rows and Firestore documents are untyped at this boundary */
// Everything that talks to Firebase for the multi-user ports: the Cloud Functions callables (PAY, live) and the Firestore reads
// the screens need (members, offices, conflicts, audit, notifications, rollups, move-outs, journal). Queries are written so
// the Firestore rules can PROVE them from their where() clauses (contract 6): a member that asks for more is refused by the
// server, a member that asks for exactly its scope is served.
import {
  collection, doc, getDoc, getDocs, onSnapshot, orderBy, limit, query, setDoc, where,
} from 'firebase/firestore';
import type { Query } from 'firebase/firestore';
import type {
  AuditEntry, MemberCollection, MoveOutRequest, NotificationDoc, Office, PmsMember, PmsRole, Rollup, StaffPay, SyncConflict,
} from '../../types/multiuser';
import { callable, fdb } from './firebase';
import { getSession } from './sessionStore';

const root = () => getSession().rootId;
const me = () => getSession().me;
const base = (p: string) => `users/${root()}/${p}`;
const data = <T,>(d: { id: string; data(): unknown }) => ({ ...(d.data() as object), id: (d.data() as { id?: unknown })?.id ?? d.id }) as T;

// ---------------- callables (names are the contract's) ----------------
export const fn = {
  findExistingUser: (r: { email?: string; nationalId?: string; phone?: string }) => callable<typeof r, { matches: Array<{ uid: string; nameMasked: string; phoneMasked: string; emailMasked: string; kinds: string[]; ownsPmsAccount: boolean; memberOfRootId: string | null }> }>('pmsFindExistingUser')(r).then((x) => x.data),
  createMember: (r: unknown) => callable<unknown, { uid: string; linked: boolean; collection: MemberCollection }>('pmsCreateMember')(r).then((x) => x.data),
  updateMember: (r: unknown) => callable<unknown, { ok: true }>('pmsUpdateMember')(r).then((x) => x.data),
  setMemberStatus: (r: { uid: string; status: 'active' | 'suspended' | 'removed' }) => callable<typeof r, { ok: true }>('pmsSetMemberStatus')(r).then((x) => x.data),
  assignProperties: (r: { memberUid: string; propertyIds: number[]; mode: 'set' | 'add' | 'remove' }) => callable<typeof r, { fanoutId: string }>('pmsAssignProperties')(r).then((x) => x.data),
  moveProperty: (r: { propertyId: number; toOfficeId: string }) => callable<typeof r, { fanoutId: string }>('pmsMoveProperty')(r).then((x) => x.data),
  tenantTransfer: (r: { op: 'create' | 'accept' | 'cancel' | 'list'; tenantLocalId?: string | number; code?: string }) => callable<typeof r, Record<string, any>>('pmsTenantTransfer')(r).then((x) => x.data),
  convertToAgency: (r: { confirmHeadOfficeAdmin: true; companyName: string }) => callable<typeof r, { ok: true }>('pmsConvertToAgency')(r).then((x) => x.data),
  createOffice: (r: unknown) => callable<unknown, { officeId: string; adminUid: string }>('pmsCreateOffice')(r).then((x) => x.data),
  setOfficePaystack: (r: { officeId: string; mode: 'ho' | 'own' }) => callable<typeof r, { ok: true }>('pmsSetOfficePaystack')(r).then((x) => x.data),
  resolveConflict: (r: { conflictId: string; kind: 'keep_first' | 'accept_second' | 'modify' | 'keep_both'; amount?: number; note: string }) => callable<typeof r, { ok: true }>('pmsResolveConflict')(r).then((x) => x.data),
  decideMoveOut: (r: { requestId: string; decision: 'confirmed' | 'rejected' }) => callable<typeof r, { ok: true }>('pmsDecideMoveOut')(r).then((x) => x.data),
};

// ---------------- members / staff pay / offices ----------------
const MEMBER_COLLECTIONS: MemberCollection[] = ['pms_staff', 'pms_officers', 'pms_agents'];

export async function listMembers(): Promise<PmsMember[]> {
  const s = getSession(); const r = root();
  const jobs: Array<Promise<PmsMember[]>> = [];
  const run = (col: MemberCollection, ...extra: ReturnType<typeof where>[]) =>
    getDocs(query(collection(fdb(), col), where('rootId', '==', r), ...extra)).then((snap) => snap.docs.map((d) => data<PmsMember>(d)));
  if (s.me.role === 'owner' || s.me.role === 'accountant') MEMBER_COLLECTIONS.forEach((c) => jobs.push(run(c)));
  else if (s.me.role === 'manager') jobs.push(run('pms_staff', where('role', '==', 'caretaker')));
  else if (s.me.role === 'office_admin') jobs.push(run('pms_agents', where('officeId', '==', s.me.officeId)));
  return (await Promise.all(jobs)).flat().filter((m) => m.status !== 'removed');
}

export async function listStaffPay(uid?: string): Promise<StaffPay[]> {
  const s = getSession();
  if (uid) { const d = await getDoc(doc(fdb(), base(`staffPay/${uid}`))); return d.exists() ? [d.data() as StaffPay] : []; }
  const col = collection(fdb(), base('staffPay'));
  if (s.me.role === 'owner' || s.me.role === 'accountant') return (await getDocs(col)).docs.map((d) => d.data() as StaffPay);
  if (s.me.role === 'office_admin') return (await getDocs(query(col, where('officeId', '==', s.me.officeId), where('memberRole', '==', 'agent')))).docs.map((d) => d.data() as StaffPay);
  const own = await getDoc(doc(fdb(), base(`staffPay/${s.me.uid}`)));
  return own.exists() ? [own.data() as StaffPay] : [];
}

export async function listOfficesCloud(): Promise<Office[]> {
  const s = getSession();
  const col = collection(fdb(), base('offices'));
  if (s.me.role === 'owner' || s.me.role === 'manager' || s.me.role === 'accountant') return (await getDocs(col)).docs.map((d) => data<Office>(d));
  const own = await getDoc(doc(fdb(), base(`offices/${s.me.officeId}`)));
  return own.exists() ? [data<Office>(own)] : [];
}

// ---------------- conflicts ----------------
function conflictQuery(onlyOpen: boolean): Query {
  const s = getSession(); const col = collection(fdb(), base('syncConflicts'));
  const cs = [] as ReturnType<typeof where>[];
  if (onlyOpen) cs.push(where('status', '==', 'open'));
  if (s.me.role === 'office_admin') cs.push(where('officeId', '==', s.me.officeId));
  else if (s.me.role === 'agent') cs.push(where('second.actor.uid', '==', s.me.uid));
  return query(col, ...cs);
}
export const conflicts = {
  listOpen: async () => (await getDocs(conflictQuery(true))).docs.map((d) => data<SyncConflict>(d)),
  listAll: async () => (await getDocs(conflictQuery(false))).docs.map((d) => data<SyncConflict>(d)),
  get: async (id: string) => { const d = await getDoc(doc(fdb(), base(`syncConflicts/${id}`))); if (!d.exists()) throw new Error('not-found'); return data<SyncConflict>(d); },
  subscribe: (cb: () => void) => onSnapshot(conflictQuery(true), () => cb(), () => undefined),
};

// ---------------- audit / notifications / rollups ----------------
export async function listAudit(f?: { actor?: string; officeId?: string; entityKind?: string; from?: string; to?: string }): Promise<AuditEntry[]> {
  const s = getSession(); const cs = [] as any[];
  if (s.me.role === 'office_admin') cs.push(where('officeId', '==', s.me.officeId));
  else if (f?.officeId) cs.push(where('officeId', '==', f.officeId));
  const snap = await getDocs(query(collection(fdb(), base('audit')), ...cs, orderBy('at', 'desc'), limit(300)));
  return snap.docs.map((d) => d.data() as AuditEntry).filter((a) =>
    (!f?.actor || a.actor.uid === f.actor) && (!f?.entityKind || a.entity.kind === f.entityKind) && (!f?.from || a.at >= f.from) && (!f?.to || a.at <= f.to));
}

export async function listNotifications(): Promise<NotificationDoc[]> {
  const snap = await getDocs(query(collection(fdb(), base('notifications')), where('toUid', '==', me().uid)));
  return snap.docs.map((d) => data<NotificationDoc>(d)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function listRollups(period: string, kind: 'office' | 'agent'): Promise<Rollup[]> {
  const s = getSession(); const sub = kind === 'office' ? 'offices' : 'agents';
  const col = collection(fdb(), base(`rollups/${period}/${sub}`));
  if (kind === 'office' && s.me.role === 'office_admin') { const d = await getDoc(doc(fdb(), base(`rollups/${period}/offices/${s.me.officeId}`))); return d.exists() ? [d.data() as Rollup] : []; }
  if (kind === 'agent' && s.me.role === 'office_admin') return (await getDocs(query(col, where('officeId', '==', s.me.officeId)))).docs.map((d) => d.data() as Rollup);
  if (kind === 'agent' && s.me.role === 'agent') { const d = await getDoc(doc(fdb(), base(`rollups/${period}/agents/${s.me.uid}`))); return d.exists() ? [d.data() as Rollup] : []; }
  if (s.me.role === 'owner' || s.me.role === 'manager' || s.me.role === 'accountant') return (await getDocs(col)).docs.map((d) => d.data() as Rollup);
  return [];
}

// ---------------- move-out requests ----------------
export async function listMoveOutsCloud(status?: 'pending' | 'confirmed' | 'rejected'): Promise<MoveOutRequest[]> {
  const s = getSession(); const col = collection(fdb(), base('moveOutRequests')); const cs = [] as any[];
  if (s.me.role === 'office_admin') cs.push(where('officeId', '==', s.me.officeId));
  else if (!(['owner', 'manager', 'accountant'] as PmsRole[]).includes(s.me.role)) cs.push(where('requestedBy.uid', '==', s.me.uid));
  const rows = (await getDocs(query(col, ...cs))).docs.map((d) => data<MoveOutRequest>(d));
  return rows.filter((m) => !status || m.status === status);
}
export async function createMoveOut(m: MoveOutRequest): Promise<void> {
  await setDoc(doc(fdb(), base(`moveOutRequests/${m.id}`)), JSON.parse(JSON.stringify(m)));
}

// ---------------- journal (accounting adjustments, contract 17.5) ----------------
export interface JournalDoc { uid: string; period: string; officeId: string; account: string; amount: number; note: string; createdBy: { uid: string; role: string; officeId: string }; createdAt: string; deleted: boolean }
export async function listJournal(period: string): Promise<JournalDoc[]> {
  const s = getSession(); const cs = [where('period', '==', period)] as any[];
  if (s.me.role === 'office_admin') cs.push(where('officeId', '==', s.me.officeId));
  return (await getDocs(query(collection(fdb(), base('journalEntries')), ...cs))).docs.map((d) => d.data() as JournalDoc).filter((j) => !j.deleted);
}
export async function addJournal(e: JournalDoc): Promise<void> {
  await setDoc(doc(fdb(), base(`journalEntries/${e.uid}`)), e);
}
