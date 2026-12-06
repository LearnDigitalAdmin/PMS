/* eslint-disable @typescript-eslint/no-explicit-any -- SQLite rows and Firestore documents are untyped at this boundary */
// Local SQLite schema for multi-user (contract sections 2, 6, 7, 11, 17.5). Pure over a minimal Db interface so it is
// testable against a real SQLite (node:sqlite) and runs unchanged on the Capacitor / web connection. Idempotent:
// every step checks before it changes anything, so it is safe at every app start.
import { HO_OFFICE_ID } from '../../types/multiuser.ts';
import { payFingerprint, nearFingerprint, invoiceKeyHash } from './fingerprint.ts';
import { invoiceKey } from '../../types/multiuser.ts';

export interface SqlRow { [k: string]: any }
export interface SqlDb {
  run(sql: string, params?: unknown[]): Promise<unknown>;
  query(sql: string, params?: unknown[]): Promise<{ values?: SqlRow[] }>;
}

/** Tables that carry the scope + actor stamp (contract section 6). */
export const STAMPED_TABLES = ['properties', 'units', 'tenants', 'invoices', 'payments', 'business_expenses', 'external_incomes', 'monthly_transcripts'] as const;

const STAMP_COLUMNS: Array<[string, string]> = [
  ['office_id', `TEXT DEFAULT '${HO_OFFICE_ID}'`],
  ['assigned_agent_uids', `TEXT DEFAULT '[]'`], // JSON array of member uids; denormalised from the property
  ['created_by', 'TEXT'],                        // JSON ActorRef
  ['updated_by', 'TEXT'],                        // JSON ActorRef
];

/** [table, column, definition] added on top of the stamp columns. */
const EXTRA_COLUMNS: Array<[string, string, string]> = [
  // payments: cross-device identity, provenance, fingerprints (contract 8)
  ['payments', 'uid', 'TEXT'],
  ['payments', 'reference', 'TEXT'],
  ['payments', 'source', `TEXT DEFAULT 'manual'`],
  ['payments', 'status', `TEXT DEFAULT 'applied'`],
  ['payments', 'fp', 'TEXT'],
  ['payments', 'nfp', 'TEXT'],
  ['payments', 'invoice_key', 'TEXT'],
  ['payments', 'reversal_of', 'TEXT'],
  ['payments', 'credited', 'REAL'],               // what the invoice actually took (server-side payments, contract 17.10)
  ['payments', 'has_open_conflict', 'INTEGER DEFAULT 0'],
  ['payments', 'cloud_synced', 'INTEGER DEFAULT 0'],   // 1 = this row already exists in Firestore (rows from before multi-user were uploaded by the legacy path)
  // invoices: gate key + server-set flag
  ['invoices', 'uid', 'TEXT'],
  ['invoices', 'invoice_key_hash', 'TEXT'],
  ['invoices', 'has_open_conflict', 'INTEGER DEFAULT 0'],
  // tenants: screening checklist (JSON), contract 11
  ['tenants', 'screening', 'TEXT'],
  // tenants: the person's national ID on an EXTRA-unit row (the row's own id is generated); lets PAY and the WhatsApp bot find every unit of one tenant
  ['tenants', 'holder_id', 'TEXT'],
];

