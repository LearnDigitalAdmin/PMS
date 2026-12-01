/* eslint-disable @typescript-eslint/no-explicit-any -- SQLite rows and Firestore documents are untyped at this boundary */
// Runs the migration against a REAL SQLite (node:sqlite) built from the app's own CREATE TABLE statements (read from
// Tables.tsx), seeded like a legacy single-user install. Guards: idempotency, data kept, ids kept, backfills correct.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { applyMultiUserSchema, backfillFingerprints, STAMPED_TABLES } from './schema.ts';
import type { SqlDb } from './schema.ts';
import { payFingerprint, nearFingerprint } from './fingerprint.ts';

const { DatabaseSync } = (await import('node:sqlite' as string)) as { DatabaseSync: new (p: string) => any };

const TABLES_TSX = readFileSync(new URL('../database/Tables.tsx', import.meta.url), 'utf8');
function ddl(name: string): string {
  const m = new RegExp('`(CREATE TABLE IF NOT EXISTS ' + name + ' \\([\\s\\S]*?\\n      \\))`').exec(TABLES_TSX);
  assert.ok(m, `table ${name} not found in Tables.tsx`);
  return m![1];
}

// The business_expenses table exactly as installs created it BEFORE multi-user (CHECK without salary / agent_fee).
const LEGACY_EXPENSES = `CREATE TABLE business_expenses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        company_id INTEGER,
        property_id INTEGER,
        month TEXT NOT NULL,
        description TEXT NOT NULL,
        amount REAL NOT NULL CHECK (amount > 0),
        category TEXT NOT NULL CHECK (category IN (
          'office', 'marketing', 'maintenance', 'utilities', 
          'transport', 'professional', 'insurance', 'software', 
          'legal', 'other'
        )),
        is_recurring INTEGER DEFAULT 0 CHECK (is_recurring IN (0, 1)),
        notes TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE SET NULL,
        FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE
      )`;

function adapt(raw: any): SqlDb {
  return {
    async run(sql, params = []) { return raw.prepare(sql).run(...(params as any[])); },
    async query(sql, params = []) { return { values: raw.prepare(sql).all(...(params as any[])) as any[] }; },
  };
}

async function legacyDb() {
  const raw = new DatabaseSync(':memory:');
  const db = adapt(raw);
  for (const t of ['companies', 'users', 'properties', 'units', 'tenants', 'invoices', 'payments', 'external_incomes', 'monthly_transcripts']) raw.exec(ddl(t));
  raw.exec(LEGACY_EXPENSES);
  // the pre-existing accounting-v2 ALTERs
  raw.exec('ALTER TABLE business_expenses ADD COLUMN uid TEXT');
  raw.exec('ALTER TABLE business_expenses ADD COLUMN deleted INTEGER DEFAULT 0');
  raw.exec('ALTER TABLE business_expenses ADD COLUMN ends_month TEXT');
  raw.exec('CREATE UNIQUE INDEX idx_business_expenses_uid ON business_expenses(uid)');
  raw.exec('CREATE INDEX idx_business_expenses_user_month ON business_expenses(user_id, month)');
  raw.exec(`CREATE TRIGGER trg_be_test AFTER UPDATE ON business_expenses BEGIN SELECT 1; END`);
  // legacy data
  raw.exec(`INSERT INTO users (id, email, name, password_hash) VALUES (1, 'a@b.c', 'Sam', 'x')`);
  raw.exec(`INSERT INTO properties (id, user_id, name) VALUES (10, 1, 'P10')`);
  raw.exec(`INSERT INTO tenants (id, property_id, name, rent_amount) VALUES (100, 10, 'T', 5000)`);
  raw.exec(`INSERT INTO invoices (id, tenant_id, property_id, invoice_number, billing_month, rent_amount, total_amount) VALUES (1000, 100, 10, 'INV-1', '2026-10', 5000, 5000)`);
  raw.exec(`INSERT INTO invoices (id, tenant_id, property_id, invoice_number, billing_month, rent_amount, total_amount) VALUES (1001, 100, 10, 'INV-2', '2026-11', 5000, 5000)`);
  raw.exec(`INSERT INTO payments (invoice_id, amount, payment_date, payment_method) VALUES (1000, 5000, '2026-10-03', 'mpesa')`);
  raw.exec(`INSERT INTO payments (invoice_id, amount, payment_date, payment_method) VALUES (1001, 2500, '2026-11-02', 'cash')`);
  raw.exec(`INSERT INTO business_expenses (id, user_id, month, description, amount, category, uid) VALUES (7, 1, '2026-10', 'Printer', 1200, 'legal', 'uid-legacy-1')`);
  raw.exec(`INSERT INTO business_expenses (id, user_id, month, description, amount, category, uid) VALUES (9, 1, '2026-10', 'Ads', 300, 'marketing', 'uid-legacy-2')`);
  return { raw, db };
}
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

