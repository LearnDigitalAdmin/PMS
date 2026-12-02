/* eslint-disable prefer-const, @typescript-eslint/no-unused-vars */
// In-memory implementation of the AI1 ports (contract section 14) so the PMS UI runs before AI1 merges.
// Switch persona with ?mockRole=owner|manager|caretaker|office_admin|agent|accountant and ?mockType=agency|landlord
// (remembered for the browser session). Defaults: owner on a landlord account = today's single-user behaviour.
// Everything below `// ---- extra ports` is NOT in contract section 14: the UI needs it (see NEEDS in the hand-over note).
import { useSyncExternalStore } from 'react';
import { HO_OFFICE_ID, PLAN_MATRIX, planCan as realPlanCan } from '../../../types/multiuser.ts';
import type { PlanFeature } from '../../../types/multiuser.ts';
import { can as realCan } from '../permissions.ts';
import type { Ctx } from '../permissions.ts';
import type {
  AccountType, AuditEntry, ConflictKind, MemberCollection, MemberStatus, NotificationDoc, Office, PlanId, PmsMember, PmsRole, Rollup, ScopeMode,
  StaffPay, SyncConflict, ActorRef,
} from '../../../types/multiuser.ts';
import type { InvoiceRow, JournalEntry, MoveOutRow, PaymentRow, PropertyRow, RecordPaymentInput, Screening, TenantRow } from '../../analytics/rows.ts';
import { accountingService } from '../../database/AccountingService';

export type Capability = string;
export type { PlanFeature } from '../../../types/multiuser.ts';

// ---------------- state ----------------
const now = new Date();
const ym = (back: number) => { const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };
export const CURRENT_MONTH = ym(0);
const iso = (d = new Date()) => d.toISOString();
const sys = (role: ActorRef['role'], uid = 'system', officeId = HO_OFFICE_ID): ActorRef => ({ uid, role, officeId });

const qs = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : new URLSearchParams();
const store = (k: string, q: string | null) => { try { if (q) sessionStorage.setItem(k, q); return q || sessionStorage.getItem(k); } catch { return q; } };
const roleParam = (store('mockRole', qs.get('mockRole')) as PmsRole | null) ?? 'owner';
const typeParam = (store('mockType', qs.get('mockType')) as AccountType | null) ?? (['agent', 'office_admin', 'accountant'].includes(roleParam) ? 'agency' : 'landlord');

const offices: Office[] = typeParam === 'agency' ? [
  { id: 'nairobi', name: 'Nairobi Office', code: 'NBI', adminUid: 'u-office_admin', status: 'active', paystackMode: 'ho', smsTokenPolicy: 'shared', createdAt: iso(), createdBy: sys('owner', 'u-owner') },
] : [];
const OFFICE_IDS = typeParam === 'agency' ? [HO_OFFICE_ID, 'nairobi'] : [HO_OFFICE_ID];

const members: PmsMember[] = [
  ...(typeParam === 'agency' ? [
    { uid: 'u-office_admin', role: 'office_admin', officeId: 'nairobi', scope: 'office', name: 'Wanjiru Admin', phone: '0711000111', email: 'wanjiru@example.com', nationalId: '30000001' },
    { uid: 'u-agent', role: 'agent', officeId: 'nairobi', scope: 'assigned', name: 'Brian Agent', phone: '0722000222', email: 'brian@example.com', nationalId: '30000002' },
    { uid: 'u-agent2', role: 'agent', officeId: 'nairobi', scope: 'assigned', name: 'Mercy Agent', phone: '0733000333', email: 'mercy@example.com', nationalId: '30000003' },
    { uid: 'u-accountant', role: 'accountant', officeId: HO_OFFICE_ID, scope: 'account', name: 'Peter Accounts', phone: '0744000444', email: 'peter@example.com', nationalId: '30000004' },
  ] : [
    { uid: 'u-manager', role: 'manager', officeId: HO_OFFICE_ID, scope: 'account', name: 'Mary Manager', phone: '0755000555', email: 'mary@example.com', nationalId: '30000005' },
    { uid: 'u-caretaker', role: 'caretaker', officeId: HO_OFFICE_ID, scope: 'assigned', name: 'Joseph Caretaker', phone: '0766000666', email: 'joseph@example.com', nationalId: '30000006' },
  ]).map((m) => ({ ...m, rootId: 'root', status: 'active' as MemberStatus, linkedExistingUser: false, invitedBy: sys('owner', 'u-owner'), permVer: 1, createdAt: iso(), updatedAt: iso() } as PmsMember)),
];
const staffPay: StaffPay[] = members.map((m) => ({ memberUid: m.uid, officeId: m.officeId, amount: 45000, payDay: 28, costCentre: 'office', startDate: '2026-01-01', updatedAt: iso() }));