export const MULTIUSER_TABLES: string[] = [
  `CREATE TABLE IF NOT EXISTS session_member (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    root_id TEXT NOT NULL,
    uid TEXT NOT NULL,
    role TEXT NOT NULL,
    office_id TEXT NOT NULL DEFAULT 'HO',
    scope TEXT NOT NULL DEFAULT 'account',
    perm_ver INTEGER NOT NULL DEFAULT 0,
    account_type TEXT NOT NULL DEFAULT 'landlord',
    multi_user INTEGER NOT NULL DEFAULT 0,
    plan TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    assigned_property_ids TEXT NOT NULL DEFAULT '[]',
    updated_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS id_leases (
    kind TEXT NOT NULL,
    from_id INTEGER NOT NULL,
    to_id INTEGER NOT NULL,
    next_id INTEGER NOT NULL,
    leased_at TEXT,
    PRIMARY KEY (kind, from_id)
  )`,
  `CREATE TABLE IF NOT EXISTS members_cache (
    uid TEXT PRIMARY KEY,
    root_id TEXT NOT NULL,
    role TEXT NOT NULL,
    office_id TEXT NOT NULL DEFAULT 'HO',
    scope TEXT,
    status TEXT,
    name TEXT, phone TEXT, email TEXT, national_id TEXT,
    perm_ver INTEGER DEFAULT 0,
    json TEXT,
    updated_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS offices_cache (
    id TEXT PRIMARY KEY,
    json TEXT NOT NULL,
    updated_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS conflicts_cache (
    id TEXT PRIMARY KEY,
    status TEXT NOT NULL,
    office_id TEXT,
    invoice_key TEXT,
    json TEXT NOT NULL,
    created_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS move_out_requests (
    id TEXT PRIMARY KEY,
    tenant_id INTEGER NOT NULL,
    property_id INTEGER NOT NULL,
    office_id TEXT NOT NULL DEFAULT 'HO',
    status TEXT NOT NULL DEFAULT 'pending',
    json TEXT NOT NULL,
    requested_at TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS notifications_cache (
    id TEXT PRIMARY KEY,
    to_uid TEXT NOT NULL,
    kind TEXT NOT NULL,
    title TEXT, body TEXT, link TEXT,
    persistent INTEGER NOT NULL DEFAULT 0,
    created_at TEXT,
    read_at TEXT
  )`,
  // accounting adjustments (contract 17.5): uid-keyed, tombstoned, like business_expenses
  `CREATE TABLE IF NOT EXISTS journal_entries (
    uid TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    period TEXT NOT NULL,
    office_id TEXT NOT NULL DEFAULT 'HO',
    account TEXT NOT NULL,
    amount REAL NOT NULL,
    note TEXT NOT NULL,
    created_by TEXT,
    created_at TEXT,
    updated_at TEXT,
    deleted INTEGER NOT NULL DEFAULT 0
  )`,
];

export const MULTIUSER_INDEXES: string[] = [
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_uid ON payments(uid)',
  'CREATE INDEX IF NOT EXISTS idx_payments_fp ON payments(fp)',
  'CREATE INDEX IF NOT EXISTS idx_payments_status ON payments(status)',
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_uid ON invoices(uid)',
  'CREATE INDEX IF NOT EXISTS idx_properties_office ON properties(office_id)',
  'CREATE INDEX IF NOT EXISTS idx_units_office ON units(office_id)',
  'CREATE INDEX IF NOT EXISTS idx_tenants_office ON tenants(office_id)',
  'CREATE INDEX IF NOT EXISTS idx_invoices_office ON invoices(office_id)',
  'CREATE INDEX IF NOT EXISTS idx_invoices_office_month ON invoices(office_id, billing_month)',
  'CREATE INDEX IF NOT EXISTS idx_journal_period ON journal_entries(user_id, period)',
  'CREATE INDEX IF NOT EXISTS idx_conflicts_status ON conflicts_cache(status, office_id)',
  'CREATE INDEX IF NOT EXISTS idx_notifications_to ON notifications_cache(to_uid, read_at)',
];

/** business_expenses.category CHECK did not allow 'salary' / 'agent_fee' (contract 11: salary accrual posts them). SQLite cannot
 *  alter a CHECK, so the table is rebuilt once. Same columns + the stamp columns; ids and data are kept. */
