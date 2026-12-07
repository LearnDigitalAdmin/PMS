// Run from this folder:  npm i && npm test   (needs Java for the emulators)
import { test, before, after, beforeEach } from 'node:test';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import {
  doc, getDoc, setDoc, updateDoc, deleteDoc, addDoc, collection, collectionGroup,
  getDocs, query, where, orderBy, limit, serverTimestamp, deleteField, writeBatch,
} from 'firebase/firestore';

let env;
before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-plot',
    firestore: { rules: readFileSync('../firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 },
  });
});
after(async () => { await env.cleanup(); });

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    // landlords
    await setDoc(doc(db, 'users/111'), { email: 'l1@x.com', cyberId: 'COG-1', tier: 'business', type: 'paid', isPremium: true, storage: true, tokens: 50, passwordHash: 'h' });
    await setDoc(doc(db, 'users/222'), { email: 'l2@x.com', cyberId: 'COG-9', tier: 'free', type: 'free', tokens: 0, firebaseAuthUid: 'authB' });
    await setDoc(doc(db, 'users/111/invoices/i1'), { tenantId: 7, isPaid: false, amount: 1000, localId: 7 });
    await setDoc(doc(db, 'users/222/invoices/i2'), { tenantId: 8, isPaid: false, amount: 2000, localId: 8 });
    await setDoc(doc(db, 'users/222/tenants/t8'), { localId: 8, name: 'T8' });
    // operators
    await setDoc(doc(db, 'agents/agentA'), { uid: 'agentA', pId: 'COG-1', name: 'A' });
    await setDoc(doc(db, 'agents/agentB'), { uid: 'agentB', pId: 'COG-2', name: 'B' });
    await setDoc(doc(db, 'cyber-transactions/CYBER_COG-1_1'), { status: 'pending', phone: '254700000000' });
    await setDoc(doc(db, 'transactions/ref1'), { agentId: '111', userId: '7' });
    await setDoc(doc(db, 'subscriptions/s1'), { x: 1 });
    await setDoc(doc(db, 'desk_agents/agentA'), { name: 'A' });
    await setDoc(doc(db, 'desk_config/main'), { x: 1 });
    await setDoc(doc(db, 'conversions/job1'), { userId: 'agentA', status: 'processing' });
    // multi-user root 900 (agency, enterprise). Members: manager, accountant, caretaker, office admins (nbi, mbs), agents.
    await setDoc(doc(db, 'users/900'), { email: 'ho@x.com', tier: 'enterprise', type: 'paid', isPremium: true, storage: true, tokens: 10, multiUser: true, accountType: 'agency' });
    const mem = (col, uid, role, officeId, extra = {}) => setDoc(doc(db, `${col}/${uid}`), { uid, rootId: '900', role, officeId, status: 'active', permVer: 1, scope: 'office', name: uid, ...extra });
    await mem('pms_staff', 'MGR', 'manager', 'HO');
    await mem('pms_staff', 'ACC', 'accountant', 'HO');
    await mem('pms_staff', 'CARE', 'caretaker', 'HO', { scope: 'assigned' });
    await mem('pms_officers', 'OFA', 'office_admin', 'nbi');
    await mem('pms_officers', 'OFB', 'office_admin', 'mbs');
    await mem('pms_agents', 'AG1', 'agent', 'nbi', { scope: 'assigned' });
    await mem('pms_agents', 'AG2', 'agent', 'nbi', { scope: 'office' });
    await mem('pms_agents', 'AGX', 'agent', 'nbi', { scope: 'office', status: 'removed' });
    const actor = (uid, role, officeId) => ({ uid, role, officeId });
    await setDoc(doc(db, 'users/900/properties/p10'), { name: 'P10', officeId: 'nbi', assignedAgentUids: ['AG1', 'CARE'], agentCommissionRate: 10 });
    await setDoc(doc(db, 'users/900/tenants/t1'), { name: 'T1', propertyId: 10, officeId: 'nbi', assignedAgentUids: ['AG1', 'CARE'], isActive: true });
    await setDoc(doc(db, 'users/900/tenants/t2'), { name: 'T2', propertyId: 11, officeId: 'nbi', assignedAgentUids: [], isActive: true });
    await setDoc(doc(db, 'users/900/tenants/t3'), { name: 'T3', propertyId: 20, officeId: 'mbs', assignedAgentUids: [], isActive: true });
    await setDoc(doc(db, 'users/900/invoices/501'), { propertyId: 10, officeId: 'nbi', assignedAgentUids: ['AG1', 'CARE'], isPaid: false, amount: 5000 });
    await setDoc(doc(db, 'users/900/invoices/502'), { propertyId: 20, officeId: 'mbs', assignedAgentUids: [], isPaid: true, amount: 7000 });
    await setDoc(doc(db, 'users/900/offices/nbi'), { id: 'nbi', name: 'Nairobi', code: 'NBI', adminUid: 'OFA', paystackMode: 'ho' });
    await setDoc(doc(db, 'users/900/offices/mbs'), { id: 'mbs', name: 'Mombasa', code: 'MBS', adminUid: 'OFB', paystackMode: 'ho' });
    await setDoc(doc(db, 'users/900/staffPay/AG1'), { memberUid: 'AG1', officeId: 'nbi', memberRole: 'agent', amount: 30000 });
    await setDoc(doc(db, 'users/900/staffPay/OFA'), { memberUid: 'OFA', officeId: 'nbi', memberRole: 'office_admin', amount: 60000 });
    await setDoc(doc(db, 'users/900/syncConflicts/c1'), { id: 'c1', kind: 'payment_amount', invoiceKey: '10:1:2026-11', propertyId: 10, officeId: 'nbi', status: 'open', first: { actor: actor('AG2', 'agent', 'nbi') }, second: { actor: actor('AG1', 'agent', 'nbi') }, createdAt: 't', nag: { count: 0 } });
    await setDoc(doc(db, 'users/900/notifications/n1'), { toUid: 'OFA', persistent: true, title: 't' });
    await setDoc(doc(db, 'users/900/notifications/n2'), { toUid: 'OFA', persistent: false, title: 't' });
  });
});

const anon = () => env.unauthenticatedContext().firestore();
const as = (uid, claims = {}) => env.authenticatedContext(uid, claims).firestore();