const mkProps = (): PropertyRow[] => {
  const mk = (id: number, name: string, officeId: string, n: number, rent: number, agents: string[], occ: number): PropertyRow => ({
    id, name, officeId, assignedAgentUids: agents,
    units: Array.from({ length: n }, (_, i) => ({ id: id * 100 + i, label: `${String.fromCharCode(65 + Math.floor(i / 4))}${(i % 4) + 1}`, rent: rent + (i % 3) * 1500, occupied: i < occ })),
  });
  return typeParam === 'agency'
    ? [mk(111, 'Kilimani Heights', 'nairobi', 8, 25000, ['u-agent'], 7), mk(112, 'Westlands Court', 'nairobi', 6, 32000, ['u-agent2'], 4), mk(113, 'Nyali Villas', HO_OFFICE_ID, 6, 40000, [], 5)]
    : [mk(111, 'Sunrise Apartments', HO_OFFICE_ID, 8, 14000, ['u-caretaker'], 7), mk(112, 'Green Court', HO_OFFICE_ID, 6, 18000, [], 4)];
};
let properties: PropertyRow[] = mkProps();

const NAMES = ['Amina Hassan', 'John Kamau', 'Grace Wanjiku', 'Peter Otieno', 'Faith Achieng', 'David Mwangi', 'Lucy Njeri', 'Samuel Kiptoo', 'Esther Akinyi', 'Brian Mutua', 'Naomi Chebet', 'Collins Oduya', 'Rose Atieno', 'Kevin Maina', 'Joy Wambui', 'Dennis Kariuki', 'Mary Nyambura', 'Victor Ouma', 'Alice Muthoni', 'Isaac Barasa', 'Tabitha Moraa', 'George Ndung\'u', 'Ruth Jepkoech', 'Martin Odhiambo'];
let tenants: TenantRow[] = []; let invoices: InvoiceRow[] = []; let payments: PaymentRow[] = [];
{
  let tid = 11111, iid = 1111111, k = 0;
  for (const p of properties) for (const u of p.units.filter((x) => x.occupied)) {
    const profile = k % 6; // 0 perfect, 1 late, 2 partial, 3 unpaid recently, 4 chronic, 5 perfect
    const t: TenantRow = {
      id: tid++, name: NAMES[k % NAMES.length], phone: `07${10000000 + k * 7919}`.slice(0, 10), propertyId: p.id, propertyName: p.name, unit: u.label, officeId: p.officeId,
      rent: u.rent, status: 'active', balance: 0, moveInDate: `${now.getUTCFullYear() - 1 - (k % 2)}-0${1 + (k % 9)}-01`, assignedAgentUids: p.assignedAgentUids,
      nationalId: `2${String(1000000 + k * 13331)}`, screening: { idVerified: k % 3 !== 0, phoneVerified: true, depositPaid: k % 2 === 0, contractSigned: k % 4 !== 0, referenceChecked: k % 5 === 0 },
    };
    for (let b = 3; b >= 0; b--) {
      const m = ym(b); const id = iid++;
      const inv: InvoiceRow = { id, number: `INV-${p.officeId === 'nairobi' ? 'NBI-' : ''}${m.replace('-', '')}-${id}`, tenantId: t.id, tenantName: t.name, propertyId: p.id, officeId: p.officeId, unit: u.label, billingMonth: m, dueDate: `${m}-05`, total: u.rent, amountPaid: 0 };
      const pay = (amount: number, day: string, method = 'mpesa') => {
        const key = `${p.id}:${t.id}:${m}`;
        payments.push({ uid: `p-${id}-${payments.length}`, invoiceId: id, invoiceKey: key, tenantId: t.id, tenantName: t.name, unit: u.label, propertyId: p.id, propertyName: p.name, officeId: p.officeId, amount, paymentDate: `${m}-${day}`, method, reference: method === 'cash' ? undefined : `QK${id}${payments.length}`, source: method === 'paystack' ? 'paystack' : 'manual', status: 'applied' });
        inv.amountPaid += amount;
      };
      const current = b === 0;
      if (profile === 0 || profile === 5) pay(u.rent, '03', k % 2 ? 'paystack' : 'mpesa');
      else if (profile === 1) pay(u.rent, current ? '04' : '14');
      else if (profile === 2) { pay(Math.round(u.rent * 0.6), '07'); if (!current && b > 1) pay(Math.round(u.rent * 0.4), '20', 'cash'); }
      else if (profile === 3) { if (!current) pay(u.rent, '05', 'bank'); }
      else if (b > 2) pay(u.rent, '25', 'cash');
      invoices.push(inv);
    }
    t.balance = invoices.filter((i) => i.tenantId === t.id).reduce((s, i) => s + i.total - i.amountPaid, 0);
    t.status = k === 7 ? 'notice' : t.balance > 0 ? 'arrears' : 'active';
    tenants.push(t); k++;
  }
}
const firstPay = payments.find((p) => p.status === 'applied' && p.invoiceKey.endsWith(CURRENT_MONTH))!;
let conflicts: SyncConflict[] = firstPay ? [{
  id: 'c-1', kind: 'payment_amount' as ConflictKind, invoiceKey: firstPay.invoiceKey, propertyId: firstPay.propertyId, officeId: firstPay.officeId,
  first: { actor: sys('owner', 'u-owner'), at: firstPay.paymentDate, source: 'manual', amount: firstPay.amount, paymentDate: firstPay.paymentDate, method: 'mpesa', reference: firstPay.reference, payload: {} },
  second: { actor: sys(typeParam === 'agency' ? 'agent' : 'caretaker', typeParam === 'agency' ? 'u-agent' : 'u-caretaker', firstPay.officeId), at: iso(new Date(Date.now() - 30 * 3600_000)), source: 'manual', amount: firstPay.amount - 500, paymentDate: firstPay.paymentDate, method: 'cash', payload: {} },
  status: 'open', createdAt: iso(new Date(Date.now() - 30 * 3600_000)), nag: { count: 2, lastAt: iso(), level: 1, escalatedAt: iso() },
}] : [];
let moveOuts: MoveOutRow[] = tenants[1] ? [{ id: 'm-1', tenantId: tenants[1].id, propertyId: tenants[1].propertyId, officeId: tenants[1].officeId, requestedBy: sys('caretaker', 'u-caretaker', tenants[1].officeId), requestedAt: iso(), moveOutDate: `${CURRENT_MONTH}-28`, reason: 'Relocating for work', status: 'pending', tenantName: tenants[1].name, unit: tenants[1].unit, propertyName: tenants[1].propertyName }] : [];
let audit: AuditEntry[] = [
  { id: 'a-1', at: iso(), actor: sys('owner', 'u-owner'), officeId: HO_OFFICE_ID, action: 'tenant.create', entity: { kind: 'tenant', id: String(tenants[0]?.id) }, summary: `Added tenant ${tenants[0]?.name}` },
  { id: 'a-2', at: iso(), actor: sys('owner', 'u-owner'), officeId: HO_OFFICE_ID, action: 'payment.record', entity: { kind: 'payment', id: firstPay?.uid ?? 'x' }, summary: `Recorded payment of KES ${firstPay?.amount}` },
  { id: 'a-3', at: iso(), actor: sys('owner', 'u-owner'), officeId: HO_OFFICE_ID, action: 'member.add', entity: { kind: 'member', id: members[0]?.uid ?? 'x' }, summary: `Added ${members[0]?.name}` },
];
let journal: JournalEntry[] = [];