const EXPENSE_CATEGORIES = ['office', 'marketing', 'maintenance', 'utilities', 'transport', 'professional', 'insurance', 'software', 'legal', 'other', 'salary', 'agent_fee'];
const EXPENSE_TABLE_SQL = (name: string) => `CREATE TABLE ${name} (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    company_id INTEGER,
    property_id INTEGER,
    month TEXT NOT NULL,
    description TEXT NOT NULL,
    amount REAL NOT NULL CHECK (amount > 0),
    category TEXT NOT NULL CHECK (category IN (${EXPENSE_CATEGORIES.map((c) => `'${c}'`).join(', ')})),
    is_recurring INTEGER DEFAULT 0 CHECK (is_recurring IN (0, 1)),
    notes TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    uid TEXT,
    deleted INTEGER DEFAULT 0,
    ends_month TEXT,
    office_id TEXT DEFAULT '${HO_OFFICE_ID}',
    assigned_agent_uids TEXT DEFAULT '[]',
    created_by TEXT,
    updated_by TEXT,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE SET NULL,
    FOREIGN KEY (property_id) REFERENCES properties(id) ON DELETE CASCADE
  )`;

async function columnsOf(db: SqlDb, table: string): Promise<Set<string>> {
  const info = await db.query(`PRAGMA table_info(${table})`);
  return new Set((info.values || []).map((r) => String(r.name)));
}
async function tableExists(db: SqlDb, table: string): Promise<boolean> {
  const r = await db.query(`SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = ?`, [table]);
  return (r.values || []).length > 0;
}

export interface SchemaResult {
  columnsAdded: number;
  /** true when business_expenses was rebuilt: the caller must recreate its indexes and triggers (they were dropped with the table). */
  expensesRebuilt: boolean;
}

