/* eslint-disable @typescript-eslint/no-explicit-any -- SQLite rows and Firestore documents are untyped at this boundary */
// The scoped reads run against a REAL SQLite built from the app's own DDL + the multi-user migration: the contract's scope
// rules must hold for every list the screens use (agent assigned-only, office admin own office, owner everything).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyMultiUserSchema } from './schema.ts';
import type { SqlDb } from './schema.ts';
import { configureRepo, listProperties, listTenants, listInvoices, listPayments, setScreening, scopeSql } from './repo.ts';
import { scopePlan } from './scope.ts';
import type { PmsRole, ScopeMode } from '../../types/multiuser.ts';

const { DatabaseSync } = (await import('node:sqlite' as string)) as { DatabaseSync: new (p: string) => any };
const TABLES = readFileSync(new URL('../database/Tables.tsx', import.meta.url), 'utf8');
const ddl = (n: string) => { const m = new RegExp('`(CREATE TABLE IF NOT EXISTS ' + n + ' \\([\\s\\S]*?\\n      \\))`').exec(TABLES); assert.ok(m, n); return m![1]; };

async function world() {
  const raw = new DatabaseSync(':memory:');
  const db: SqlDb = { async run(s, p = []) { return raw.prepare(s).run(...(p as any[])); }, async query(s, p = []) { return { values: raw.prepare(s).all(...(p as any[])) as any[] }; } };
  for (const t of ['companies', 'users', 'properties', 'units', 'tenants', 'invoices', 'payments', 'business_expenses', 'external_incomes', 'monthly_transcripts']) raw.exec(ddl(t));
  for (const c of ['uid TEXT', 'deleted INTEGER DEFAULT 0', 'ends_month TEXT']) raw.exec(`ALTER TABLE business_expenses ADD COLUMN ${c}`);
  await applyMultiUserSchema(db);
  raw.exec(`INSERT INTO users (id, email, name, password_hash) VALUES (900, 'a@b.c', 'HO', 'x')`);
  // P10 nbi assigned AG1; P11 nbi unassigned; P20 mbs
  const prop = (id: number, name: string, office: string, assigned: string[]) => raw.prepare(`INSERT INTO properties (id, user_id, name, office_id, assigned_agent_uids) VALUES (?, 900, ?, ?, ?)`).run(id, name, office, JSON.stringify(assigned));
  prop(10, 'Alpha', 'nbi', ['AG1']); prop(11, 'Beta', 'nbi', []); prop(20, 'Gamma', 'mbs', []);
  for (const [id, pid, unit] of [[10001, 10, 'A1'], [10002, 10, 'A2'], [11001, 11, 'B1'], [20001, 20, 'C1']] as const) raw.prepare(`INSERT INTO units (id, property_id, unit_number, rent_amount, status) VALUES (?, ?, ?, 5000, 'occupied')`).run(id, pid, unit);
  const ten = (id: number, pid: number, name: string, unit: string, office: string, assigned: string[], active = 1) => raw.prepare(`INSERT INTO tenants (id, property_id, name, phone, unit_number, rent_amount, lease_start, is_active, office_id, assigned_agent_uids) VALUES (?, ?, ?, '0700', ?, 5000, '2026-01-01', ?, ?, ?)`).run(id, pid, name, unit, active, office, JSON.stringify(assigned));
  ten(100, 10, 'Tom', 'A1', 'nbi', ['AG1']); ten(101, 10, 'Tina', 'A2', 'nbi', ['AG1'], 0); ten(110, 11, 'Bob', 'B1', 'nbi', []); ten(200, 20, 'Cleo', 'C1', 'mbs', []);
  const inv = (id: number, t: number, pid: number, month: number | string, total: number, paid: number, office: string, assigned: string[]) => raw.prepare(`INSERT INTO invoices (id, tenant_id, property_id, invoice_number, billing_month, rent_amount, total_amount, amount_paid, due_date, office_id, assigned_agent_uids) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '2026-11-05', ?, ?)`).run(id, t, pid, `INV-${id}`, month, total, total, paid, office, JSON.stringify(assigned));
  inv(1000, 100, 10, '2026-11', 5000, 2000, 'nbi', ['AG1']); inv(1100, 110, 11, '2026-11', 5000, 5000, 'nbi', []); inv(2000, 200, 20, '2026-11', 5000, 0, 'mbs', []);
  raw.prepare(`INSERT INTO payments (invoice_id, amount, payment_date, payment_method, uid, status, office_id, assigned_agent_uids, invoice_key, created_by) VALUES (1000, 2000, '2026-11-02', 'cash', 'pu1', 'applied', 'nbi', '["AG1"]', '10:100:2026-11', '{"uid":"AG1"}')`).run();
  raw.prepare(`INSERT INTO payments (invoice_id, amount, payment_date, payment_method, uid, status, office_id, assigned_agent_uids, invoice_key) VALUES (1100, 5000, '2026-11-03', 'mpesa', 'pu2', 'applied', 'nbi', '[]', '11:110:2026-11')`).run();
  raw.prepare(`INSERT INTO payments (invoice_id, amount, payment_date, payment_method, uid, status, office_id, assigned_agent_uids, invoice_key) VALUES (2000, 900, '2026-11-04', 'cash', 'pu3', 'pending_approval', 'mbs', '[]', '20:200:2026-11')`).run();
  raw.prepare(`INSERT INTO conflicts_cache (id, status, office_id, invoice_key, json) VALUES ('c1', 'open', 'nbi', '10:100:2026-11', '{}')`).run();
  return { raw, db };
}
const as = (db: SqlDb, uid: string, role: PmsRole, officeId: string, scope: ScopeMode) => configureRepo(db, () => scopePlan({ uid, role, officeId, scope }));