// ---------------- session store ----------------
const role: PmsRole = roleParam;
const meOffice = role === 'agent' || role === 'office_admin' ? 'nairobi' : HO_OFFICE_ID;
const meScope: ScopeMode = role === 'agent' || role === 'caretaker' ? 'assigned' : role === 'office_admin' ? 'office' : 'account';
let accountType: AccountType = typeParam;
let plan: PlanId = (store('mockPlan', qs.get('mockPlan')) as PlanId | null) ?? (typeParam === 'agency' ? 'enterprise' : 'business');
let version = 0;
const listeners = new Set<() => void>();
const emit = () => { version++; snap = null; listeners.forEach((l) => l()); conflictListeners.forEach((l) => l()); };
const subscribeStore = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };
const conflictListeners = new Set<() => void>();
const me = () => { const m = members.find((x) => x.role === role); return { uid: role === 'owner' ? 'u-owner' : m?.uid ?? `u-${role}`, role, officeId: meOffice, scope: meScope, name: role === 'owner' ? 'Account Owner' : m?.name ?? role }; };
const myActor = (): ActorRef => ({ uid: me().uid, role, officeId: meOffice });

let snap: ReturnType<typeof buildSession> | null = null;
function buildSession() {
  return { rootId: 'root', accountType, plan, me: me(), offices: [...offices], ready: true };
}
export function useSession() {
  return useSyncExternalStore(subscribeStore, () => (snap ??= buildSession()));
}