// ---------------------------------------------------------------- users
test('users: anonymous cannot read', async () => { await assertFails(getDoc(doc(anon(), 'users/111'))); });
test('users: stranger cannot read', async () => { await assertFails(getDoc(doc(as('zzz'), 'users/111'))); });
test('users: owner (uid==id) reads', async () => { await assertSucceeds(getDoc(doc(as('111'), 'users/111'))); });
test('users: owner via firebaseAuthUid reads', async () => { await assertSucceeds(getDoc(doc(as('authB'), 'users/222'))); });
test('users: owner via custom claim reads', async () => { await assertSucceeds(getDoc(doc(as('rand', { role: 'landlord', agentId: '111' }), 'users/111'))); });
test('users: operator can read a landlord doc (walk-in flow)', async () => { await assertSucceeds(getDoc(doc(as('agentA'), 'users/222'))); });
test('users: PMS login lookup by own email works', async () => {
  await assertSucceeds(getDocs(query(collection(as('111', { email: 'l1@x.com' }), 'users'), where('email', '==', 'l1@x.com'), limit(1))));
});
test('users: cannot look up someone else by email', async () => {
  await assertFails(getDocs(query(collection(as('111', { email: 'l1@x.com' }), 'users'), where('email', '==', 'l2@x.com'))));
});
test('users: operator asset list by own pId works', async () => {
  await assertSucceeds(getDocs(query(collection(as('agentA'), 'users'), where('cyberId', '==', 'COG-1'), where('type', '==', 'paid'))));
});
test('users: operator cannot list another operator\'s assets or all users', async () => {
  await assertFails(getDocs(query(collection(as('agentA'), 'users'), where('cyberId', '==', 'COG-9'))));
  await assertFails(getDocs(collection(as('agentA'), 'users')));
});
test('users: owner may NOT raise tier / tokens / expiry', async () => {
  const d = doc(as('222'), 'users/222');
  await assertFails(updateDoc(d, { tier: 'enterprise' }));
  await assertFails(updateDoc(d, { tokens: 100000 }));
  await assertFails(updateDoc(d, { isPremium: true }));
  await assertFails(updateDoc(d, { subscriptionExpiry: new Date('2099-01-01') }));
});
test('users: owner CAN downgrade and re-send unchanged values (sync)', async () => {
  const d = doc(as('111'), 'users/111');
  await assertSucceeds(updateDoc(d, { tier: 'free', isPremium: false, storage: false, type: 'free' }));
  await assertSucceeds(setDoc(d, { tier: 'free', tokens: 50, name: 'New name' }, { merge: true }));
});
test('users: client-created doc must start free', async () => {
  await assertSucceeds(setDoc(doc(as('333'), 'users/333'), { email: 'n@x.com', tier: 'free', type: 'free' }));
  await assertFails(setDoc(doc(as('444'), 'users/444'), { email: 'n@x.com', tier: 'enterprise', type: 'paid' }));
  await assertFails(setDoc(doc(as('555'), 'users/555'), { email: 'n@x.com', tokens: 99999 }));
});
test('compliance report orders, allowance and work list are server-only', async () => {
  for (const path of ['complianceReports/aaaaaaaaaaaaaaaa', 'complianceQuota/111_3_2026-11', 'complianceAuto/2026-10_111']) {
    await assertFails(getDoc(doc(as('111'), path)));
    await assertFails(setDoc(doc(as('111'), path), { entitled: true, used: 0 }));
  }
});
test('users: a client can never write a password hash', async () => {
  await assertFails(updateDoc(doc(as('111'), 'users/111'), { passwordHash: 'new-hash' }));
  await assertFails(setDoc(doc(as('111'), 'users/111'), { passwordHash: 'new-hash' }, { merge: true }));
  await assertFails(setDoc(doc(as('333'), 'users/333'), { email: 'n@x.com', tier: 'free', type: 'free', passwordHash: 'h' }));
});
test('users: a client can delete a legacy password hash, and other updates still work while it exists', async () => {
  await assertSucceeds(updateDoc(doc(as('111'), 'users/111'), { name: 'Renamed' }));            // users/111 is seeded with passwordHash
  await assertSucceeds(updateDoc(doc(as('111'), 'users/111'), { passwordHash: deleteField() }));
  await assertSucceeds(updateDoc(doc(as('111'), 'users/111'), { name: 'Renamed again' }));
});
test('users: cannot create/overwrite another person\'s doc, cannot delete', async () => {
  await assertFails(setDoc(doc(as('999'), 'users/888'), { email: 'x@x.com', tier: 'free' }));
  await assertFails(deleteDoc(doc(as('111'), 'users/111')));
});

// ---------------------------------------------------------------- landlord subcollections
test('invoices: landlord writes own; stranger cannot', async () => {
  await assertSucceeds(setDoc(doc(as('111'), 'users/111/invoices/i9'), { amount: 5, isPaid: false }));
  await assertFails(setDoc(doc(as('zzz'), 'users/111/invoices/i9'), { amount: 5 }));
});
test('invoices: operators are READ-ONLY (managing or not): no create, no update, no delete', async () => {
  await assertFails(setDoc(doc(as('agentA'), 'users/111/invoices/i10'), { amount: 5 }));
  await assertFails(setDoc(doc(as('agentB'), 'users/111/invoices/i10'), { amount: 5 }));
  await assertFails(updateDoc(doc(as('agentB'), 'users/222/invoices/i2'), { isPaid: true, amountPaid: 2000, arrears: 0, updatedAt: serverTimestamp() }));
  await assertFails(deleteDoc(doc(as('agentA'), 'users/111/invoices/i1')));
});
test('tenants and properties: operators are READ-ONLY', async () => {
  await assertFails(updateDoc(doc(as('agentB'), 'users/222/tenants/t8'), { lastPaymentDate: serverTimestamp(), lastPaymentAmount: 5, updatedAt: serverTimestamp() }));
  await assertFails(setDoc(doc(as('agentA'), 'users/111/tenants/t99'), { name: 'x' }));
  await assertFails(setDoc(doc(as('agentA'), 'users/111/properties/p99'), { name: 'x' }));
  await assertSucceeds(getDoc(doc(as('agentA'), 'users/111/properties/p99-missing')));
});
test('collection group: signed-in reads tenants/invoices, anonymous does not', async () => {
  await assertSucceeds(getDocs(query(collectionGroup(as('agentA'), 'tenants'), where('localId', '==', 8))));
  await assertSucceeds(getDocs(query(collectionGroup(as('tenantPhoneUid'), 'invoices'), where('tenantId', '==', 7))));
  await assertFails(getDocs(query(collectionGroup(anon(), 'tenants'), where('localId', '==', 8))));
});

// ---------------------------------------------------------------- tenants (accounts)
test('tenants: create own account once, never edit', async () => {
  await assertSucceeds(setDoc(doc(as('tel1'), 'tenants/tel1'), { id: 'tel1', role: 'tenant', idNumber: '123' }));
  await assertFails(setDoc(doc(as('tel1'), 'tenants/other'), { id: 'other', role: 'tenant' }));
  await assertFails(setDoc(doc(as('tel2'), 'tenants/tel2'), { id: 'tel2', role: 'admin' }));
  await env.withSecurityRulesDisabled(async (c) => setDoc(doc(c.firestore(), 'tenants/tel3'), { id: 'tel3', role: 'tenant' }));
  await assertFails(updateDoc(doc(as('tel3'), 'tenants/tel3'), { idNumber: '999' }));
});