test('legacy install: every stamped table gains office/agents/actor columns with safe defaults', async () => {
  const { raw, db } = await legacyDb();
  const r = await applyMultiUserSchema(db);
  assert.ok(r.columnsAdded > 0);
  for (const t of STAMPED_TABLES) {
    const cols = raw.prepare(`PRAGMA table_info(${t})`).all().map((c: any) => c.name);
    for (const c of ['office_id', 'assigned_agent_uids', 'created_by', 'updated_by']) assert.ok(cols.includes(c), `${t}.${c}`);
  }
  assert.equal(raw.prepare(`SELECT office_id o FROM properties WHERE id = 10`).get().o, 'HO');
  assert.equal(raw.prepare(`SELECT assigned_agent_uids a FROM tenants WHERE id = 100`).get().a, '[]');
  const p = raw.prepare(`SELECT * FROM payments ORDER BY id`).all();
  assert.equal(p.length, 2);
  for (const row of p) { assert.match(row.uid, /^[0-9a-f]{32}$/); assert.equal(row.status, 'applied'); assert.equal(row.source, 'manual'); }
  assert.notEqual(p[0].uid, p[1].uid);
  assert.equal(p[0].invoice_key, '10:100:2026-10');
  assert.equal(p[1].invoice_key, '10:100:2026-11');
  assert.match(raw.prepare(`SELECT uid FROM invoices WHERE id = 1000`).get().uid, /^[0-9a-f]{32}$/);
});

test('business_expenses is rebuilt once: legacy rows and ids kept, salary/agent_fee now allowed, old CHECK values still fine', async () => {
  const { raw, db } = await legacyDb();
  assert.throws(() => raw.exec(`INSERT INTO business_expenses (user_id, month, description, amount, category, uid) VALUES (1, '2026-11', 'x', 1, 'salary', 'u')`), /CHECK/);
  const r = await applyMultiUserSchema(db);
  assert.equal(r.expensesRebuilt, true);
  const rows = raw.prepare(`SELECT id, uid, category, description, amount FROM business_expenses ORDER BY id`).all();
  assert.deepEqual(rows.map((x: any) => [x.id, x.uid, x.category, x.amount]), [[7, 'uid-legacy-1', 'legal', 1200], [9, 'uid-legacy-2', 'marketing', 300]]);
  raw.exec(`INSERT INTO business_expenses (user_id, month, description, amount, category, uid, office_id) VALUES (1, '2026-11', 'Salary AG1', 30000, 'salary', 'sal-1', 'nbi')`);
  raw.exec(`INSERT INTO business_expenses (user_id, month, description, amount, category, uid) VALUES (1, '2026-11', 'Fee', 100, 'agent_fee', 'fee-1')`);
  assert.throws(() => raw.exec(`INSERT INTO business_expenses (user_id, month, description, amount, category, uid) VALUES (1, '2026-11', 'x', 1, 'gambling', 'g')`), /CHECK/);
  assert.equal(raw.prepare(`SELECT office_id o FROM business_expenses WHERE uid = 'sal-1'`).get().o, 'nbi');
  assert.equal(raw.prepare(`SELECT office_id o FROM business_expenses WHERE uid = 'uid-legacy-1'`).get().o, 'HO');
  // AUTOINCREMENT continues after the highest id, never reusing 7 / 9
  assert.ok(raw.prepare(`SELECT id FROM business_expenses WHERE uid = 'sal-1'`).get().id > 9);
  // the table drop removed its trigger and indexes: the caller is told so it can recreate them
  assert.equal(raw.prepare(`SELECT COUNT(*) n FROM sqlite_master WHERE type = 'trigger' AND name = 'trg_be_test'`).get().n, 0);
  assert.equal(raw.prepare(`SELECT COUNT(*) n FROM sqlite_master WHERE type = 'index' AND name = 'idx_business_expenses_user_month'`).get().n, 0);
});

test('idempotent: a second and third run change nothing', async () => {
  const { raw, db } = await legacyDb();
  await applyMultiUserSchema(db);
  const snap = () => JSON.stringify([raw.prepare('SELECT uid FROM payments ORDER BY id').all(), raw.prepare('SELECT uid FROM invoices ORDER BY id').all(), raw.prepare('SELECT * FROM business_expenses ORDER BY id').all()]);
  const before = snap();
  for (let i = 0; i < 2; i++) {
    const r = await applyMultiUserSchema(db);
    assert.equal(r.columnsAdded, 0);
    assert.equal(r.expensesRebuilt, false);
  }
  assert.equal(snap(), before);
});