// ---------------- permissions ----------------
const myPropertyIds = () => properties.filter((p) => (meScope === 'assigned' ? p.assignedAgentUids.includes(me().uid) : meScope === 'office' ? p.officeId === meOffice : true)).map((p) => p.id);
function can(capability: Capability, ctx?: Ctx): boolean {
  // The REAL matrix (src/services/multiuser/permissions.ts), so screens are exercised against the contract, not a copy.
  return realCan({ role, officeId: meOffice, scope: meScope, assignedPropertyIds: myPropertyIds() }, capability, ctx);
}
const planCan = (feature: PlanFeature): boolean => realPlanCan(plan, feature);
const permsObj = { can, planCan };
export function usePermissions() { useSyncExternalStore(subscribeStore, () => version); return permsObj; }

// ---------------- helpers ----------------
class MockError extends Error {
  code: string; details?: unknown;
  constructor(message: string, code = 'functions/failed-precondition', details?: unknown) { super(message); this.code = code; this.details = details; }
}
const delay = <T,>(v: T): Promise<T> => new Promise((r) => setTimeout(() => r(structuredClone(v)), 120));
const visProps = () => new Set(myPropertyIds());
const log = (action: string, kind: string, id: string, summary: string, officeId = meOffice) => { audit = [{ id: `a-${Date.now()}-${audit.length}`, at: iso(), actor: myActor(), officeId, action, entity: { kind, id }, summary }, ...audit]; };
const recompute = (tenantId: number) => {
  const t = tenants.find((x) => x.id === tenantId); if (!t) return;
  for (const inv of invoices.filter((i) => i.tenantId === tenantId)) inv.amountPaid = payments.filter((p) => p.invoiceId === inv.id && p.status === 'applied').reduce((s, p) => s + p.amount, 0);
  t.balance = invoices.filter((i) => i.tenantId === tenantId).reduce((s, i) => s + Math.max(0, i.total - i.amountPaid), 0);
  if (t.status !== 'notice' && t.status !== 'moved_out') t.status = t.balance > 0 ? 'arrears' : 'active';
};