// ---------------------------------------------------------------- agents
test('agents: public read + lookup by pId', async () => {
  await assertSucceeds(getDoc(doc(anon(), 'agents/agentA')));
  await assertSucceeds(getDocs(query(collection(anon(), 'agents'), where('pId', '==', 'COG-1'))));
  await assertSucceeds(getDocs(query(collection(as('new'), 'agents'), orderBy('pId', 'desc'), limit(1))));
});
test('agents: signup create own only; no payout fields; never updated by client', async () => {
  await assertSucceeds(setDoc(doc(as('newUid'), 'agents/newUid'), { uid: 'newUid', pId: 'COG-0003', isVerified: true }));
  await assertFails(setDoc(doc(as('x1'), 'agents/someoneElse'), { uid: 'someoneElse', pId: 'COG-0004' }));
  await assertFails(setDoc(doc(as('x2'), 'agents/x2'), { uid: 'x2', paymentInfo: { accountId: 'attacker' } }));
  await assertFails(updateDoc(doc(as('agentA'), 'agents/agentA'), { name: 'changed' }));
});
const goodUpload = () => ({ name: 'Jo', phone: '0700', type: 'Printing', notes: '', files: [{ url: 'u' }], status: 'pending', date: serverTimestamp(), time: '10:00 AM', createdAt: serverTimestamp(), cyberId: 'agentA', cyberName: 'A' });
test('uploads: anonymous customer can create a well-formed request', async () => {
  await assertSucceeds(addDoc(collection(anon(), 'agents/agentA/uploads'), goodUpload()));
});
test('uploads: rejects bad status, extra keys, wrong cyberId; anonymous cannot read', async () => {
  await assertFails(addDoc(collection(anon(), 'agents/agentA/uploads'), { ...goodUpload(), status: 'done' }));
  await assertFails(addDoc(collection(anon(), 'agents/agentA/uploads'), { ...goodUpload(), isAdmin: true }));
  await assertFails(addDoc(collection(anon(), 'agents/agentA/uploads'), { ...goodUpload(), cyberId: 'agentB' }));
  await assertFails(getDocs(collection(anon(), 'agents/agentA/uploads')));
});
test('uploads: only the owning agent reads / updates / deletes', async () => {
  const ref = await addDoc(collection(anon(), 'agents/agentA/uploads'), goodUpload());
  await assertSucceeds(getDocs(collection(as('agentA'), 'agents/agentA/uploads')));
  await assertFails(getDocs(collection(as('agentB'), 'agents/agentA/uploads')));
  await assertSucceeds(updateDoc(doc(as('agentA'), ref.path), { status: 'done' }));
  await assertFails(deleteDoc(doc(as('agentB'), ref.path)));
});
test('agent subcollections: products public read / owner write; income owner read, never client write', async () => {
  await assertSucceeds(setDoc(doc(as('agentA'), 'agents/agentA/products/p1'), { name: 'x' }));
  await assertFails(setDoc(doc(as('agentB'), 'agents/agentA/products/p2'), { name: 'x' }));
  await assertSucceeds(getDocs(collection(anon(), 'agents/agentA/products')));
  await assertFails(setDoc(doc(as('agentA'), 'agents/agentA/cyber-income/i1'), { amount: 1e6 }));
});

// ---------------------------------------------------------------- money / server-only
test('cyber-transactions: payer can get by reference, cannot list or write', async () => {
  await assertSucceeds(getDoc(doc(anon(), 'cyber-transactions/CYBER_COG-1_1')));
  await assertFails(getDocs(collection(anon(), 'cyber-transactions')));
  await assertFails(updateDoc(doc(as('agentA'), 'cyber-transactions/CYBER_COG-1_1'), { status: 'success' }));
});
test('transactions: signed-in read only, nobody writes', async () => {
  await assertFails(getDoc(doc(anon(), 'transactions/ref1')));
  await assertSucceeds(getDoc(doc(as('111'), 'transactions/ref1')));
  await assertFails(updateDoc(doc(as('111'), 'transactions/ref1'), { status: 'success' }));
  await assertFails(setDoc(doc(as('111'), 'transactions/new'), { amount: 1 }));
});
test('server-only collections are closed; unknown collections are closed', async () => {
  await assertFails(getDoc(doc(as('111'), 'subscriptions/s1')));
  await assertFails(setDoc(doc(as('111'), 'platform_revenue/x'), { total: 1 }));
  await assertFails(getDoc(doc(as('111'), 'photographers/p')));
  await assertFails(setDoc(doc(as('111'), 'someOtherAppCollection/x'), { a: 1 }));
});
test('screening and credit ledger collections: no client access at all', async () => {
  for (const path of ['screening/7', 'screening_quick_view/7', 'creditProfiles/x', 'creditOrders/x', 'creditReportRegistry/PYC-AAAA-BBBB-CCCC', 'creditRefundsDue/x', 'creditRate/x']) {
    await assertFails(getDoc(doc(as('111'), path)));
    await assertFails(setDoc(doc(as('111'), path), { sourceUserId: '111', score: 1 }));
    await assertFails(getDoc(doc(anon(), path)));
  }
});
test('conversions: owner only', async () => {
  await assertSucceeds(setDoc(doc(as('agentB'), 'conversions/job2'), { userId: 'agentB', status: 'pending' }));
  await assertFails(setDoc(doc(as('agentB'), 'conversions/job3'), { userId: 'agentA' }));
  await assertSucceeds(getDoc(doc(as('agentA'), 'conversions/job1')));
  await assertFails(getDoc(doc(as('agentB'), 'conversions/job1')));
});
test('plans / forms: public read, nobody writes', async () => {
  await env.withSecurityRulesDisabled(async (c) => { await setDoc(doc(c.firestore(), 'plans/p'), { n: 1 }); });
  await assertSucceeds(getDoc(doc(anon(), 'plans/p')));
  await assertFails(setDoc(doc(as('111'), 'plans/p'), { n: 2 }));
});
test('desk: own desk_agents readable, config closed', async () => {
  await assertSucceeds(getDoc(doc(as('agentA'), 'desk_agents/agentA')));
  await assertFails(getDoc(doc(as('agentB'), 'desk_agents/agentA')));
  await assertFails(getDoc(doc(as('agentA'), 'desk_config/main')));
});

// ---------------------------------------------------------------- property ownerId
test('properties: landlord can create a property and keep updating it', async () => {
  await assertSucceeds(setDoc(doc(as('111'), 'users/111/properties/p1'), { name: 'A', ownerPhone: '+254712345678' }));
});
test('properties: ownerId can be set once, then never changed', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), 'users/111/properties/p2'), { name: 'B' }); });
  await assertSucceeds(updateDoc(doc(as('111'), 'users/111/properties/p2'), { ownerId: 'PYP-0001' }));
  await assertSucceeds(updateDoc(doc(as('111'), 'users/111/properties/p2'), { name: 'B2' }));
  await assertFails(updateDoc(doc(as('111'), 'users/111/properties/p2'), { ownerId: 'PYP-0002' }));
});
test('allocator collections are server-only', async () => {
  await assertFails(getDoc(doc(as('111'), 'counters/propertyOwnerId')));
  await assertFails(setDoc(doc(as('111'), 'propertyOwnerIds/PYP-0001'), { userId: '111' }));
});

// ---------------------------------------------------------------- transcripts
test('transcripts: landlord can write and read their own transcript mirror', async () => {
  await assertSucceeds(setDoc(doc(as('111'), 'users/111/transcripts/p1_2026-10'), { billingMonth: '2026-10', netAmountToLandlord: 1000 }));
  await assertSucceeds(getDoc(doc(as('111'), 'users/111/transcripts/p1_2026-10')));
});
test('transcripts: another landlord cannot write them', async () => {
  await assertFails(setDoc(doc(as('222'), 'users/111/transcripts/p1_2026-10'), { billingMonth: '2026-10' }));
});


