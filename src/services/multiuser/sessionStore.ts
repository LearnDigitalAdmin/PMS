/* eslint-disable @typescript-eslint/no-explicit-any -- SQLite rows and Firestore documents are untyped at this boundary */
// The signed-in person's multi-user context (who, which root, role, office, scope, plan, offices). An external store so any
// component re-renders when it changes, plus bootstrap/teardown called by the auth layer. Owners of single-user accounts get
// role 'owner', accountType 'landlord', multiUser false: exactly today's behaviour.
import { idHighWater } from '../database/idHighWater';
import { collection, doc, getDoc, getDocs } from 'firebase/firestore';
import type { User } from 'firebase/auth';
import type { AccountType, Office, PlanId, PmsRole, ScopeMode } from '../../types/multiuser';
import { HO_OFFICE_ID } from '../../types/multiuser';
import { callable, fdb, isOnline } from './firebase';
import { configureRuntime, clearRuntime } from './runtime';
import type { SessionLite } from './stamp';
import { IdLeaser } from './idLease';
import type { SqlDb } from './schema';
import { database } from '../database/Database';

export interface SessionSnapshot {
  rootId: string;
  accountType: AccountType;
  plan: PlanId;
  me: { uid: string; role: PmsRole; officeId: string; scope: ScopeMode; name: string };
  offices: Office[];
  ready: boolean;
  multiUser: boolean;
  assignedPropertyIds: number[];
}

const EMPTY: SessionSnapshot = {
  rootId: '', accountType: 'landlord', plan: 'free', me: { uid: '', role: 'owner', officeId: HO_OFFICE_ID, scope: 'account', name: '' },
  offices: [], ready: false, multiUser: false, assignedPropertyIds: [],
};

let snap: SessionSnapshot = EMPTY;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
export const subscribeSession = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };
export const getSession = () => snap;
function set(next: SessionSnapshot) { snap = next; emit(); }

const sqlDb = (): SqlDb => ({
  run: (sql, params) => database.db!.run(sql, params as any[]),
  query: (sql, params) => database.db!.query(sql, params as any[]) as Promise<{ values?: any[] }>,
});

const PLAN_IDS: PlanId[] = ['free', 'low', 'business', 'solo', 'pro', 'enterprise', 'custom'];
const asPlan = (t: unknown): PlanId => (PLAN_IDS.includes(t as PlanId) ? (t as PlanId) : 'free');

async function loadAssigned(uid: string): Promise<number[]> {
  try {
    const r = await database.db!.query(`SELECT id FROM properties WHERE assigned_agent_uids LIKE ?`, [`%"${uid}"%`]);
    return (r.values || []).map((x: any) => Number(x.id));
  } catch { return []; }
}

function applyRuntime(s: SessionSnapshot, uid: string, offices: Office[]) {
  const lite: SessionLite = { rootId: s.rootId, uid, role: s.me.role, officeId: s.me.officeId, scope: s.me.scope, multiUser: s.multiUser };
  const leaser = new IdLeaser({
    db: sqlDb(),
    call: async (kind, count) => {
      // Tell the server the highest id this device already holds (offline-created, maybe not synced yet) so the block starts above it.
      let floor = 0;
      try {
        const q = kind === 'property' ? `SELECT MAX(id) AS m FROM properties WHERE id >= 111 AND id <= 11109`
          : kind === 'invoice' ? `SELECT MAX(id) AS m FROM invoices WHERE id >= 1111111 AND id < 1000000000` : '';
        if (q) floor = Number((await database.db!.query(q)).values?.[0]?.m) || 0;
        if (kind === 'property' || kind === 'invoice') floor = Math.max(floor, idHighWater.get(kind === 'property' ? 'properties' : 'invoices'));
      } catch { /* no floor: the server still seeds from the cloud maximum */ }
      return (await callable<{ kind: string; count: number; floor?: number }, { from: number; to: number }>('pmsLeaseIds')({ kind, count, floor: floor || undefined })).data;
    },
    isOnline,
    // Every account leases ids now (single-user too): blocks are server-issued, so offline devices can never collide.
    isMultiUser: async () => true,
    allowLegacyFallback: async () => !getSession().multiUser,
  });
  void leaser.prefetch();
  if (typeof window !== 'undefined') window.addEventListener('online', () => { void leaser.prefetch(); });
  configureRuntime({ session: lite, leaser, officeCodes: Object.fromEntries(offices.map((o) => [o.id, o.code])) });
}

