import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { sha256Hex } from './sha256.ts';
import { payFingerprint, nearFingerprint } from './fingerprint.ts';
import { PERMISSION_TABLE, can, grantOf, capabilitiesOf, manageableRoles } from './permissions.ts';
import type { Me } from './permissions.ts';
import { decidePayment, decideInvoice, isOverpay, initialStatus } from './moneyGate.logic.ts';
import { takeId, needsRenewal, LEASE_SIZE, pruneBlocks } from './idLease.logic.ts';
import type { LeaseBlock } from './idLease.logic.ts';
import { scopePlan, inScope } from './scope.ts';
import { makeAudit } from './audit.logic.ts';
import { PMS_ROLES, planCan, planLimits, invoiceKey } from '../../types/multiuser.ts';
import type { PmsRole } from '../../types/multiuser.ts';

const CONTRACT_VECTOR = 'baabf3fd3373ffadf2443857572b63cd923ce787ec24bb2600a40d6d5b7b7068';

test('sha256 matches node:crypto on assorted inputs (incl. multi-block and non-ASCII)', () => {
  for (const s of ['', 'abc', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(64), 'a'.repeat(1000), 'Nairobi · Kilimani — ké']) {
    assert.equal(sha256Hex(s), createHash('sha256').update(s, 'utf8').digest('hex'));
  }
});

test('contract test vector (section 14)', () => {
  assert.equal(sha256Hex('111|7:222:2026-11|500000|2026-11-02|mpesa|QK12ABC'), CONTRACT_VECTOR);
  assert.equal(
    payFingerprint({ rootId: '111', invoiceKey: '7:222:2026-11', amount: 5000, paymentDate: '2026-11-02', method: 'mpesa', reference: 'QK12ABC' }),
    CONTRACT_VECTOR,
  );
});

test('near fingerprint groups the same invoice and day, ignoring amount/method/reference', () => {
  const base = { rootId: 'r', invoiceKey: '1:2:2026-11', paymentDate: '2026-11-01' };
  assert.equal(nearFingerprint(base), nearFingerprint({ ...base }));
  assert.notEqual(nearFingerprint(base), nearFingerprint({ ...base, paymentDate: '2026-11-02' }));
  assert.notEqual(nearFingerprint(base), nearFingerprint({ ...base, invoiceKey: '1:2:2026-12' }));
  assert.notEqual(nearFingerprint(base), nearFingerprint({ ...base, rootId: 'other' }));
});

test('fingerprint is float-safe and reference-less safe', () => {
  const a = payFingerprint({ rootId: 'r', invoiceKey: '1:2:2026-11', amount: 0.1 + 0.2, paymentDate: '2026-11-01', method: 'cash' });
  const b = payFingerprint({ rootId: 'r', invoiceKey: '1:2:2026-11', amount: 0.3, paymentDate: '2026-11-01', method: 'cash', reference: '' });
  assert.equal(a, b);
  assert.equal(invoiceKey(1, 2, '2026-11'), '1:2:2026-11');
});

const me = (role: PmsRole, extra: Partial<Me> = {}): Me => ({ role, officeId: role === 'owner' || role === 'manager' || role === 'caretaker' || role === 'accountant' ? 'HO' : 'nbi', scope: 'office', ...extra });

test('matrix invariants from the contract', () => {
  // paid invoices are NEVER deletable by anyone
  for (const r of PMS_ROLES) assert.equal(can(me(r), 'invoice.deletePaid'), false);
  // only the owner touches billing, offices, staff pay edits, desk link, property move
  for (const cap of ['billing.manage', 'office.manage', 'office.delegatePaystack', 'staffPay.edit', 'desk.link', 'property.move']) {
    for (const r of PMS_ROLES) assert.equal(can(me(r), cap), r === 'owner', `${cap} for ${r}`);
  }
  // manager cannot change plan/payout/economics, cannot delete properties, cannot reverse payments
  for (const cap of ['payout.edit', 'property.delete', 'invoice.reverse', 'property.editEconomics', 'conflict.resolve']) assert.equal(can(me('manager'), cap), false, cap);
  // accountant is read-only on operational data and never creates properties/tenants/invoices/payments
  for (const cap of ['property.create', 'property.edit', 'tenant.create', 'tenant.edit', 'invoice.create', 'payment.record', 'tenant.delete']) assert.equal(can(me('accountant'), cap), false, cap);
  assert.equal(can(me('accountant'), 'accounting.ho'), true);
  assert.equal(can(me('accountant'), 'conflict.resolve'), false);
  assert.equal(can(me('accountant'), 'conflict.view'), true);
  // caretaker: no tenant create/edit/delete, pending payments only, assigned-only view
  assert.equal(can(me('caretaker'), 'payment.record'), false);
  assert.equal(can(me('caretaker'), 'payment.recordPending'), true);
  assert.equal(can(me('caretaker'), 'tenant.delete'), false);
  // agent: cannot delete property/tenant/paid, can request move-out, can record payments
  assert.equal(can(me('agent'), 'property.delete'), false);
  assert.equal(can(me('agent'), 'tenant.delete'), false);
  assert.equal(can(me('agent'), 'tenant.requestMoveOut'), true);
  assert.equal(can(me('agent'), 'tenant.confirmMoveOut'), false);
  assert.equal(can(me('agent'), 'payment.record'), true);
  assert.equal(can(me('agent'), 'payment.viewLog'), false);
  assert.equal(can(me('agent'), 'payment.viewMini'), true);
  // only owner and office admin resolve conflicts
  for (const r of PMS_ROLES) assert.equal(can(me(r), 'conflict.resolve'), r === 'owner' || r === 'office_admin');
});