// ---------------- section 14 ports ----------------
export const scoped = {
  properties: (f?: { officeId?: string }) => delay(properties.filter((p) => visProps().has(p.id) && (!f?.officeId || p.officeId === f.officeId))),
  tenants: (f?: { propertyId?: number; officeId?: string; status?: string; q?: string }) => {
    const v = visProps(); const q = f?.q?.trim().toLowerCase();
    const rows = tenants.filter((t) => v.has(t.propertyId) && (!f?.propertyId || t.propertyId === f.propertyId) && (!f?.officeId || t.officeId === f.officeId) && (!f?.status || t.status === f.status)
      && (!q || `${t.name} ${t.unit} ${t.phone} ${t.propertyName}`.toLowerCase().includes(q)))
      .map((t) => (can('tenant.viewSensitive') ? t : { ...t, nationalId: undefined, screening: undefined }));
    return delay(rows);
  },
  invoices: (f?: { tenantId?: number; propertyId?: number; officeId?: string; month?: string }) => { const v = visProps(); return delay(invoices.filter((i) => v.has(i.propertyId) && (!f?.tenantId || i.tenantId === f.tenantId) && (!f?.propertyId || i.propertyId === f.propertyId) && (!f?.officeId || i.officeId === f.officeId) && (!f?.month || i.billingMonth === f.month))); },
  payments: (f?: { tenantId?: number; propertyId?: number; officeId?: string; status?: string; q?: string }) => {
    const v = visProps(); const q = f?.q?.trim().toLowerCase(); const open = new Set(conflicts.filter((c) => c.status === 'open').map((c) => c.invoiceKey));
    return delay(payments.filter((p) => v.has(p.propertyId) && (!f?.tenantId || p.tenantId === f.tenantId) && (!f?.propertyId || p.propertyId === f.propertyId) && (!f?.officeId || p.officeId === f.officeId) && (!f?.status || p.status === f.status)
      && (!q || `${p.tenantName} ${p.unit} ${p.reference ?? ''}`.toLowerCase().includes(q))).map((p) => ({ ...p, hasOpenConflict: open.has(p.invoiceKey) })).sort((a, b) => b.paymentDate.localeCompare(a.paymentDate)));
  },
  rollups: (period: string, kind: 'office' | 'agent'): Promise<Rollup[]> => {
    const subjects = kind === 'office' ? OFFICE_IDS : members.filter((m) => m.role === 'agent').map((m) => m.uid);
    const rows = subjects.map((id) => {
      const ps = properties.filter((p) => (kind === 'office' ? p.officeId === id : p.assignedAgentUids.includes(id)));
      const pid = new Set(ps.map((p) => p.id));
      const inv = invoices.filter((i) => pid.has(i.propertyId) && i.billingMonth <= period);
      const cur = inv.filter((i) => i.billingMonth === period);
      const invoiced = cur.reduce((s, i) => s + i.total, 0), collected = cur.reduce((s, i) => s + i.amountPaid, 0);
      const open = inv.filter((i) => i.total > i.amountPaid);
      const ag = { d0_30: 0, d31_60: 0, d61_90: 0, d90p: 0 };
      for (const i of open) { const age = (Date.now() - Date.parse(i.dueDate)) / 86_400_000; ag[age <= 30 ? 'd0_30' : age <= 60 ? 'd31_60' : age <= 90 ? 'd61_90' : 'd90p'] += i.total - i.amountPaid; }
      const units = ps.reduce((s, p) => s + p.units.length, 0);
      const commissionNet = Math.round(collected * 0.085);
      return { period, subjectKind: kind, subjectId: id, properties: ps.length, units, occupiedUnits: ps.reduce((s, p) => s + p.units.filter((u) => u.occupied).length, 0), tenants: tenants.filter((t) => pid.has(t.propertyId)).length,
        invoiced, collected, arrears: open.reduce((s, i) => s + i.total - i.amountPaid, 0), arrearsAgeing: ag, collectionRate: invoiced ? Math.min(1, collected / invoiced) : 0, commissionNet, collectionCost: Math.round(collected * 0.012),
        salaryCost: kind === 'agent' ? 45000 : 0, expenses: Math.round(collected * 0.03), profit: commissionNet - Math.round(collected * 0.03), openConflicts: conflicts.filter((c) => c.status === 'open' && pid.has(c.propertyId)).length, generatedAt: iso() } as Rollup;
    });
    return delay(kind === 'office' && !can('office.manage') ? rows.filter((r) => r.subjectId === meOffice) : rows);
  },
  audit: (f?: { actor?: string; officeId?: string; entityKind?: string; from?: string; to?: string }) => {
    const rows = audit.filter((a) => (!f?.actor || a.actor.uid === f.actor) && (!f?.officeId || a.officeId === f.officeId) && (!f?.entityKind || a.entity.kind === f.entityKind) && (!f?.from || a.at >= f.from) && (!f?.to || a.at <= f.to + 'T23:59:59Z') && (meScope === 'account' || a.officeId === meOffice));
    return delay(rows);
  },
  notifications: (): Promise<NotificationDoc[]> => delay([]),
};

export const conflictService = {
  listOpen: () => delay(conflicts.filter((c) => c.status === 'open' && (meScope === 'account' || c.officeId === meOffice))),
  listAll: () => delay(conflicts.filter((c) => meScope === 'account' || c.officeId === meOffice)),
  get: async (id: string) => { const c = conflicts.find((x) => x.id === id); if (!c) throw new MockError('not-found'); return structuredClone(c); },
  resolve: async (id: string, kind: 'keep_first' | 'accept_second' | 'modify' | 'keep_both', note: string, amount?: number) => {
    if (!can('conflict.resolve')) throw new MockError('forbidden-role');
    if ((note ?? '').trim().length < 5) throw new MockError('note-required');
    if (kind === 'modify' && !(amount && amount > 0)) throw new MockError('amount-required');
    const c = conflicts.find((x) => x.id === id); if (!c) throw new MockError('not-found');
    c.status = 'resolved'; c.resolution = { kind, amount, note: note.trim(), by: myActor(), at: iso() };
    log('conflict.resolve', 'conflict', id, `Resolved conflict (${kind})`, c.officeId); emit(); await delay(0);
  },
  subscribe: (cb: () => void) => { conflictListeners.add(cb); return () => { conflictListeners.delete(cb); }; },
};

