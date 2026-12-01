/* eslint-disable @typescript-eslint/no-explicit-any -- SQLite rows and Firestore documents are untyped at this boundary */
import test from 'node:test';
import assert from 'node:assert/strict';
import { MULTIUSER_TABLES } from './schema.ts';
import type { SqlDb } from './schema.ts';
import { IdLeaser, IdLeaseError, ID_CAPS } from './idLease.ts';
import type { IdKind } from './idLease.logic.ts';

const { DatabaseSync } = (await import('node:sqlite' as string)) as { DatabaseSync: new (p: string) => any };
function mkdb() {
  const raw = new DatabaseSync(':memory:');
  const db: SqlDb = {
    async run(sql, params = []) { return raw.prepare(sql).run(...(params as any[])); },
    async query(sql, params = []) { return { values: raw.prepare(sql).all(...(params as any[])) as any[] }; },
  };
  return { raw, db, ready: Promise.all(MULTIUSER_TABLES.map((s) => db.run(s))) };
}
/** A fake server shared by several devices: hands out consecutive blocks, like the idCounters transaction. */
function fakeServer(start: Record<IdKind, number>) {
  const next = { ...start };
  const log: Array<[IdKind, number]> = [];
  return { log, call: async (kind: IdKind, count: number) => { const from = next[kind]; next[kind] += count; log.push([kind, count]); return { from, to: from + count - 1 }; } };
}
const START = { property: 111, unit: 111001, tenant: 11111, invoice: 1111111 };

test('not multi-user: returns null and never calls the server (legacy generators stay in charge)', async () => {
  const { db, ready } = mkdb(); await ready;
  const srv = fakeServer(START);
  const l = new IdLeaser({ db, call: srv.call, isOnline: () => true, isMultiUser: async () => false });
  assert.equal(await l.next('invoice'), null);
  assert.equal(srv.log.length, 0);
});

test('multi-user: leases a block on first use, hands out consecutive ids, persists the cursor', async () => {
  const { db, ready, raw } = mkdb(); await ready;
  const srv = fakeServer(START);
  const l = new IdLeaser({ db, call: srv.call, isOnline: () => true, isMultiUser: async () => true });
  const ids = [await l.next('invoice'), await l.next('invoice'), await l.next('invoice')];
  assert.deepEqual(ids, [1111111, 1111112, 1111113]);
  assert.deepEqual(srv.log, [['invoice', 200]]);
  assert.equal(raw.prepare(`SELECT next_id n FROM id_leases WHERE kind = 'invoice'`).get().n, 1111114);
  // a restarted app (new leaser, same SQLite) continues where it stopped
  const l2 = new IdLeaser({ db, call: srv.call, isOnline: () => true, isMultiUser: async () => true });
  assert.equal(await l2.next('invoice'), 1111114);
  assert.equal(srv.log.length, 1);
});

test('two devices never collide, even creating at the same time', async () => {
  const A = mkdb(), B = mkdb(); await A.ready; await B.ready;
  const srv = fakeServer(START);
  const la = new IdLeaser({ db: A.db, call: srv.call, isOnline: () => true, isMultiUser: async () => true });
  const lb = new IdLeaser({ db: B.db, call: srv.call, isOnline: () => true, isMultiUser: async () => true });
  const got = await Promise.all(Array.from({ length: 120 }, (_, i) => (i % 2 ? la : lb).next('tenant')));
  assert.equal(new Set(got).size, 120);
});

test('concurrent calls on one device are serialised (no id handed out twice)', async () => {
  const { db, ready } = mkdb(); await ready;
  const srv = fakeServer(START);
  const l = new IdLeaser({ db, call: srv.call, isOnline: () => true, isMultiUser: async () => true });
  const got = await Promise.all(Array.from({ length: 50 }, () => l.next('invoice')));
  assert.equal(new Set(got).size, 50);
  assert.equal(Math.max(...(got as number[])) - Math.min(...(got as number[])), 49);
});

test('offline with an empty lease: ID_LEASE_EXHAUSTED; with ids left, creating keeps working offline', async () => {
  const { db, ready } = mkdb(); await ready;
  const srv = fakeServer(START);
  let online = true;
  const l = new IdLeaser({ db, call: srv.call, isOnline: () => online, isMultiUser: async () => true });
  await l.next('property');                       // leases 20
  online = false;
  for (let i = 0; i < 19; i++) await l.next('property');     // the rest of the block, offline
  assert.equal(await l.remaining('property'), 0);
  await assert.rejects(() => l.next('property'), (e: unknown) => e instanceof IdLeaseError && e.code === 'ID_LEASE_EXHAUSTED');
  online = true;
  assert.equal(await l.next('property'), 131);   // 111 + 20
});

test('ids never pass the legacy range caps (same limit errors as today)', async () => {
  const { db, ready } = mkdb(); await ready;
  const srv = fakeServer({ ...START, property: ID_CAPS.property - 1 });   // server counter right below the cap
  const l = new IdLeaser({ db, call: srv.call, isOnline: () => true, isMultiUser: async () => true });
  assert.equal(await l.next('property'), 11108);
  assert.equal(await l.next('property'), 11109);
  await assert.rejects(() => l.next('property'), /Maximum properties limit reached/);
});

test('a bad server answer is rejected and nothing is stored', async () => {
  const { db, ready, raw } = mkdb(); await ready;
  const l = new IdLeaser({ db, call: async () => ({ from: 10, to: 5 }), isOnline: () => true, isMultiUser: async () => true });
  await assert.rejects(() => l.next('invoice'), /bad lease/);
  assert.equal(raw.prepare('SELECT COUNT(*) n FROM id_leases').get().n, 0);
});

test('kinds are independent and used-up blocks are pruned', async () => {
  const { db, ready, raw } = mkdb(); await ready;
  const srv = fakeServer(START);
  const l = new IdLeaser({ db, call: srv.call, isOnline: () => true, isMultiUser: async () => true });
  assert.equal(await l.next('property'), 111);
  assert.equal(await l.next('tenant'), 11111);
  for (let i = 0; i < 25; i++) await l.next('property');    // crosses into a second block
  const rows = raw.prepare(`SELECT kind, from_id FROM id_leases WHERE kind = 'property' ORDER BY from_id`).all();
  assert.ok(rows.length <= 2);
  assert.ok(rows.every((r: any) => r.from_id >= 131 || r.from_id === 111));
});