test('unknown capability fails closed', () => {
  for (const r of PMS_ROLES) assert.equal(can(me(r), 'nope.nothing'), false);
});

test('office scoping: office admin cannot act in another office; owner can', () => {
  assert.equal(can(me('office_admin'), 'tenant.edit', { officeId: 'nbi' }), true);
  assert.equal(can(me('office_admin'), 'tenant.edit', { officeId: 'mombasa' }), false);
  assert.equal(can(me('owner'), 'tenant.edit', { officeId: 'mombasa' }), true);
});

test('assigned scoping for agents and caretakers', () => {
  const agent = me('agent', { scope: 'assigned', assignedPropertyIds: [10, 11] });
  assert.equal(can(agent, 'tenant.view', { officeId: 'nbi', propertyId: 10 }), true);
  assert.equal(can(agent, 'tenant.view', { officeId: 'nbi', propertyId: 99 }), false);
  const officeAgent = me('agent', { scope: 'office', assignedPropertyIds: [10] });
  assert.equal(can(officeAgent, 'tenant.view', { officeId: 'nbi', propertyId: 99 }), true);
  const care = me('caretaker', { scope: 'assigned', assignedPropertyIds: [5] });
  assert.equal(can(care, 'payment.recordPending', { officeId: 'HO', propertyId: 5 }), true);
  assert.equal(can(care, 'payment.recordPending', { officeId: 'HO', propertyId: 6 }), false);
});

test('limited staff management', () => {
  assert.deepEqual(manageableRoles('manager'), ['caretaker']);
  assert.equal(can(me('manager'), 'staff.add', { targetRole: 'caretaker' }), true);
  assert.equal(can(me('manager'), 'staff.add', { targetRole: 'manager' }), false);
  assert.equal(can(me('office_admin'), 'staff.add', { targetRole: 'agent', officeId: 'nbi' }), true);
  assert.equal(can(me('office_admin'), 'staff.add', { targetRole: 'agent', officeId: 'mombasa' }), false);
  assert.equal(can(me('office_admin'), 'staff.add', { targetRole: 'accountant' }), false);
  assert.equal(can(me('manager'), 'tenant.delete', { hasArrears: true }), false);
  assert.equal(can(me('manager'), 'tenant.delete', { hasArrears: false }), true);
});

test('delegated Paystack only when the owner delegated it', () => {
  assert.equal(can(me('office_admin'), 'office.ownPaystack', { officeId: 'nbi' }), false);
  assert.equal(can(me('office_admin'), 'office.ownPaystack', { officeId: 'nbi', delegated: true }), true);
  assert.equal(can(me('office_admin'), 'payout.edit', { officeId: 'nbi', delegated: true }), true);
});

test('every capability row only names real roles; grants are known', () => {
  const valid = new Set(['all', 'office', 'scope', 'assigned', 'limited', 'pending', 'read', 'own', 'delegated']);
  for (const [cap, row] of Object.entries(PERMISSION_TABLE)) {
    for (const [role, grant] of Object.entries(row)) {
      assert.ok((PMS_ROLES as readonly string[]).includes(role), `${cap}: bad role ${role}`);
      assert.ok(valid.has(grant as string), `${cap}: bad grant ${grant}`);
    }
  }
  assert.ok(capabilitiesOf('accountant').includes('accounting.ho'));
  assert.equal(grantOf('manager', 'billing.manage'), undefined);
});

test('payment gate: apply, duplicate, idempotent retry, conflict, paystack conflict', () => {
  const inc = { paymentUid: 'p2', fp: 'F2', nfp: 'N', source: 'manual' as const };
  assert.deepEqual(decidePayment(null, null, inc), { kind: 'apply' });
  assert.deepEqual(decidePayment({ paymentUid: 'p1', invoiceKey: 'k', amount: 5 }, null, inc), { kind: 'duplicate', reason: 'same_fingerprint' });
  assert.deepEqual(decidePayment({ paymentUid: 'p2', invoiceKey: 'k', amount: 5 }, null, inc), { kind: 'duplicate', reason: 'idempotent_retry' });
  const near = { fp: 'F1', paymentUid: 'p1', amount: 5000 };
  const c = decidePayment(null, near, inc);
  assert.equal(c.kind, 'conflict');
  if (c.kind === 'conflict') assert.equal(c.conflict, 'payment_amount');
  const ps = decidePayment(null, near, { ...inc, source: 'paystack' });
  if (ps.kind === 'conflict') assert.equal(ps.conflict, 'paystack_vs_manual');
  const first = decidePayment(null, near, inc, 'paystack');
  if (first.kind === 'conflict') assert.equal(first.conflict, 'paystack_vs_manual');
  // same near, same fp = the same payment, not a conflict
  assert.deepEqual(decidePayment(null, { fp: 'F2', paymentUid: 'p9', amount: 1 }, inc), { kind: 'apply' });
});