const mask = (s: string, keep = 2) => (s.length <= keep ? '*'.repeat(s.length) : s.slice(0, keep) + '*'.repeat(Math.max(2, s.length - keep - 1)) + s.slice(-1));
export const memberService = {
  list: () => delay(members.filter((m) => m.status !== 'removed' && (can('office.manage') || can('staff.add', { targetRole: 'caretaker' }) || m.officeId === meOffice))),
  findExisting: async (q: { email?: string; nationalId?: string; phone?: string }) => {
    const hit = (q.email?.toLowerCase() === 'existing@samuhia.com' || q.nationalId === '12345678' || q.phone === '0700123456');
    const owns = q.nationalId === '22222222', elsewhere = q.nationalId === '33333333';
    const matches = hit || owns || elsewhere ? [{ uid: owns ? '22222222' : elsewhere ? '33333333' : '12345678', nameMasked: mask('Jane Wambui', 2), phoneMasked: mask('0700123456', 4), emailMasked: 'ex****@samuhia.com', kinds: ['tenant' as const], ownsPmsAccount: owns, memberOfRootId: elsewhere ? 'other-root' : null }] : [];
    return delay({ matches });
  },
  create: async (req: { role: Exclude<PmsRole, 'owner'>; officeId: string; person: { name: string; phone: string; email: string; nationalId: string }; scope?: ScopeMode; assignedPropertyIds?: number[]; pay?: Omit<StaffPay, 'memberUid' | 'updatedAt' | 'officeId'>; existingUid?: string; confirmLinkExisting?: boolean; invite: 'sms' | 'none' }) => {
    if (!can(`member.add.${req.role}`)) throw new MockError('forbidden-role', 'functions/permission-denied');
    const f = await memberService.findExisting(req.person);
    if (f.matches.length && !req.existingUid) throw new MockError('already-registered', 'functions/already-exists', { matches: f.matches });
    if (req.existingUid && !req.confirmLinkExisting) throw new MockError('already-registered', 'functions/already-exists', { matches: f.matches });
    const m = f.matches[0];
    if (m?.ownsPmsAccount) throw new MockError('owns-pms-account'); if (m?.memberOfRootId) throw new MockError('already-member-elsewhere');
    const lim = PLAN_MATRIX[plan]; const count = (r: PmsRole) => members.filter((x) => x.role === r && x.status !== 'removed').length;
    const have = req.role === 'agent' ? count('agent') : req.role === 'accountant' ? count('accountant') : count('manager') + count('caretaker');
    const max = req.role === 'agent' ? lim.agents : req.role === 'accountant' ? lim.accountants : lim.landlordStaff;
    if (have >= max) throw new MockError('plan-limit', 'functions/resource-exhausted', { limit: max, have });
    const uid = req.existingUid ?? req.person.nationalId;
    members.push({ uid, rootId: 'root', role: req.role, officeId: req.officeId, scope: req.scope ?? 'assigned', status: 'active', ...req.person, linkedExistingUser: !!req.existingUid, invitedBy: myActor(), permVer: 1, createdAt: iso(), updatedAt: iso() });
    if (req.pay) staffPay.push({ ...req.pay, memberUid: uid, officeId: req.officeId, updatedAt: iso() });
    if (req.assignedPropertyIds?.length) await memberService.assignProperties(uid, req.assignedPropertyIds, 'set');
    log('member.add', 'member', uid, `Added ${req.person.name} as ${req.role}`, req.officeId); emit();
    const collection: MemberCollection = req.role === 'agent' ? 'pms_agents' : req.role === 'office_admin' ? 'pms_officers' : 'pms_staff';
    return delay({ uid, linked: !!req.existingUid, collection });
  },
  update: async (req: { uid: string; patch: Partial<Pick<PmsMember, 'name' | 'phone' | 'email' | 'scope' | 'officeId'>>; pay?: Partial<StaffPay> }) => { const m = members.find((x) => x.uid === req.uid); if (m) Object.assign(m, req.patch); const p = staffPay.find((x) => x.memberUid === req.uid); if (p && req.pay) Object.assign(p, req.pay); log('member.update', 'member', req.uid, `Updated ${m?.name}`); emit(); },
  setStatus: async (uid: string, status: 'active' | 'suspended' | 'removed') => { const m = members.find((x) => x.uid === uid); if (m) { m.status = status; if (status === 'removed') properties.forEach((p) => { p.assignedAgentUids = p.assignedAgentUids.filter((u) => u !== uid); }); } log(`member.${status}`, 'member', uid, `${m?.name} ${status}`); emit(); },
  assignProperties: async (uid: string, ids: number[], mode: 'set' | 'add' | 'remove') => {
    for (const p of properties) {
      const has = p.assignedAgentUids.includes(uid), inIds = ids.includes(p.id);
      if (mode === 'set') p.assignedAgentUids = inIds ? (has ? p.assignedAgentUids : [...p.assignedAgentUids, uid]) : p.assignedAgentUids.filter((u) => u !== uid);
      else if (mode === 'add' && inIds && !has) p.assignedAgentUids = [...p.assignedAgentUids, uid];
      else if (mode === 'remove' && inIds) p.assignedAgentUids = p.assignedAgentUids.filter((u) => u !== uid);
    }
    tenants.forEach((t) => { t.assignedAgentUids = properties.find((p) => p.id === t.propertyId)?.assignedAgentUids ?? []; });
    log('property.assignAgents', 'member', uid, `Assigned properties (${mode})`); emit();
  },
  staffPay: (uid?: string) => delay(can('staffPay.view') ? staffPay.filter((p) => (!uid || p.memberUid === uid) && (meScope === 'account' || p.officeId === meOffice)) : []),
};

