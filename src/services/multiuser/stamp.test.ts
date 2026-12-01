import test from 'node:test';
import assert from 'node:assert/strict';
import { stampFor, paymentIdentity, actorOf, APPLIED_SQL, officeInvoiceNumber, movesInvoice, reversalAmount } from './stamp.ts';
import type { SessionLite } from './stamp.ts';
import { sha256Hex } from './sha256.ts';

const sess = (over: Partial<SessionLite> = {}): SessionLite => ({ rootId: '900', uid: 'AG1', role: 'agent', officeId: 'nbi', scope: 'assigned', multiUser: true, ...over });

test('stampFor: not multi-user (or no session) => null, rows keep DB defaults', () => {
  assert.equal(stampFor(null), null);
  assert.equal(stampFor(sess({ multiUser: false })), null);
});
test('stampFor: stamps office, assignees and actor; children inherit the property scope', () => {
  const s = stampFor(sess())!;
  assert.equal(s.office_id, 'nbi');
  assert.equal(s.assigned_agent_uids, '[]');
  assert.deepEqual(JSON.parse(s.created_by), { uid: 'AG1', role: 'agent', officeId: 'nbi' });
  assert.equal(s.created_by, s.updated_by);
  const child = stampFor(sess({ role: 'office_admin', uid: 'OFA' }), { officeId: 'mbs', assignedAgentUids: ['AG9'] })!;
  assert.equal(child.office_id, 'mbs');
  assert.equal(child.assigned_agent_uids, '["AG9"]');
  assert.equal(JSON.parse(child.created_by).uid, 'OFA');
});
test('actorOf carries the device when known and falls back to HO', () => {
  assert.deepEqual(actorOf(sess({ deviceId: 'd1' })), { uid: 'AG1', role: 'agent', officeId: 'nbi', deviceId: 'd1' });
  assert.equal(actorOf(sess({ officeId: '' })).officeId, 'HO');
});

const IN = { rootId: '900', propertyId: 10, tenantId: 100, billingMonth: '2026-11', amount: 5000, paymentDate: '2026-11-02T10:00:00Z', method: 'mpesa', reference: 'QK1' };
test('paymentIdentity: uid, key, fingerprints follow the contract; date is cut to YYYY-MM-DD', () => {
  const p = paymentIdentity(sess({ role: 'owner', uid: '900' }), IN);
  assert.match(p.uid, /^[0-9a-f]{32}$/);
  assert.equal(p.invoice_key, '10:100:2026-11');
  assert.equal(p.fp, sha256Hex('900|10:100:2026-11|500000|2026-11-02|mpesa|QK1'));
  assert.equal(p.nfp, sha256Hex('900|10:100:2026-11|2026-11-02'));
  assert.equal(p.status, 'applied');
  assert.equal(p.source, 'manual');
  assert.notEqual(paymentIdentity(null, IN).uid, p.uid);
});
test('paymentIdentity: caretaker on a multi-user root is pending; single-user is always applied', () => {
  assert.equal(paymentIdentity(sess({ role: 'caretaker' }), IN).status, 'pending_approval');
  assert.equal(paymentIdentity(sess({ role: 'caretaker', multiUser: false }), IN).status, 'applied');
  assert.equal(paymentIdentity(null, IN).status, 'applied');
  assert.equal(movesInvoice('applied'), true);
  for (const st of ['pending_approval', 'held', 'reversed'] as const) assert.equal(movesInvoice(st), false);
});
test('two identical manual payments get the SAME fingerprint (so the gate can drop the duplicate) but different uids', () => {
  const a = paymentIdentity(sess(), IN), b = paymentIdentity(sess({ uid: 'AG2' }), IN);
  assert.equal(a.fp, b.fp);
  assert.notEqual(a.uid, b.uid);
});
test('office invoice numbers are unique per invoice id and only used when an office code exists', () => {
  assert.equal(officeInvoiceNumber('nbi', 1111111, new Date('2026-11-05T00:00:00Z')), 'INV-NBI-2611-1111111');
  assert.equal(officeInvoiceNumber(null, 1), null);
  assert.notEqual(officeInvoiceNumber('nbi', 1111111), officeInvoiceNumber('nbi', 1111112));
});
test('applied filter and reversal helper', () => {
  assert.match(APPLIED_SQL, /COALESCE\(status, 'applied'\) = 'applied'/);
  assert.equal(reversalAmount(5000), -5000);
  assert.equal(reversalAmount(-5000), -5000);
  assert.equal(reversalAmount(100.555), -100.56);
});