export async function applyMultiUserSchema(db: SqlDb): Promise<SchemaResult> {
  let columnsAdded = 0;
  const cache = new Map<string, Set<string>>();
  const cols = async (t: string) => cache.get(t) ?? (cache.set(t, await columnsOf(db, t)), cache.get(t)!);

  // 1. new tables first (no dependencies on the columns below)
  for (const sql of MULTIUSER_TABLES) await db.run(sql);

  // 2. rebuild business_expenses once, BEFORE adding stamp columns (the rebuilt table already has them)
  let expensesRebuilt = false;
  if (await tableExists(db, 'business_expenses')) {
    const r = await db.query(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'business_expenses'`);
    const ddl = String(r.values?.[0]?.sql ?? '');
    if (ddl && !ddl.includes("'salary'")) {
      const old = await columnsOf(db, 'business_expenses');
      const next = new Set(['id', 'user_id', 'company_id', 'property_id', 'month', 'description', 'amount', 'category', 'is_recurring', 'notes', 'created_at', 'updated_at', 'uid', 'deleted', 'ends_month', 'office_id', 'assigned_agent_uids', 'created_by', 'updated_by']);
      const shared = [...old].filter((c) => next.has(c));
      await db.run('DROP TABLE IF EXISTS business_expenses__new');
      await db.run(EXPENSE_TABLE_SQL('business_expenses__new'));
      await db.run(`INSERT INTO business_expenses__new (${shared.join(', ')}) SELECT ${shared.join(', ')} FROM business_expenses`);
      await db.run('DROP TABLE business_expenses');                           // drops its indexes and triggers
      await db.run('ALTER TABLE business_expenses__new RENAME TO business_expenses');
      cache.delete('business_expenses');
      expensesRebuilt = true;
    }
  }

  // 3. stamp columns + extra columns, only when missing
  for (const table of STAMPED_TABLES) {
    if (!(await tableExists(db, table))) continue;
    for (const [name, def] of STAMP_COLUMNS) {
      if ((await cols(table)).has(name)) continue;
      await db.run(`ALTER TABLE ${table} ADD COLUMN ${name} ${def}`);
      (await cols(table)).add(name);
      columnsAdded++;
    }
  }
  for (const [table, name, def] of EXTRA_COLUMNS) {
    if (!(await tableExists(db, table))) continue;
    if ((await cols(table)).has(name)) continue;
    await db.run(`ALTER TABLE ${table} ADD COLUMN ${name} ${def}`);
    (await cols(table)).add(name);
    columnsAdded++;
    // rows that existed before this column were uploaded by the legacy path: never push them again through the gate
    if (table === 'payments' && name === 'cloud_synced') await db.run('UPDATE payments SET cloud_synced = 1');
  }

  // 4. backfills that are pure SQL
  await db.run(`UPDATE payments SET uid = lower(hex(randomblob(16))) WHERE uid IS NULL OR uid = ''`);
  await db.run(`UPDATE invoices SET uid = lower(hex(randomblob(16))) WHERE uid IS NULL OR uid = ''`);
  await db.run(
    `UPDATE payments SET invoice_key = (SELECT i.property_id || ':' || i.tenant_id || ':' || i.billing_month FROM invoices i WHERE i.id = payments.invoice_id)
      WHERE invoice_key IS NULL AND invoice_id IN (SELECT id FROM invoices)`,
  );
  await db.run(`UPDATE payments SET source = 'manual' WHERE source IS NULL`);
  await db.run(`UPDATE payments SET status = 'applied' WHERE status IS NULL`);
  for (const t of STAMPED_TABLES) {
    if (!(await tableExists(db, t))) continue;
    await db.run(`UPDATE ${t} SET office_id = '${HO_OFFICE_ID}' WHERE office_id IS NULL OR office_id = ''`);
    await db.run(`UPDATE ${t} SET assigned_agent_uids = '[]' WHERE assigned_agent_uids IS NULL OR assigned_agent_uids = ''`);
  }

  // 5. indexes (after the columns exist)
  for (const sql of MULTIUSER_INDEXES) await db.run(sql);

  return { columnsAdded, expensesRebuilt };
}

/** Compute fp / nfp (payments) and invoice_key_hash (invoices) for legacy rows. Needs the root id, so it runs once the session
 *  is known. Returns how many rows are still waiting; call again until 0. Chunked so a big history never blocks the UI. */
export async function backfillFingerprints(db: SqlDb, rootId: string, chunk = 500): Promise<number> {
  const pay = await db.query(
    `SELECT p.id, p.amount, p.payment_date, p.payment_method, p.reference, p.invoice_key
       FROM payments p WHERE (p.fp IS NULL OR p.fp = '' OR p.nfp IS NULL OR p.nfp = '') AND p.invoice_key IS NOT NULL LIMIT ?`,
    [chunk],
  );
  for (const r of pay.values || []) {
    const date = String(r.payment_date ?? '').slice(0, 10);
    const fp = payFingerprint({ rootId, invoiceKey: String(r.invoice_key), amount: Number(r.amount), paymentDate: date, method: String(r.payment_method ?? ''), reference: r.reference ?? '' });
    const nfp = nearFingerprint({ rootId, invoiceKey: String(r.invoice_key), paymentDate: date });
    await db.run('UPDATE payments SET fp = ?, nfp = ? WHERE id = ?', [fp, nfp, r.id]);
  }
  const inv = await db.query(
    `SELECT id, property_id, tenant_id, billing_month FROM invoices WHERE invoice_key_hash IS NULL OR invoice_key_hash = '' LIMIT ?`,
    [chunk],
  );
  for (const r of inv.values || []) {
    await db.run('UPDATE invoices SET invoice_key_hash = ? WHERE id = ?', [invoiceKeyHash(invoiceKey(Number(r.property_id), Number(r.tenant_id), String(r.billing_month))), r.id]);
  }
  const left = await db.query(
    `SELECT (SELECT COUNT(*) FROM payments WHERE (fp IS NULL OR fp = '' OR nfp IS NULL OR nfp = '') AND invoice_key IS NOT NULL)
          + (SELECT COUNT(*) FROM invoices WHERE invoice_key_hash IS NULL OR invoice_key_hash = '') AS n`,
  );
  return Number(left.values?.[0]?.n ?? 0);
}