export const officeService = {
  list: () => delay([...offices]),
  create: async (req: { name: string; code: string; admin: { person: { name: string; phone: string; email: string; nationalId: string }; existingUid?: string; confirmLinkExisting?: boolean; pay: Omit<StaffPay, 'memberUid' | 'updatedAt' | 'officeId'> } }) => {
    if (!can('office.manage')) throw new MockError('forbidden-role');
    if (offices.length >= PLAN_MATRIX[plan].offices) throw new MockError('plan-limit', 'functions/resource-exhausted', { limit: PLAN_MATRIX[plan].offices, have: offices.length });
    if (!req.admin?.person?.nationalId) throw new MockError('admin-required');
    const f = await memberService.findExisting(req.admin.person);
    if (f.matches.length && !req.admin.existingUid) throw new MockError('already-registered', 'functions/already-exists', { matches: f.matches });
    const id = req.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'office';
    const adminUid = req.admin.existingUid ?? req.admin.person.nationalId;
    offices.push({ id, name: req.name, code: req.code.toUpperCase(), adminUid, status: 'active', paystackMode: 'ho', smsTokenPolicy: 'shared', createdAt: iso(), createdBy: myActor() });
    members.push({ uid: adminUid, rootId: 'root', role: 'office_admin', officeId: id, scope: 'office', status: 'active', ...req.admin.person, linkedExistingUser: !!req.admin.existingUid, invitedBy: myActor(), permVer: 1, createdAt: iso(), updatedAt: iso() });
    staffPay.push({ ...req.admin.pay, memberUid: adminUid, officeId: id, updatedAt: iso() });
    log('office.create', 'office', id, `Created office ${req.name}`, id); emit(); return delay({ officeId: id, adminUid });
  },
  setPaystack: async (officeId: string, mode: 'ho' | 'own') => { const o = offices.find((x) => x.id === officeId); if (o) o.paystackMode = mode; log('office.paystack', 'office', officeId, `Paystack ${mode}`, officeId); emit(); },
};

export const money = {
  recordPayment: async (input: RecordPaymentInput): Promise<{ result: 'applied' | 'pending' | 'duplicate' | 'conflict'; conflictId?: string }> => {
    const inv = invoices.find((i) => i.id === input.invoiceId); if (!inv) throw new MockError('not-found');
    const key = `${inv.propertyId}:${inv.tenantId}:${inv.billingMonth}`;
    const same = payments.find((p) => p.invoiceKey === key && p.paymentDate === input.paymentDate && p.status !== 'reversed');
    if (same && same.amount === input.amount && same.method === input.method && (same.reference ?? '') === (input.reference ?? '')) { log('payment.dedupe', 'payment', same.uid, 'Duplicate dropped'); emit(); return delay({ result: 'duplicate' as const }); }
    if (same) {
      const id = `c-${Date.now()}`;
      conflicts = [{ id, kind: 'payment_amount', invoiceKey: key, propertyId: inv.propertyId, officeId: inv.officeId, first: { actor: sys('owner', 'u-owner'), at: same.paymentDate, source: 'manual', amount: same.amount, paymentDate: same.paymentDate, method: same.method, reference: same.reference, payload: {} }, second: { actor: myActor(), at: iso(), source: 'manual', amount: input.amount, paymentDate: input.paymentDate, method: input.method, reference: input.reference, payload: {} }, status: 'open', createdAt: iso(), nag: { count: 0, lastAt: null, level: 0, escalatedAt: null } }, ...conflicts];
      log('payment.conflict', 'conflict', id, 'Conflicting payment held', inv.officeId); emit(); return delay({ result: 'conflict' as const, conflictId: id });
    }
    const pending = !can('payment.approve');
    const t = tenants.find((x) => x.id === inv.tenantId);
    payments.push({ uid: `p-${Date.now()}`, invoiceId: inv.id, invoiceKey: key, tenantId: inv.tenantId, tenantName: inv.tenantName, unit: inv.unit, propertyId: inv.propertyId, propertyName: t?.propertyName ?? '', officeId: inv.officeId, amount: input.amount, paymentDate: input.paymentDate, method: input.method, reference: input.reference, source: 'manual', status: pending ? 'pending_approval' : 'applied', recordedBy: me().name, notes: input.notes });
    recompute(inv.tenantId); log('payment.record', 'payment', String(inv.id), `Recorded KES ${input.amount}${pending ? ' (pending)' : ''}`, inv.officeId); emit();
    return delay({ result: pending ? ('pending' as const) : ('applied' as const) });
  },
  approvePending: async (uid: string) => { const p = payments.find((x) => x.uid === uid); if (p) { p.status = 'applied'; recompute(p.tenantId); } log('payment.approve', 'payment', uid, 'Approved pending payment'); emit(); },
  reversePayment: async (uid: string, note: string) => { if ((note ?? '').trim().length < 5) throw new MockError('note-required'); const p = payments.find((x) => x.uid === uid); if (p) { p.status = 'reversed'; recompute(p.tenantId); } log('invoice.reverse', 'payment', uid, `Reversed: ${note}`); emit(); },
};