// ---------------------------------------------------------------- accounting v2: the agent's own books
const exp = (over = {}) => ({ uid: 'e1', userId: 111, propertyId: null, month: '2026-11', description: 'Office rent', amount: 20000, category: 'office', isRecurring: true, endsMonth: null, notes: '', deleted: false, contentKey: 'k', updatedAt: '2026-11-01T00:00:00.000Z', ...over });
const inc = (over = {}) => ({ uid: 'i1', userId: 111, propertyId: null, month: '2026-11', incomeDate: null, source: 'consulting', description: 'Valuation', amount: 5000, notes: '', deleted: false, contentKey: 'k', updatedAt: '2026-11-01T00:00:00.000Z', ...over });
test('finance: the owner writes and reads their own expense', async () => {
  await assertSucceeds(setDoc(doc(as('111'), 'users/111/businessExpenses/e1'), exp()));
  await assertSucceeds(getDoc(doc(as('111'), 'users/111/businessExpenses/e1')));
});
test('finance: the owner writes and reads their own external income', async () => {
  await assertSucceeds(setDoc(doc(as('111'), 'users/111/externalIncomes/i1'), inc()));
  await assertSucceeds(getDoc(doc(as('111'), 'users/111/externalIncomes/i1')));
});
test('finance: a stranger, another landlord and an operator can neither read nor write them', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), 'users/111/businessExpenses/e1'), exp()); });
  for (const who of [anon(), as('zzz'), as('authB'), as('agentA')]) {
    await assertFails(getDoc(doc(who, 'users/111/businessExpenses/e1')));
    await assertFails(setDoc(doc(who, 'users/111/businessExpenses/e2'), exp({ uid: 'e2' })));
    await assertFails(setDoc(doc(who, 'users/111/externalIncomes/i9'), inc({ uid: 'i9' })));
  }
});
test('finance: there is no hard delete (a deletion is a tombstone)', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), 'users/111/businessExpenses/e1'), exp()); });
  await assertFails(deleteDoc(doc(as('111'), 'users/111/businessExpenses/e1')));
  await assertSucceeds(setDoc(doc(as('111'), 'users/111/businessExpenses/e1'), exp({ deleted: true })));
});
test('finance: bad data is refused (amount, month, category, unknown field, id mismatch)', async () => {
  const w = (data, id = 'e1') => setDoc(doc(as('111'), `users/111/businessExpenses/${id}`), data);
  await assertFails(w(exp({ amount: 0 })));
  await assertFails(w(exp({ amount: -5 })));
  await assertFails(w(exp({ amount: '100' })));
  await assertFails(w(exp({ month: '2026-13' })));
  await assertFails(w(exp({ month: 'Nov 2026' })));
  await assertFails(w(exp({ category: 'gambling' })));
  await assertFails(w(exp({ extra: 1 })));
  await assertFails(w(exp({ uid: 'other' })));
  await assertFails(w(exp({ description: '' })));
  await assertFails(setDoc(doc(as('111'), 'users/111/externalIncomes/i1'), inc({ source: '' })));
});


// ======================================================================= MULTI-USER (contract v1.0.x)
const mem = (uid, pmsRole, officeId, scope = 'office', permVer = 1) => as(uid, { role: 'member', agentId: '900', pmsRole, officeId, scope, permVer });
const AG1 = () => mem('AG1', 'agent', 'nbi', 'assigned');
const AG2 = () => mem('AG2', 'agent', 'nbi', 'office');
const OFA = () => mem('OFA', 'office_admin', 'nbi', 'office');
const OFB = () => mem('OFB', 'office_admin', 'mbs', 'office');
const MGR = () => mem('MGR', 'manager', 'HO', 'account');
const ACC = () => mem('ACC', 'accountant', 'HO', 'account');
const CARE = () => mem('CARE', 'caretaker', 'HO', 'assigned');
const OWNER = () => as('900');
const act = (uid, role, officeId) => ({ uid, role, officeId });
const T = 'users/900';

// ---- reads and scope
test('mu: a member reads the root account doc; a stranger and another office admin of another root do not', async () => {
  await assertSucceeds(getDoc(doc(AG1(), 'users/900')));
  await assertFails(getDoc(doc(as('zzz'), 'users/900')));
  await assertFails(getDoc(doc(as('OFA', { role: 'member', agentId: '111', pmsRole: 'office_admin', officeId: 'nbi', scope: 'office', permVer: 1 }), 'users/900')));
});
test('mu: assigned agent sees only assigned tenants (get and query)', async () => {
  await assertSucceeds(getDoc(doc(AG1(), `${T}/tenants/t1`)));
  await assertFails(getDoc(doc(AG1(), `${T}/tenants/t2`)));
  await assertFails(getDoc(doc(AG1(), `${T}/tenants/t3`)));
  await assertSucceeds(getDocs(query(collection(AG1(), `${T}/tenants`), where('assignedAgentUids', 'array-contains', 'AG1'))));
  await assertFails(getDocs(collection(AG1(), `${T}/tenants`)));
});
test('mu: office-scope agent sees own office only', async () => {
  await assertSucceeds(getDoc(doc(AG2(), `${T}/tenants/t2`)));
  await assertFails(getDoc(doc(AG2(), `${T}/tenants/t3`)));
  await assertSucceeds(getDocs(query(collection(AG2(), `${T}/tenants`), where('officeId', '==', 'nbi'))));
  await assertFails(getDocs(query(collection(AG2(), `${T}/tenants`), where('officeId', '==', 'mbs'))));
});
test('mu: office admin sees own office, not another; manager, accountant and owner see everything', async () => {
  await assertSucceeds(getDoc(doc(OFA(), `${T}/tenants/t1`)));
  await assertFails(getDoc(doc(OFA(), `${T}/tenants/t3`)));
  await assertFails(getDoc(doc(OFB(), `${T}/tenants/t1`)));
  for (const who of [MGR(), ACC(), OWNER()]) {
    await assertSucceeds(getDoc(doc(who, `${T}/tenants/t3`)));
    await assertSucceeds(getDocs(collection(who, `${T}/tenants`)));
  }
});
test('mu: caretaker sees only assigned properties', async () => {
  await assertSucceeds(getDoc(doc(CARE(), `${T}/tenants/t1`)));
  await assertFails(getDoc(doc(CARE(), `${T}/tenants/t2`)));
});
test('mu: members are excluded from the collection-group reads (they would bypass scope)', async () => {
  await assertFails(getDocs(query(collectionGroup(AG1(), 'tenants'), where('propertyId', '==', 10))));
  await assertFails(getDocs(query(collectionGroup(OFA(), 'invoices'), where('propertyId', '==', 10))));
  await assertSucceeds(getDocs(query(collectionGroup(as('tenantPhoneUid'), 'invoices'), where('tenantId', '==', 7))));
});
test('mu: a removed member, a stale permVer and an unknown root all lose access immediately', async () => {
  await assertFails(getDoc(doc(mem('AGX', 'agent', 'nbi'), `${T}/tenants/t2`)));
  await assertFails(getDoc(doc(mem('AG2', 'agent', 'nbi', 'office', 0), `${T}/tenants/t2`)));
  await assertFails(getDoc(doc(as('AG2', { role: 'member', agentId: '777', pmsRole: 'agent', officeId: 'nbi', scope: 'office', permVer: 1 }), `${T}/tenants/t2`)));
});
test('mu: a token claiming a different role than the member doc cannot read staff-only data', async () => {
  // AG1 forges pmsRole=manager in the claim: the member doc lookup uses pms_staff/AG1, which does not exist -> denied
  await assertFails(getDoc(doc(mem('AG1', 'manager', 'HO', 'account'), `${T}/tenants/t3`)));
});