test('invoice gate and overpay', () => {
  assert.deepEqual(decideInvoice(null, 1, 100), { kind: 'apply' });
  assert.deepEqual(decideInvoice({ invoiceId: 1, total: 100 }, 1, 100), { kind: 'duplicate' });
  assert.deepEqual(decideInvoice({ invoiceId: 1, total: 100 }, 2, 100), { kind: 'duplicate' });
  assert.equal(decideInvoice({ invoiceId: 1, total: 100 }, 2, 120).kind, 'conflict');
  assert.equal(isOverpay([0.1, 0.2], 0.3), false);
  assert.equal(isOverpay([5000, 5200], 10000), true);
  assert.equal(initialStatus('caretaker'), 'pending_approval');
  assert.equal(initialStatus('agent'), 'applied');
});

test('id leases: sequential, exhaustion, renewal, no collision between two devices', () => {
  const a: LeaseBlock[] = [{ kind: 'property', from: 100, to: 102, next: 100 }];
  const b: LeaseBlock[] = [{ kind: 'property', from: 103, to: 105, next: 103 }];
  const take = (blocks: LeaseBlock[]) => { const r = takeId(blocks, 'property'); return r; };
  let ba = a, bb = b; const ids: number[] = [];
  for (let i = 0; i < 3; i++) { const x = take(ba)!; ids.push(x.id); ba = x.blocks; const y = take(bb)!; ids.push(y.id); bb = y.blocks; }
  assert.equal(new Set(ids).size, 6);
  assert.equal(take(ba), null);
  //assert.equal(takeId(ba, 'tenant'), null);
  assert.equal(needsRenewal([{ kind: 'property', from: 1, to: 20, next: 18 }], 'property'), true);
  assert.equal(needsRenewal([{ kind: 'property', from: 1, to: 20, next: 2 }], 'property'), false);
  assert.equal(pruneBlocks(ba).length, 0);
  assert.equal(LEASE_SIZE.invoice, 200);
});

test('scope plans mirror the contract and in-memory filter matches the query semantics', () => {
  const owner = scopePlan({ uid: 'o', role: 'owner', officeId: 'HO', scope: 'account' });
  assert.deepEqual(owner, { mode: 'account' });
  const adm = scopePlan({ uid: 'a', role: 'office_admin', officeId: 'nbi', scope: 'office' });
  assert.equal(inScope(adm, { officeId: 'nbi' }), true);
  assert.equal(inScope(adm, { officeId: 'HO' }), false);
  assert.equal(inScope(adm, {}), false); // legacy docs without officeId are HO
  const agent = scopePlan({ uid: 'g1', role: 'agent', officeId: 'nbi', scope: 'assigned' });
  assert.equal(inScope(agent, { officeId: 'nbi', assignedAgentUids: ['g1', 'g2'] }), true);
  assert.equal(inScope(agent, { officeId: 'nbi', assignedAgentUids: [] }), false);
  const care = scopePlan({ uid: 'c1', role: 'caretaker', officeId: 'HO', scope: 'account' });
  assert.equal(care.mode, 'assigned');
  assert.equal(scopePlan({ uid: 'g', role: 'agent', officeId: 'nbi', scope: 'office' }).mode, 'office');
});

test('plans: matrix, limits, custom entitlements', () => {
  assert.equal(planCan('free', 'agency'), false);
  assert.equal(planCan('business', 'landlordStaff'), true);
  assert.equal(planCan('business', 'offices'), false);
  assert.equal(planCan('pro', 'offices', 0), true);
  assert.equal(planCan('pro', 'offices', 1), false);
  assert.equal(planCan('pro', 'accountants'), false);
  assert.equal(planCan('enterprise', 'offices', 2), true);
  assert.equal(planCan('enterprise', 'offices', 3), false);
  assert.equal(planCan('enterprise', 'accountants', 1), true);
  assert.equal(planCan('enterprise', 'accountants', 2), false);
  assert.equal(planLimits('custom', { maxOffices: 9, maxAgents: 200 }).offices, 9);
  assert.equal(planLimits('custom', null).offices, 3); // fallback = enterprise
  assert.equal(planCan('custom', 'offices', 8, { maxOffices: 9 }), true);
});

test('audit builder truncates and stringifies', () => {
  const e = makeAudit({ uid: 'u', role: 'agent', officeId: 'nbi' }, 'tenant.edit', { kind: 'tenant', id: 7 }, 'x'.repeat(500), { now: new Date('2026-11-29T00:00:00Z') });
  assert.equal(e.entity.id, '7');
  assert.equal(e.summary.length, 200);
  assert.equal(e.officeId, 'nbi');
  assert.equal(e.at, '2026-11-29T00:00:00.000Z');
});