test('fresh install (no legacy rows) migrates cleanly and new tables exist', async () => {
  const raw = new DatabaseSync(':memory:');
  const db = adapt(raw);
  for (const t of ['companies', 'users', 'properties', 'units', 'tenants', 'invoices', 'payments', 'business_expenses', 'external_incomes', 'monthly_transcripts']) raw.exec(ddl(t));
  for (const c of ['uid TEXT', 'deleted INTEGER DEFAULT 0', 'ends_month TEXT']) raw.exec(`ALTER TABLE business_expenses ADD COLUMN ${c}`);   // the existing accounting-v2 ALTERs run before this migration
  await applyMultiUserSchema(db);   // fresh install uses the NEW DDL from Tables.tsx: no rebuild needed
  for (const t of ['session_member', 'id_leases', 'members_cache', 'offices_cache', 'conflicts_cache', 'move_out_requests', 'notifications_cache', 'journal_entries']) {
    assert.equal(raw.prepare(`SELECT COUNT(*) n FROM sqlite_master WHERE type = 'table' AND name = ?`).get(t).n, 1, t);
  }
  // a fresh install already allows the new categories, so nothing is rebuilt
  assert.equal((await applyMultiUserSchema(db)).expensesRebuilt, false);
  raw.exec(`INSERT INTO users (id, email, name, password_hash) VALUES (1, 'a@b.c', 'S', 'x')`);
  raw.exec(`INSERT INTO business_expenses (user_id, month, description, amount, category, uid) VALUES (1, '2026-11', 'Sal', 5, 'salary', 's')`);
});

test('the old INSERT shape still works (existing app code does not know the new columns)', async () => {
  const { raw, db } = await legacyDb();
  await applyMultiUserSchema(db);
  raw.exec(`INSERT INTO payments (invoice_id, amount, payment_date, payment_method, notes) VALUES (1000, 100, '2026-10-05', 'cash', 'n')`);
  const last = raw.prepare(`SELECT * FROM payments ORDER BY id DESC LIMIT 1`).get();
  assert.equal(last.status, 'applied');
  assert.equal(last.office_id, 'HO');
  assert.equal(last.uid, null);   // new rows get their uid from the data layer (Database.tsx); the unique index allows NULLs
  raw.exec(`INSERT INTO payments (invoice_id, amount, payment_date) VALUES (1000, 1, '2026-10-06')`);   // two NULL uids must not collide
});

test('payments.uid is unique', async () => {
  const { raw, db } = await legacyDb();
  await applyMultiUserSchema(db);
  const u = raw.prepare(`SELECT uid FROM payments WHERE id = 1`).get().uid;
  assert.throws(() => raw.exec(`UPDATE payments SET uid = '${u}' WHERE id = 2`), /UNIQUE/);
});

test('fingerprint backfill matches the contract algorithm and finishes in chunks', async () => {
  const { raw, db } = await legacyDb();
  await applyMultiUserSchema(db);
  for (let i = 0; i < 5; i++) raw.exec(`INSERT INTO payments (invoice_id, amount, payment_date, payment_method, uid) VALUES (1000, ${10 + i}, '2026-10-0${i + 1}', 'cash', 'extra-${i}')`);
  raw.exec(`UPDATE payments SET invoice_key = '10:100:2026-10' WHERE invoice_key IS NULL`);
  let left = await backfillFingerprints(db, '1', 3);
  assert.ok(left > 0);
  let guard = 0;
  while (left > 0 && guard++ < 10) left = await backfillFingerprints(db, '1', 3);
  assert.equal(left, 0);
  const p1 = raw.prepare(`SELECT fp, nfp FROM payments WHERE id = 1`).get();
  assert.equal(p1.fp, payFingerprint({ rootId: '1', invoiceKey: '10:100:2026-10', amount: 5000, paymentDate: '2026-10-03', method: 'mpesa', reference: '' }));
  assert.equal(p1.nfp, nearFingerprint({ rootId: '1', invoiceKey: '10:100:2026-10', paymentDate: '2026-10-03' }));
  assert.equal(p1.fp, sha('1|10:100:2026-10|500000|2026-10-03|mpesa|'));
  assert.equal(raw.prepare(`SELECT invoice_key_hash h FROM invoices WHERE id = 1000`).get().h, sha('10:100:2026-10'));
  const again = await backfillFingerprints(db, '1');
  assert.equal(again, 0);
});