// ---- tenant writes
const stamp = (uid, role, officeId) => ({ createdBy: act(uid, role, officeId), updatedBy: act(uid, role, officeId), rev: 1, updatedAt: 't' });
test('mu: agent creates a tenant in scope with stamps; not without stamps; not outside scope', async () => {
  await assertSucceeds(setDoc(doc(AG1(), `${T}/tenants/t9`), { name: 'N', propertyId: 10, officeId: 'nbi', assignedAgentUids: ['AG1'], isActive: true, ...stamp('AG1', 'agent', 'nbi') }));
  await assertFails(setDoc(doc(AG1(), `${T}/tenants/t10`), { name: 'N', propertyId: 10, officeId: 'nbi', assignedAgentUids: ['AG1'], isActive: true }));
  await assertFails(setDoc(doc(AG1(), `${T}/tenants/t11`), { name: 'N', propertyId: 20, officeId: 'mbs', assignedAgentUids: [], isActive: true, ...stamp('AG1', 'agent', 'nbi') }));
  await assertFails(setDoc(doc(AG1(), `${T}/tenants/t12`), { name: 'N', propertyId: 10, officeId: 'nbi', assignedAgentUids: ['AG1'], isActive: true, ...stamp('MGR', 'manager', 'HO') }));
});
test('mu: agent edits a tenant in scope but cannot delete, re-scope or move the tenant out', async () => {
  await assertSucceeds(updateDoc(doc(AG1(), `${T}/tenants/t1`), { name: 'T1b' }));
  await assertFails(updateDoc(doc(AG1(), `${T}/tenants/t1`), { isActive: false }));
  await assertFails(updateDoc(doc(AG1(), `${T}/tenants/t1`), { officeId: 'mbs' }));
  await assertFails(updateDoc(doc(AG1(), `${T}/tenants/t1`), { assignedAgentUids: [] }));
  await assertFails(deleteDoc(doc(AG1(), `${T}/tenants/t1`)));
  await assertFails(updateDoc(doc(AG1(), `${T}/tenants/t2`), { name: 'x' }));
});
test('mu: caretaker cannot create, edit or delete tenants', async () => {
  await assertFails(updateDoc(doc(CARE(), `${T}/tenants/t1`), { name: 'x' }));
  await assertFails(deleteDoc(doc(CARE(), `${T}/tenants/t1`)));
  await assertFails(setDoc(doc(CARE(), `${T}/tenants/t9`), { name: 'N', officeId: 'HO', assignedAgentUids: ['CARE'], ...stamp('CARE', 'caretaker', 'HO') }));
});
test('mu: office admin deletes tenants only in own office; manager can delete; accountant never writes', async () => {
  await assertSucceeds(deleteDoc(doc(OFA(), `${T}/tenants/t2`)));
  await assertFails(deleteDoc(doc(OFA(), `${T}/tenants/t3`)));
  await assertSucceeds(deleteDoc(doc(MGR(), `${T}/tenants/t3`)));
  await assertFails(updateDoc(doc(ACC(), `${T}/tenants/t1`), { name: 'x' }));
  await assertFails(deleteDoc(doc(ACC(), `${T}/tenants/t1`)));
});

// ---- properties
test('mu: property create/update/delete by role; economic terms only owner and office admin', async () => {
  const pr = (uid, role, off) => ({ name: 'New', officeId: off, assignedAgentUids: [], ...stamp(uid, role, off) });
  await assertFails(setDoc(doc(AG1(), `${T}/properties/p50`), pr('AG1', 'agent', 'nbi')));
  await assertFails(setDoc(doc(CARE(), `${T}/properties/p50`), pr('CARE', 'caretaker', 'HO')));
  await assertSucceeds(setDoc(doc(MGR(), `${T}/properties/p50`), pr('MGR', 'manager', 'HO')));
  await assertSucceeds(setDoc(doc(OFA(), `${T}/properties/p51`), pr('OFA', 'office_admin', 'nbi')));
  await assertFails(setDoc(doc(OFA(), `${T}/properties/p52`), pr('OFA', 'office_admin', 'mbs')));
  await assertSucceeds(updateDoc(doc(AG1(), `${T}/properties/p10`), { notes: 'gate code 1234' }));
  await assertFails(updateDoc(doc(AG1(), `${T}/properties/p10`), { name: 'renamed' }));
  await assertFails(updateDoc(doc(MGR(), `${T}/properties/p10`), { agentCommissionRate: 99 }));
  await assertSucceeds(updateDoc(doc(OFA(), `${T}/properties/p10`), { agentCommissionRate: 12 }));
  await assertFails(updateDoc(doc(OFB(), `${T}/properties/p10`), { name: 'x' }));
  await assertFails(deleteDoc(doc(MGR(), `${T}/properties/p10`)));
  await assertFails(deleteDoc(doc(AG1(), `${T}/properties/p10`)));
  await assertSucceeds(deleteDoc(doc(OFA(), `${T}/properties/p10`)));
});