async function persist(s: SessionSnapshot, uid: string) {
  try {
    await database.db!.run(
      `INSERT INTO session_member (id, root_id, uid, role, office_id, scope, perm_ver, account_type, multi_user, plan, status, assigned_property_ids, updated_at)
       VALUES (1, ?, ?, ?, ?, ?, 0, ?, ?, ?, 'active', ?, ?)
       ON CONFLICT(id) DO UPDATE SET root_id = excluded.root_id, uid = excluded.uid, role = excluded.role, office_id = excluded.office_id, scope = excluded.scope,
         account_type = excluded.account_type, multi_user = excluded.multi_user, plan = excluded.plan, assigned_property_ids = excluded.assigned_property_ids, updated_at = excluded.updated_at`,
      [s.rootId, uid, s.me.role, s.me.officeId, s.me.scope, s.accountType, s.multiUser ? 1 : 0, s.plan, JSON.stringify(s.assignedPropertyIds), new Date().toISOString()],
    );
    await database.db!.run('DELETE FROM offices_cache');
    for (const o of s.offices) await database.db!.run('INSERT OR REPLACE INTO offices_cache (id, json, updated_at) VALUES (?, ?, ?)', [o.id, JSON.stringify(o), new Date().toISOString()]);
  } catch (e) { console.warn('session cache skipped:', e); }
}

/** Offline start: rebuild the session from the last stored one. */
export async function loadCachedSession(uid: string): Promise<boolean> {
  try {
    const r = await database.db!.query('SELECT * FROM session_member WHERE id = 1 AND uid = ?', [uid]);
    const row = r.values?.[0];
    if (!row) return false;
    const offices = ((await database.db!.query('SELECT json FROM offices_cache')).values || []).map((x: any) => JSON.parse(x.json) as Office);
    const next: SessionSnapshot = {
      rootId: String(row.root_id), accountType: row.account_type as AccountType, plan: asPlan(row.plan), multiUser: !!row.multi_user,
      me: { uid, role: row.role as PmsRole, officeId: String(row.office_id), scope: row.scope as ScopeMode, name: '' },
      offices, ready: true, assignedPropertyIds: JSON.parse(String(row.assigned_property_ids || '[]')),
    };
    applyRuntime(next, uid, offices);
    set(next);
    return true;
  } catch { return false; }
}

/**
 * Build the session after sign-in. Members first call pmsRefreshClaims (invited -> active, fresh claims) so the Firestore rules
 * accept them; then the root account doc, the offices and the member's own name are read.
 */
export async function bootstrapSession(user: User): Promise<Record<string, unknown> | null> {
  try {
    let token = await user.getIdTokenResult();
    if (token.claims.role === 'member') {
      if (isOnline()) {
        await callable<Record<string, never>, { permVer: number }>('pmsRefreshClaims')({});
        token = await user.getIdTokenResult(true);
      }
    }
    const claims = token.claims as Record<string, unknown>;
    const isMember = claims.role === 'member';
    const rootId = String(claims.agentId ?? user.uid);
    const role: PmsRole = isMember ? (claims.pmsRole as PmsRole) : 'owner';
    const officeId = isMember ? String(claims.officeId ?? HO_OFFICE_ID) : HO_OFFICE_ID;
    const scope: ScopeMode = isMember ? (claims.scope as ScopeMode) : 'account';

    if (!isOnline()) { await loadCachedSession(user.uid); return null; }

    const rootSnap = await getDoc(doc(fdb(), 'users', rootId));
    const root = (rootSnap.data() ?? {}) as Record<string, unknown>;
    if (!isMember && root.signupAccountType === 'agency' && root.accountType !== 'agency' && asPlan(root.tier) !== 'free') {
      const nm = String((root.companyProfile as { name?: string } | undefined)?.name ?? '').trim();
      if (nm) {
        try { await callable('pmsConvertToAgency')({ confirmHeadOfficeAdmin: true, companyName: nm }); root.accountType = 'agency'; root.multiUser = true; }
        catch { /* plan does not include agency yet, or landlord staff must be removed first: stays a landlord account, retried next session */ }
      }
    }
    let offices: Office[] = [];
    try {
      offices = (await getDocs(collection(fdb(), 'users', rootId, 'offices'))).docs.map((d) => ({ id: d.id, ...(d.data() as object) }) as Office);
    } catch { /* an agent in a root without offices (or outside their office) simply has none */ }

    const next: SessionSnapshot = {
      rootId,
      accountType: (root.accountType as AccountType) === 'agency' ? 'agency' : 'landlord',
      plan: asPlan(root.tier),
      multiUser: root.multiUser === true,
      me: { uid: user.uid, role, officeId, scope, name: user.displayName || String(root.name ?? '') },
      offices, ready: true, assignedPropertyIds: await loadAssigned(user.uid),
    };
    applyRuntime(next, user.uid, offices);
    set(next);
    await persist(next, user.uid);
    // Owners of a multi-user root: make sure the id counters exist (idempotent, safe to repeat).
    if (!isMember && next.multiUser) void callable<Record<string, never>, unknown>('pmsInitCounters')({}).catch(() => undefined);
    return root;
  } catch (e) {
    console.warn('multi-user session bootstrap failed:', e);
    await loadCachedSession(user.uid);
    return null;
  }
}

export function refreshAssigned(): void {
  void loadAssigned(snap.me.uid).then((ids) => set({ ...snap, assignedPropertyIds: ids }));
}

export function clearSession(): void {
  clearRuntime();
  set(EMPTY);
}