/** Same API as today's accounting service. Optional { officeId } is accepted on getPortfolioMonth. */
export const accountingScoped = {
  getPropertyMonth: accountingService.getPropertyMonth.bind(accountingService),
  getPortfolioMonth: (userId: number, month: string, propertyId?: number, opts?: { officeId?: string }) => accountingService.getPortfolioMonth(userId, month, propertyId, opts),
};

// ---- extra ports (NOT in contract section 14) ----
export const officeAdmin = {
  convertToAgency: async (_req: { confirmHeadOfficeAdmin: true; companyName: string }) => { accountType = 'agency'; emit(); },
  moveProperty: async (propertyId: number, toOfficeId: string) => {
    const p = properties.find((x) => x.id === propertyId); if (!p) throw new MockError('not-found');
    p.officeId = toOfficeId; p.assignedAgentUids = [];
    tenants.filter((t) => t.propertyId === propertyId).forEach((t) => { t.officeId = toOfficeId; t.assignedAgentUids = []; });
    invoices.filter((i) => i.propertyId === propertyId).forEach((i) => { i.officeId = toOfficeId; });
    payments.filter((x) => x.propertyId === propertyId).forEach((x) => { x.officeId = toOfficeId; });
    log('property.move', 'property', String(propertyId), `Moved ${p.name} to ${toOfficeId}`, toOfficeId); emit();
  },
};
export const tenantService = {
  setScreening: async (tenantId: number, s: Screening) => { const t = tenants.find((x) => x.id === tenantId); if (t) t.screening = s; log('tenant.screening', 'tenant', String(tenantId), `Updated screening for ${t?.name}`); emit(); },
};
export const moveOutService = {
  list: (status?: 'pending' | 'confirmed' | 'rejected') => { const v = visProps(); return delay(moveOuts.filter((m) => v.has(m.propertyId) && (!status || m.status === status))); },
  request: async (r: { tenantId: number; moveOutDate: string; reason?: string }) => {
    const t = tenants.find((x) => x.id === r.tenantId); if (!t) throw new MockError('not-found');
    moveOuts = [{ id: `m-${Date.now()}`, tenantId: t.id, propertyId: t.propertyId, officeId: t.officeId, requestedBy: myActor(), requestedAt: iso(), moveOutDate: r.moveOutDate, reason: r.reason, status: 'pending', tenantName: t.name, unit: t.unit, propertyName: t.propertyName }, ...moveOuts];
    log('moveout.request', 'tenant', String(t.id), `Move-out requested for ${t.name}`, t.officeId); emit();
  },
  decide: async (id: string, decision: 'confirmed' | 'rejected') => {
    const m = moveOuts.find((x) => x.id === id); if (!m) return; m.status = decision; m.decidedBy = myActor(); m.decidedAt = iso();
    if (decision === 'confirmed') { const t = tenants.find((x) => x.id === m.tenantId); if (t) t.status = 'moved_out'; }
    log(`moveout.${decision}`, 'tenant', String(m.tenantId), `Move-out ${decision}`, m.officeId); emit();
  },
};
export const journalService = {
  list: (period: string) => delay(journal.filter((j) => j.period === period)),
  add: async (e: Omit<JournalEntry, 'id' | 'by' | 'at'>) => { journal = [{ ...e, id: `j-${Date.now()}`, by: me().name, at: iso() }, ...journal]; log('accounting.adjust', 'journal', e.account, `Adjustment ${e.account}: ${e.amount}`, e.officeId); emit(); },
};