// ---- payment gate (first come, first served)
const payBatch = (db, { uid, fp, nfp, invoiceId, who, status = 'applied', assigned = ['AG1'], office = 'nbi' }) => {
  const b = writeBatch(db);
  const a = act(who.uid, who.role, office);
  b.set(doc(db, `${T}/paymentKeys/${fp}`), { paymentUid: uid, invoiceKey: '10:1:2026-11', invoiceId, amount: 5000, at: 't', actor: a });
  b.set(doc(db, `${T}/paymentNear/${nfp}`), { fp, paymentUid: uid, amount: 5000, at: 't', actor: a });
  b.set(doc(db, `${T}/invoices/${invoiceId}/payments/${uid}`), { uid, fp, nfp, invoiceId, amount: 5000, status, officeId: office, assignedAgentUids: assigned, createdBy: a, updatedBy: a, rev: 1, updatedAt: 't' });
  return b.commit();
};
test('mu: payment with its key in one batch succeeds; payment alone (gate bypass) fails', async () => {
  await assertSucceeds(payBatch(AG1(), { uid: 'pay1', fp: 'FP1', nfp: 'NF1', invoiceId: 501, who: { uid: 'AG1', role: 'agent' } }));
  await assertFails(setDoc(doc(AG1(), `${T}/invoices/501/payments/pay2`), { uid: 'pay2', fp: 'NOPE', invoiceId: 501, amount: 5000, status: 'applied', officeId: 'nbi', assignedAgentUids: ['AG1'], createdBy: act('AG1', 'agent', 'nbi'), updatedBy: act('AG1', 'agent', 'nbi') }));
  await assertFails(setDoc(doc(AG1(), `${T}/invoices/501/payments/pay3`), { uid: 'pay3', invoiceId: 501, amount: 5000, status: 'applied', officeId: 'nbi', assignedAgentUids: ['AG1'], createdBy: act('AG1', 'agent', 'nbi'), updatedBy: act('AG1', 'agent', 'nbi') }));
});
test('mu: the second writer of the same fingerprint loses (create-only keys)', async () => {
  await assertSucceeds(payBatch(AG1(), { uid: 'pay1', fp: 'FP1', nfp: 'NF1', invoiceId: 501, who: { uid: 'AG1', role: 'agent' } }));
  await assertFails(payBatch(AG2(), { uid: 'pay2', fp: 'FP1', nfp: 'NF1', invoiceId: 501, who: { uid: 'AG2', role: 'agent' }, assigned: [] }));
  // and a near-key squat without a payment is refused
  await assertFails(setDoc(doc(AG2(), `${T}/paymentNear/NF9`), { fp: 'FPX', paymentUid: 'ghost', amount: 1, at: 't', actor: act('AG2', 'agent', 'nbi') }));
  await assertFails(setDoc(doc(AG2(), `${T}/paymentKeys/FP9`), { paymentUid: 'ghost', invoiceKey: 'k', invoiceId: 501, amount: 1, at: 't', actor: act('AG2', 'agent', 'nbi') }));
});
test('mu: caretaker records only a pending payment; accountant and others outside scope cannot record', async () => {
  await assertSucceeds(payBatch(CARE(), { uid: 'payc', fp: 'FPC', nfp: 'NFC', invoiceId: 501, who: { uid: 'CARE', role: 'caretaker' }, status: 'pending_approval', assigned: ['CARE'], office: 'HO' }));
  await assertFails(payBatch(CARE(), { uid: 'payc2', fp: 'FPC2', nfp: 'NFC2', invoiceId: 501, who: { uid: 'CARE', role: 'caretaker' }, status: 'applied', assigned: ['CARE'], office: 'HO' }));
  await assertFails(payBatch(ACC(), { uid: 'paya', fp: 'FPA', nfp: 'NFA', invoiceId: 501, who: { uid: 'ACC', role: 'accountant' }, office: 'HO' }));
  await assertFails(payBatch(OFB(), { uid: 'payb', fp: 'FPB', nfp: 'NFB', invoiceId: 501, who: { uid: 'OFB', role: 'office_admin' }, office: 'nbi' }));
});
test('mu: approving a pending payment changes status only; the amount is immutable', async () => {
  await env.withSecurityRulesDisabled(async (c) => setDoc(doc(c.firestore(), `${T}/invoices/501/payments/payc`), { uid: 'payc', fp: 'FPC', amount: 5000, status: 'pending_approval', officeId: 'nbi', assignedAgentUids: ['CARE'] }));
  await assertSucceeds(updateDoc(doc(OFA(), `${T}/invoices/501/payments/payc`), { status: 'applied', updatedAt: 't', rev: 2 }));
  await assertFails(updateDoc(doc(OFA(), `${T}/invoices/501/payments/payc`), { amount: 9999 }));
  await assertFails(updateDoc(doc(AG1(), `${T}/invoices/501/payments/payc`), { status: 'applied' }));
  await assertFails(deleteDoc(doc(OWNER(), `${T}/invoices/501/payments/payc`)));
});
test('mu: single-user accounts are unchanged (no gate, payments written and deleted as before)', async () => {
  await assertSucceeds(setDoc(doc(as('111'), 'users/111/invoices/i1/payments/p1'), { amount: 100 }));
  await assertSucceeds(deleteDoc(doc(as('111'), 'users/111/invoices/i1/payments/p1')));
});

// ---- invoices
test('mu: paid invoices are never deleted on a multi-user root; unpaid by owner, manager, office admin in office', async () => {
  await assertFails(deleteDoc(doc(OWNER(), `${T}/invoices/502`)));
  await assertFails(deleteDoc(doc(MGR(), `${T}/invoices/502`)));
  await assertFails(deleteDoc(doc(OFB(), `${T}/invoices/502`)));
  await assertFails(deleteDoc(doc(AG1(), `${T}/invoices/501`)));
  await assertFails(deleteDoc(doc(OFB(), `${T}/invoices/501`)));
  await assertSucceeds(deleteDoc(doc(OFA(), `${T}/invoices/501`)));
});
test('mu: nobody un-pays a paid invoice by editing it; agents edit unpaid invoices in scope', async () => {
  await assertFails(updateDoc(doc(OWNER(), `${T}/invoices/502`), { isPaid: false }));
  await assertFails(updateDoc(doc(MGR(), `${T}/invoices/502`), { isPaid: false }));
  await assertSucceeds(updateDoc(doc(AG1(), `${T}/invoices/501`), { amount: 5100 }));
  await assertFails(updateDoc(doc(AG1(), `${T}/invoices/502`), { amount: 1 }));
});
test('mu: invoice creation on a multi-user root needs the invoice-key gate', async () => {
  const db1 = AG1(), db2 = AG2();
  const a = act('AG1', 'agent', 'nbi');
  const inv = { propertyId: 10, officeId: 'nbi', assignedAgentUids: ['AG1'], isPaid: false, amount: 100, invoiceKeyHash: 'H1', createdBy: a, updatedBy: a, rev: 1, updatedAt: 't' };
  await assertFails(setDoc(doc(db1, `${T}/invoices/601`), inv));
  const b = writeBatch(db1);
  b.set(doc(db1, `${T}/invoiceKeys/H1`), { invoiceKey: '10:1:2026-12', invoiceId: 601, total: 100, at: 't', actor: a });
  b.set(doc(db1, `${T}/invoices/601`), inv);
  await assertSucceeds(b.commit());
  const b2 = writeBatch(db2);
  const a2 = act('AG2', 'agent', 'nbi');
  b2.set(doc(db2, `${T}/invoiceKeys/H1`), { invoiceKey: '10:1:2026-12', invoiceId: 602, total: 120, at: 't', actor: a2 });
  b2.set(doc(db2, `${T}/invoices/602`), { ...inv, assignedAgentUids: [], invoiceKeyHash: 'H1', createdBy: a2, updatedBy: a2 });
  await assertFails(b2.commit());
});