test('owner sees everything; legacy single-user rows (office HO, no assignees) are visible to the owner', async () => {
  const { db, raw } = await world(); as(db, '900', 'owner', 'HO', 'account');
  assert.deepEqual((await listProperties()).map((p) => p.name), ['Alpha', 'Beta', 'Gamma']);
  assert.equal((await listTenants()).length, 4);
  assert.equal((await listInvoices()).length, 3);
  assert.equal((await listPayments()).length, 3);
  raw.exec(`UPDATE tenants SET office_id = 'HO', assigned_agent_uids = '[]'`);   // exactly what a pre-multi-user install looks like
  assert.equal((await listTenants()).length, 4);
});

test('assigned agent sees only assigned properties, tenants, invoices and payments', async () => {
  const { db } = await world(); as(db, 'AG1', 'agent', 'nbi', 'assigned');
  assert.deepEqual((await listProperties()).map((p) => p.name), ['Alpha']);
  assert.deepEqual((await listTenants()).map((t) => t.name), ['Tina', 'Tom']);
  assert.deepEqual((await listInvoices()).map((i) => i.id), [1000]);
  assert.deepEqual((await listPayments()).map((p) => p.uid), ['pu1']);
});

test('office-scope agent and office admin see their whole office and nothing from another', async () => {
  const { db } = await world();
  for (const [role, scope] of [['agent', 'office'], ['office_admin', 'office']] as const) {
    as(db, 'X', role, 'nbi', scope);
    assert.deepEqual((await listProperties()).map((p) => p.name), ['Alpha', 'Beta']);
    assert.equal((await listTenants()).length, 3);
    assert.deepEqual((await listInvoices()).map((i) => i.id).sort(), [1000, 1100]);
    assert.deepEqual((await listPayments()).map((p) => p.uid).sort(), ['pu1', 'pu2']);
  }
});

test('caretaker is assigned-only like an assigned agent', async () => {
  const { db } = await world(); as(db, 'AG1', 'caretaker', 'HO', 'assigned');
  assert.deepEqual((await listProperties()).map((p) => p.name), ['Alpha']);
});

test('manager and accountant are account-wide', async () => {
  const { db } = await world();
  for (const role of ['manager', 'accountant'] as const) { as(db, 'M', role, 'HO', 'account'); assert.equal((await listTenants()).length, 4); }
});

test('tenant status, balance, unit and notice are derived correctly', async () => {
  const { db, raw } = await world(); as(db, '900', 'owner', 'HO', 'account');
  let t = await listTenants();
  const by = (n: string) => t.find((x) => x.name === n)!;
  assert.equal(by('Tom').status, 'arrears'); assert.equal(by('Tom').balance, 3000); assert.equal(by('Tom').unit, 'A1');
  assert.equal(by('Bob').status, 'active'); assert.equal(by('Bob').balance, 0);
  assert.equal(by('Tina').status, 'moved_out');
  raw.exec(`INSERT INTO move_out_requests (id, tenant_id, property_id, office_id, status, json) VALUES ('m1', 110, 11, 'nbi', 'pending', '{}')`);
  t = await listTenants();
  assert.equal(t.find((x) => x.name === 'Bob')!.status, 'notice');
  assert.deepEqual((await listTenants({ status: 'arrears' })).map((x) => x.name).sort(), ['Cleo', 'Tom']);
  assert.deepEqual((await listTenants({ q: 'tin' })).map((x) => x.name), ['Tina']);
  assert.deepEqual((await listTenants({ propertyId: 11 })).map((x) => x.name), ['Bob']);
});

test('payments: status filter, conflict flag from the cache, pending approvals, recorder', async () => {
  const { db } = await world(); as(db, '900', 'owner', 'HO', 'account');
  const all = await listPayments();
  assert.equal(all.find((p) => p.uid === 'pu1')!.hasOpenConflict, true);
  assert.equal(all.find((p) => p.uid === 'pu2')!.hasOpenConflict, false);
  assert.equal(all.find((p) => p.uid === 'pu1')!.recordedBy, 'AG1');
  assert.deepEqual((await listPayments({ status: 'pending_approval' })).map((p) => p.uid), ['pu3']);
  assert.equal(all[0].paymentDate, '2026-11-04');            // newest first
});

test('invoice filters and sensitive screening only when asked', async () => {
  const { db } = await world(); as(db, '900', 'owner', 'HO', 'account');
  assert.deepEqual((await listInvoices({ tenantId: 100 })).map((i) => i.id), [1000]);
  assert.deepEqual((await listInvoices({ officeId: 'mbs' })).map((i) => i.id), [2000]);
  assert.deepEqual((await listInvoices({ month: '2026-10' })), []);
  const s = { idVerified: true, phoneVerified: false, depositPaid: true, contractSigned: false, referenceChecked: false };
  await setScreening(100, s);
  assert.equal((await listTenants({}, false)).find((t) => t.id === 100)!.screening, undefined);
  assert.deepEqual((await listTenants({}, true)).find((t) => t.id === 100)!.screening, s);
});

test('scopeSql fragments', () => {
  assert.equal(scopeSql('t', { mode: 'account' }).sql, '1 = 1');
  assert.deepEqual(scopeSql('t', { mode: 'office', field: 'officeId', op: '==', value: 'nbi' }).params, ['nbi']);
  assert.deepEqual(scopeSql('t', { mode: 'assigned', field: 'assignedAgentUids', op: 'array-contains', value: 'AG1' }).params, ['%"AG1"%']);
});