// ---- the exact SQL that Database.tsx now runs, executed against the migrated schema (guards column/placeholder drift) ----
const DB_TSX = readFileSync(new URL('../database/Database.tsx', import.meta.url), 'utf8');
function sqlBetween(startMarker: string, endMarker: string): string {
  const a = DB_TSX.indexOf(startMarker); assert.ok(a >= 0, startMarker);
  const b = DB_TSX.indexOf(endMarker, a + startMarker.length); assert.ok(b > a, endMarker);
  return DB_TSX.slice(a, b);
}

test('Database.createPayment INSERT runs on the migrated schema with 17 values and stores the identity', async () => {
  const { raw, db } = await legacyDb();
  await applyMultiUserSchema(db);
  const block = sqlBetween('INSERT INTO payments (invoice_id, amount, payment_date, payment_method, notes,', '`;');
  const sql = block.trim();
  assert.equal((sql.match(/\?/g) || []).length, 17);
  raw.prepare(sql).run(1000, 100, '2026-10-09', 'cash', 'n', 'uid-x', 'REF', 'manual', 'pending_approval', 'fp1', 'nfp1', '10:100:2026-10', null, 'nbi', '["AG1"]', '{"uid":"AG1"}', '{"uid":"AG1"}');
  const r = raw.prepare(`SELECT uid, status, office_id, assigned_agent_uids, reference FROM payments WHERE uid = 'uid-x'`).get();
  assert.deepEqual({ ...r }, { uid: 'uid-x', status: 'pending_approval', office_id: 'nbi', assigned_agent_uids: '["AG1"]', reference: 'REF' });
});

test('the invoice-sum query ignores pending/held/reversed payments and counts legacy rows', async () => {
  const { raw, db } = await legacyDb();
  await applyMultiUserSchema(db);
  raw.exec(`INSERT INTO payments (invoice_id, amount, payment_date, status) VALUES (1000, 700, '2026-10-09', 'pending_approval')`);
  raw.exec(`INSERT INTO payments (invoice_id, amount, payment_date, status) VALUES (1000, 900, '2026-10-09', 'held')`);
  raw.exec(`INSERT INTO payments (invoice_id, amount, payment_date, status) VALUES (1000, 400, '2026-10-09', 'reversed')`);
  raw.exec(`INSERT INTO payments (invoice_id, amount, payment_date, status) VALUES (1000, -100, '2026-10-10', 'applied')`);   // client-side reversal row
  const m = /`SELECT COALESCE\(SUM\(amount\), 0\) AS total FROM payments WHERE invoice_id = \? AND \$\{APPLIED_SQL\}`/.exec(DB_TSX);
  assert.ok(m, 'sumInvoicePayments must filter on APPLIED_SQL');
  const total = raw.prepare(`SELECT COALESCE(SUM(amount), 0) AS total FROM payments WHERE invoice_id = ? AND COALESCE(status, 'applied') = 'applied'`).get(1000).total;
  assert.equal(total, 5000 - 100);          // legacy 5000 (status backfilled) + the -100 reversal; pending/held/reversed excluded
});

test('the identity SELECT used by createPayment resolves root, key parts and the property scope', async () => {
  const { raw, db } = await legacyDb();
  await applyMultiUserSchema(db);
  raw.exec(`UPDATE properties SET office_id = 'nbi', assigned_agent_uids = '["AG1"]' WHERE id = 10`);
  const q = sqlBetween('SELECT i.property_id, i.tenant_id, i.billing_month, pr.user_id', '`, [p.invoiceId]);');
  const row = raw.prepare(q.trim()).get(1000);
  assert.equal(row.property_id, 10); assert.equal(row.tenant_id, 100); assert.equal(row.billing_month, '2026-10');
  assert.equal(row.user_id, 1); assert.equal(row.p_office, 'nbi'); assert.equal(row.p_assigned, '["AG1"]');
});

test('stamp UPDATE and invoice identity UPDATE statements are valid on the migrated schema', async () => {
  const { raw, db } = await legacyDb();
  await applyMultiUserSchema(db);
  for (const t of ['properties', 'units', 'tenants', 'invoices']) {
    const id = t === 'properties' ? 10 : t === 'tenants' ? 100 : 1000;
    if (t === 'units') continue;
    raw.prepare(`UPDATE ${t} SET office_id = ?, assigned_agent_uids = ?, created_by = ?, updated_by = ? WHERE id = ?`).run('nbi', '["AG1"]', '{"uid":"AG1"}', '{"uid":"AG1"}', id);
    assert.equal(raw.prepare(`SELECT office_id o FROM ${t} WHERE id = ?`).get(id).o, 'nbi');
  }
  raw.prepare('UPDATE invoices SET uid = ?, invoice_key_hash = ? WHERE id = ?').run('u1', 'h1', 1000);
  assert.equal(raw.prepare('SELECT invoice_key_hash h FROM invoices WHERE id = 1000').get().h, 'h1');
});