// ---- conflicts, audit, notifications
test('mu: conflicts are readable by the raiser, own-office admin, manager, accountant, owner; not by others; never updated by clients', async () => {
  for (const who of [AG1(), OFA(), MGR(), ACC(), OWNER()]) await assertSucceeds(getDoc(doc(who, `${T}/syncConflicts/c1`)));
  for (const who of [AG2(), OFB(), CARE()]) await assertFails(getDoc(doc(who, `${T}/syncConflicts/c1`)));
  await assertFails(updateDoc(doc(OFA(), `${T}/syncConflicts/c1`), { status: 'resolved' }));
  await assertFails(deleteDoc(doc(OWNER(), `${T}/syncConflicts/c1`)));
});
test('mu: a losing writer records a conflict as itself, in its own office', async () => {
  const c = (uid, off) => ({ id: 'c2', kind: 'payment_amount', invoiceKey: 'k', propertyId: 10, officeId: off, status: 'open', first: { actor: act('AG2', 'agent', 'nbi') }, second: { actor: act(uid, 'agent', 'nbi') }, createdAt: 't', nag: { count: 0 } });
  await assertSucceeds(setDoc(doc(AG1(), `${T}/syncConflicts/c2`), c('AG1', 'nbi')));
  await assertFails(setDoc(doc(AG1(), `${T}/syncConflicts/c3`), c('AG2', 'nbi')));
  await assertFails(setDoc(doc(AG1(), `${T}/syncConflicts/c4`), c('AG1', 'mbs')));
});
test('mu: audit is append-only and cannot be forged', async () => {
  const e = (uid, role, off) => ({ at: 't', actor: act(uid, role, off), action: 'tenant.edit', entity: { kind: 'tenant', id: '1' }, summary: 's', officeId: off });
  await assertSucceeds(setDoc(doc(AG1(), `${T}/audit/a1`), e('AG1', 'agent', 'nbi')));
  await assertFails(setDoc(doc(AG1(), `${T}/audit/a2`), e('MGR', 'manager', 'HO')));
  await assertFails(updateDoc(doc(AG1(), `${T}/audit/a1`), { summary: 'edited' }));
  await assertFails(deleteDoc(doc(OWNER(), `${T}/audit/a1`)));
  await assertSucceeds(getDoc(doc(OFA(), `${T}/audit/a1`)));
  await assertFails(getDoc(doc(OFB(), `${T}/audit/a1`)));
  await assertFails(getDoc(doc(AG1(), `${T}/audit/a1`)));
});
test('mu: notifications belong to their person; persistent ones cannot be dismissed', async () => {
  await assertSucceeds(getDoc(doc(OFA(), `${T}/notifications/n1`)));
  await assertFails(getDoc(doc(OFB(), `${T}/notifications/n1`)));
  await assertSucceeds(updateDoc(doc(OFA(), `${T}/notifications/n2`), { readAt: 't' }));
  await assertFails(updateDoc(doc(OFA(), `${T}/notifications/n1`), { readAt: 't' }));
  await assertFails(updateDoc(doc(OFB(), `${T}/notifications/n2`), { readAt: 't' }));
});
test('mu: move-out requests by agents and caretakers; decisions only by Cloud Functions', async () => {
  const r = (uid, role, off) => ({ tenantId: 1, propertyId: 10, officeId: off, status: 'pending', requestedBy: act(uid, role, off), requestedAt: 't', moveOutDate: '2026-12-01' });
  await assertSucceeds(setDoc(doc(AG1(), `${T}/moveOutRequests/m1`), r('AG1', 'agent', 'nbi')));
  await assertSucceeds(setDoc(doc(CARE(), `${T}/moveOutRequests/m2`), r('CARE', 'caretaker', 'HO')));
  await assertFails(setDoc(doc(ACC(), `${T}/moveOutRequests/m3`), r('ACC', 'accountant', 'HO')));
  await assertFails(updateDoc(doc(OFA(), `${T}/moveOutRequests/m1`), { status: 'confirmed' }));
  await assertSucceeds(getDoc(doc(AG1(), `${T}/moveOutRequests/m1`)));
});

// ---- offices, staff pay, member docs
test('mu: staff pay visibility (accountant all, office admin own agents, member own, agents not each other)', async () => {
  await assertSucceeds(getDoc(doc(ACC(), `${T}/staffPay/AG1`)));
  await assertSucceeds(getDoc(doc(OFA(), `${T}/staffPay/AG1`)));
  await assertFails(getDoc(doc(OFB(), `${T}/staffPay/AG1`)));
  await assertSucceeds(getDoc(doc(AG1(), `${T}/staffPay/AG1`)));
  await assertFails(getDoc(doc(AG2(), `${T}/staffPay/AG1`)));
  await assertFails(getDoc(doc(MGR(), `${T}/staffPay/AG1`)));
  await assertSucceeds(getDoc(doc(OFA(), `${T}/staffPay/OFA`)));   // own pay
  await assertFails(getDoc(doc(OFB(), `${T}/staffPay/OFA`)));       // another office admin's pay is not an agent's
  await assertFails(setDoc(doc(OWNER(), `${T}/staffPay/AG1`), { amount: 1 }));
});
test('mu: offices readable by HO roles and own office; never writable by clients', async () => {
  await assertSucceeds(getDoc(doc(MGR(), `${T}/offices/mbs`)));
  await assertSucceeds(getDoc(doc(OFA(), `${T}/offices/nbi`)));
  await assertFails(getDoc(doc(OFA(), `${T}/offices/mbs`)));
  await assertFails(setDoc(doc(OWNER(), `${T}/offices/new`), { id: 'new' }));
  await assertFails(updateDoc(doc(OFA(), `${T}/offices/nbi`), { paystackMode: 'own' }));
});
test('mu: member docs are readable by the person, owner and permitted roles; never writable', async () => {
  await assertSucceeds(getDoc(doc(AG1(), 'pms_agents/AG1')));
  await assertSucceeds(getDoc(doc(OWNER(), 'pms_agents/AG1')));
  await assertSucceeds(getDoc(doc(OFA(), 'pms_agents/AG1')));
  await assertFails(getDoc(doc(OFB(), 'pms_agents/AG1')));
  await assertFails(getDoc(doc(AG2(), 'pms_agents/AG1')));
  await assertSucceeds(getDoc(doc(MGR(), 'pms_staff/CARE')));
  await assertFails(getDoc(doc(MGR(), 'pms_staff/ACC')));
  await assertFails(setDoc(doc(AG1(), 'pms_agents/AG1'), { role: 'manager' }));
  await assertFails(setDoc(doc(OWNER(), 'pms_agents/NEW'), { rootId: '900' }));
  await assertFails(updateDoc(doc(AG1(), 'pms_agents/AG1'), { status: 'active', permVer: 99 }));
});
test('mu: id leases, counters, rollups and fanouts cannot be touched by clients; rollups are readable by scope', async () => {
  await assertFails(setDoc(doc(OWNER(), `${T}/idCounters/property`), { next: 1 }));
  await assertFails(getDoc(doc(OWNER(), `${T}/idLeases/l1`)));
  await env.withSecurityRulesDisabled(async (c) => {
    const adb = c.firestore();
    await setDoc(doc(adb, `${T}/rollups/2026-11/offices/nbi`), { collected: 1 });
    await setDoc(doc(adb, `${T}/rollups/2026-11/agents/AG1`), { officeId: 'nbi', collected: 1 });
  });
  await assertSucceeds(getDoc(doc(OFA(), `${T}/rollups/2026-11/offices/nbi`)));
  await assertFails(getDoc(doc(OFB(), `${T}/rollups/2026-11/offices/nbi`)));
  await assertSucceeds(getDoc(doc(AG1(), `${T}/rollups/2026-11/agents/AG1`)));
  await assertSucceeds(getDoc(doc(OFA(), `${T}/rollups/2026-11/agents/AG1`)));
  await assertFails(getDoc(doc(AG2(), `${T}/rollups/2026-11/agents/AG1`)));
  await assertFails(setDoc(doc(OWNER(), `${T}/rollups/2026-11/offices/nbi`), { collected: 2 }));
});

// ---- books
test('mu: accountant, manager and own-office admin keep the books; agents and caretakers cannot; salary category is valid', async () => {
  const e = (uid, who, off, over = {}) => ({ uid, userId: 900, propertyId: null, month: '2026-11', description: 'Salary AG1', amount: 30000, category: 'salary', isRecurring: false, endsMonth: null, notes: '', deleted: false, officeId: off, createdBy: who, ...over });
  await assertSucceeds(setDoc(doc(ACC(), `${T}/businessExpenses/s1`), e('s1', act('ACC', 'accountant', 'HO'), 'HO')));
  await assertSucceeds(setDoc(doc(OFA(), `${T}/businessExpenses/s2`), e('s2', act('OFA', 'office_admin', 'nbi'), 'nbi')));
  await assertFails(setDoc(doc(OFA(), `${T}/businessExpenses/s3`), e('s3', act('OFA', 'office_admin', 'nbi'), 'mbs')));
  await assertFails(setDoc(doc(AG1(), `${T}/businessExpenses/s4`), e('s4', act('AG1', 'agent', 'nbi'), 'nbi')));
  await assertFails(setDoc(doc(CARE(), `${T}/businessExpenses/s5`), e('s5', act('CARE', 'caretaker', 'HO'), 'HO')));
  await assertFails(setDoc(doc(ACC(), `${T}/businessExpenses/s6`), e('s6', act('MGR', 'manager', 'HO'), 'HO')));   // forged author
  await assertFails(setDoc(doc(ACC(), `${T}/businessExpenses/s7`), e('s7', act('ACC', 'accountant', 'HO'), 'HO', { category: 'gambling' })));
  await assertSucceeds(getDoc(doc(ACC(), `${T}/businessExpenses/s1`)));
  await assertSucceeds(getDoc(doc(OFA(), `${T}/businessExpenses/s2`)));
  await assertFails(getDoc(doc(OFB(), `${T}/businessExpenses/s2`)));
  await assertFails(getDoc(doc(AG1(), `${T}/businessExpenses/s1`)));
});
test('mu: transcripts: accountant, manager and own-office admin; agents not', async () => {
  await env.withSecurityRulesDisabled(async (c) => setDoc(doc(c.firestore(), `${T}/transcripts/p10_2026-10`), { officeId: 'nbi', billingMonth: '2026-10' }));
  await assertSucceeds(getDoc(doc(ACC(), `${T}/transcripts/p10_2026-10`)));
  await assertSucceeds(getDoc(doc(OFA(), `${T}/transcripts/p10_2026-10`)));
  await assertFails(getDoc(doc(OFB(), `${T}/transcripts/p10_2026-10`)));
  await assertFails(getDoc(doc(AG1(), `${T}/transcripts/p10_2026-10`)));
  await assertSucceeds(setDoc(doc(ACC(), `${T}/transcripts/p10_2026-11`), { officeId: 'nbi', billingMonth: '2026-11' }));
  await assertFails(setDoc(doc(AG1(), `${T}/transcripts/p10_2026-12`), { officeId: 'nbi' }));
});

// ---- the root doc is server-owned for multi-user fields
test('mu: the owner cannot grant themselves accounts features from the browser', async () => {
  for (const patch of [{ multiUser: false }, { accountType: 'landlord' }, { entitlements: { maxOffices: 99 } }, { memberCounts: {} }, { hoConfirmedAt: 't' }]) {
    await assertFails(updateDoc(doc(OWNER(), 'users/900'), patch));
  }
  await assertFails(setDoc(doc(as('newguy'), 'users/newguy'), { tier: 'free', type: 'free', accountType: 'agency' }));
  await assertSucceeds(setDoc(doc(as('newguy'), 'users/newguy'), { tier: 'free', type: 'free' }));
});


// ---- journal entries (accounting adjustments, contract 17.5)
test('mu: journal entries: accountant and owner write; others cannot; reads by books roles; tombstone only', async () => {
  const j = (uid, who, off = 'HO', over = {}) => ({ uid, period: '2026-11', officeId: off, account: 'Bank charges', amount: -350, note: 'Paystack settlement fee', createdBy: act(who.uid, who.role, who.off ?? 'HO'), createdAt: 't', deleted: false, ...over });
  await assertSucceeds(setDoc(doc(ACC(), `${T}/journalEntries/j1`), j('j1', { uid: 'ACC', role: 'accountant' })));
  await assertSucceeds(setDoc(doc(OWNER(), `${T}/journalEntries/j2`), j('j2', { uid: '900', role: 'owner' }, 'nbi')));
  await assertFails(setDoc(doc(AG1(), `${T}/journalEntries/j3`), j('j3', { uid: 'AG1', role: 'agent', off: 'nbi' }, 'nbi')));
  await assertFails(setDoc(doc(MGR(), `${T}/journalEntries/j4`), j('j4', { uid: 'MGR', role: 'manager' })));
  await assertFails(setDoc(doc(OFA(), `${T}/journalEntries/j5`), j('j5', { uid: 'OFA', role: 'office_admin', off: 'nbi' }, 'nbi')));
  await assertFails(setDoc(doc(ACC(), `${T}/journalEntries/j6`), j('j6', { uid: 'ACC', role: 'accountant' }, 'HO', { amount: 0 })));
  await assertFails(setDoc(doc(ACC(), `${T}/journalEntries/j7`), j('j7', { uid: 'ACC', role: 'accountant' }, 'HO', { note: 'no' })));
  await assertFails(setDoc(doc(ACC(), `${T}/journalEntries/j8`), j('j8', { uid: 'MGR', role: 'manager' })));   // forged author
  await assertFails(setDoc(doc(ACC(), `${T}/journalEntries/j9`), { ...j('j9', { uid: 'ACC', role: 'accountant' }), extra: 1 }));
  await assertSucceeds(getDoc(doc(MGR(), `${T}/journalEntries/j1`)));
  await assertSucceeds(getDoc(doc(OFA(), `${T}/journalEntries/j2`)));
  await assertFails(getDoc(doc(OFB(), `${T}/journalEntries/j2`)));
  await assertFails(getDoc(doc(AG1(), `${T}/journalEntries/j1`)));
  await assertSucceeds(updateDoc(doc(ACC(), `${T}/journalEntries/j1`), { deleted: true }));
  await assertFails(updateDoc(doc(ACC(), `${T}/journalEntries/j2`), { amount: 1 }));
  await assertFails(deleteDoc(doc(OWNER(), `${T}/journalEntries/j2`)));
});
test('mu: office admin can LIST the books of their office with a provable query', async () => {
  await env.withSecurityRulesDisabled(async (c) => setDoc(doc(c.firestore(), `${T}/businessExpenses/ex1`), { uid: 'ex1', officeId: 'nbi', month: '2026-11', description: 'x', amount: 1, category: 'office', deleted: false }));
  await assertSucceeds(getDocs(query(collection(OFA(), `${T}/businessExpenses`), where('officeId', '==', 'nbi'))));
  await assertFails(getDocs(collection(OFA(), `${T}/businessExpenses`)));
});
