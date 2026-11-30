import test from "node:test";
import assert from "node:assert/strict";
import { FakeDb } from "./fakeFirestore.spec";
import { firestoreDelegateStore } from "./delegateStore";
import { handleDelegate, type DelegateDeps, type DelegateStore, type SmsPort, type WriteCtx } from "./delegate";
import { fingerprint, invoiceKeyDocId, invoiceNumber, makeInvoiceKey, nearFingerprint } from "./multiuser";

const NBO = { uid: "COG-0001", role: "desk", officeId: "nbo" };
const ctx = (over: Partial<WriteCtx> = {}): WriteCtx => ({ agentCode: "COG-0001", actor: NBO as WriteCtx["actor"], officeId: "nbo", assignedAgentUids: ["AG1"], officeCode: "NBO", ...over });
const fresh = () => {
  const db = new FakeDb().seed({
    "users/u1": { landlordCode: "PYL-0001", name: "Mary", tier: "enterprise", tokens: 20, accountType: "agency", supportAgents: { "COG-0001": {} } },
    "users/u1/offices/nbo": { id: "nbo", code: "NBO", status: "active", smsTokenPolicy: "shared" }, "users/u1/offices/msa": { id: "msa", code: "MSA", status: "active", smsTokenPolicy: { monthlyCap: 5 } },
    "users/u1/properties/2": { id: 2, name: "Nairobi Court", ownerId: "PYP-0001", officeId: "nbo", assignedAgentUids: ["AG1"], isRestricted: false },
    "users/u1/properties/2/units/2001": { id: 2001, propertyId: 2, unitNumber: "BS-01", status: "vacant", rentAmount: 6000, depositAmount: 6000 },
    "users/u1/properties/2/units/2002": { id: 2002, propertyId: 2, unitNumber: "BS-02", status: "occupied", rentAmount: 6000 },
    "users/u1/properties/2/units/2003": { id: 2003, propertyId: 2, unitNumber: "BS-03", status: "maintenance", rentAmount: 6000 },
    "users/u1/idCounters/property": { next: 120 }, "users/u1/idCounters/invoice": { next: 1111200 },
  });
  const real = firestoreDelegateStore(db.asFirestore());
  const store: DelegateStore = { ...real, audit: async () => undefined };
  return { db, store };
};

test("createTenants (commit_records): every document is Stamped, origin:'desk', office and agents come from its property", async () => {
  const { db, store } = fresh();
  const t = { id: 55555555, propertyId: "2", propertyName: "Nairobi Court", name: "Eve", phone: "254711999001", email: "", unitNumber: "C1", rentAmount: 5000, standingFees: 0, depositAmount: 0, leaseStart: null, leaseEnd: null };
  const out = await store.createTenants("u1", [t, { ...t, id: 66666666, propertyId: "1" }], { agentCode: "COG-0001", actor: { uid: "COG-0001", role: "desk", officeId: "nbo" }, byProperty: { "2": { officeId: "nbo", assignedAgentUids: ["AG1"] } } });
  assert.deepEqual(out.created.sort(), ["55555555", "66666666"]);
  const d = db.read("users/u1/tenants/55555555")!;
  assert.deepEqual([d.origin, d.officeId, d.assignedAgentUids, d.createdBy, d.updatedBy, d.rev, d.deskAgentCode], ["desk", "nbo", ["AG1"], NBO, NBO, 1, "COG-0001"]);
  assert.ok(typeof d.updatedAt === "string");
  assert.deepEqual([db.read("users/u1/tenants/66666666")!.officeId, db.read("users/u1/tenants/66666666")!.assignedAgentUids], ["nbo", []]);   // unknown property: the desk's own office, nobody assigned
  assert.deepEqual((await store.createTenants("u1", [t], { agentCode: "COG-0001", actor: NBO as never, byProperty: {} })).existing, ["55555555"]);   // create-only
});

test("upsertProperty create: id from the shared counter, owner id, stamped property and units (numbered per size), counter advanced", async () => {
  const { db, store } = fresh();
  const out = await store.upsertProperty("u1", { name: "New Plaza", ownerPhone: "254712000111", agentCommissionRate: 8, units: [
    { unitType: "residential", unitSize: "bedsitter", count: 2, rentAmount: 6000, depositAmount: 6000, condition: "new" }, { unitType: "commercial", unitSize: "shop", count: 1, rentAmount: 20000, depositAmount: 0, condition: "maintained" }] }, ctx({ assignedAgentUids: [] }));
  assert.deepEqual([out.propertyId, out.created, out.units, out.ownerId], [120, true, 3, "PYP-0001"]);
  assert.equal(db.read("users/u1/idCounters/property")!.next, 121);
  const p = db.read("users/u1/properties/120")!;
  assert.deepEqual([p.name, p.ownerId, p.maxUnits, p.origin, p.officeId, p.assignedAgentUids, p.createdBy, p.rev, p.agentCommissionRate], ["New Plaza", "PYP-0001", 3, "desk", "nbo", [], NBO, 1, 8]);
  const units = db.list("users/u1/properties/120/units/");
  assert.deepEqual(units.map((u) => db.read(u)!.unitNumber), ["BS-01", "BS-02", "SH-01"]); assert.deepEqual(units, ["users/u1/properties/120/units/120001", "users/u1/properties/120/units/120002", "users/u1/properties/120/units/120003"]);
  assert.deepEqual([db.read(units[0])!.officeId, db.read(units[0])!.createdBy, db.read(units[0])!.status, db.read(units[0])!.origin], ["nbo", NBO, "vacant", "desk"]);
  const next = await store.upsertProperty("u1", { name: "Second", ownerPhone: "254712000111", units: [{ unitType: "residential", unitSize: "studio", count: 1, rentAmount: 1, depositAmount: 0, condition: "new" }] }, ctx());
  assert.equal(next.propertyId, 121); assert.notEqual(next.ownerId, out.ownerId);
});

test("upsertProperty create refuses when the counter is behind an existing id (counters not initialised) and writes nothing", async () => {
  const { db, store } = fresh(); db.seed({ "users/u1/properties/120": { id: 120 } });
  await assert.rejects(store.upsertProperty("u1", { name: "X", ownerPhone: "254712000111", units: [{ unitType: "residential", unitSize: "studio", count: 1, rentAmount: 1, depositAmount: 0, condition: "new" }] }, ctx()), /counters are not initialised/);
  assert.equal(db.read("users/u1/idCounters/property")!.next, 120); assert.equal(db.list("users/u1/properties/").filter((p) => p.split("/").length === 4).length, 2);
});

test("upsertProperty update: absolute values, rev +1, updatedBy = the desk; the office never changes", async () => {
  const { db, store } = fresh();
  await store.upsertProperty("u1", { propertyId: 2, name: "Renamed", agentCommissionRate: 7 }, ctx());
  const p = db.read("users/u1/properties/2")!; assert.deepEqual([p.name, p.agentCommissionRate, p.rev, p.updatedBy, p.officeId, p.assignedAgentUids], ["Renamed", 7, 1, NBO, "nbo", ["AG1"]]);
  await store.upsertProperty("u1", { propertyId: 2, address: "Moi Ave" }, ctx()); assert.equal(db.read("users/u1/properties/2")!.rev, 2);
});

test("createTenant: one transaction takes the unit; occupied, maintenance, foreign units and a reused National ID are refused", async () => {
  const { db, store } = fresh();
  const t = { id: 12345678, propertyId: 2, unitId: 2001, name: "Gus", phone: "254712345678", email: "", standingFees: 0, depositAmount: null, leaseStart: null, leaseEnd: null };
  const out = await store.createTenant("u1", t, ctx());
  assert.deepEqual(out, { tenantId: 12345678, unitNumber: "BS-01" });
  const d = db.read("users/u1/tenants/12345678")!; assert.deepEqual([d.officeId, d.assignedAgentUids, d.createdBy, d.origin, d.rentAmount, d.depositAmount, d.unitId, d.ownerId], ["nbo", ["AG1"], NBO, "desk", 6000, 6000, 2001, "PYP-0001"]);
  assert.deepEqual([db.read("users/u1/properties/2/units/2001")!.status, db.read("users/u1/properties/2/units/2001")!.isOccupied, db.read("users/u1/properties/2/units/2001")!.rev, db.read("users/u1/properties/2/units/2001")!.updatedBy], ["occupied", true, 1, NBO]);
  await assert.rejects(store.createTenant("u1", { ...t, id: 22222222 }, ctx()), /already occupied/);
  await assert.rejects(store.createTenant("u1", { ...t, id: 22222222, unitId: 2002 }, ctx()), /already occupied/);
  await assert.rejects(store.createTenant("u1", { ...t, id: 22222222, unitId: 2003 }, ctx()), /maintenance/);
  await assert.rejects(store.createTenant("u1", { ...t, id: 22222222, unitId: 9999 }, ctx()), /does not belong/);
  await assert.rejects(store.createTenant("u1", { ...t, unitId: 2001 }, ctx()), /already exists/);
  await store.deleteTenant("u1", { id: "12345678", propertyId: "2", unitId: null }, ctx());
  assert.equal(db.read("users/u1/tenants/12345678"), undefined); assert.equal(db.read("users/u1/properties/2/units/2001")!.status, "vacant");
});

const INV = { tenantId: 12345678, propertyId: 2, billingMonth: "2026-11", dueDate: "2026-11-05", rentAmount: 6000, waterAmount: 200, powerAmount: 0, otherCharges: 0, otherChargesDescription: "", totalAmount: 6200, extra: { tenantName: "Gus" } };
test("createInvoice gate: id from the counter, office-coded number, invoiceKeys; the same invoice is a duplicate; another total is HELD as an invoice_amount conflict; the counter is only spent on a created invoice", async () => {
  const { db, store } = fresh();
  const a = await store.createInvoice("u1", INV, ctx());
  assert.deepEqual(a, { result: "created", invoiceId: 1111200, invoiceNumber: "INV-NBO-202611-1111200" });
  const inv = db.read("users/u1/invoices/1111200")!;
  assert.deepEqual([inv.totalAmount, inv.amountPaid, inv.arrears, inv.isPaid, inv.status, inv.officeId, inv.assignedAgentUids, inv.createdBy, inv.origin, inv.ownerId, inv.tenantName], [6200, 0, 6200, false, "unpaid", "nbo", ["AG1"], NBO, "desk", "PYP-0001", "Gus"]);
  const key = db.read(`users/u1/invoiceKeys/${invoiceKeyDocId(makeInvoiceKey(2, 12345678, "2026-11"))}`)!; assert.deepEqual([key.invoiceId, key.total], [1111200, 6200]);
  assert.equal(db.read("users/u1/idCounters/invoice")!.next, 1111201);
  assert.deepEqual(await store.createInvoice("u1", INV, ctx()), { result: "duplicate", invoiceId: 1111200 });
  const c = await store.createInvoice("u1", { ...INV, totalAmount: 6500, rentAmount: 6300 }, ctx());
  assert.equal(c.result, "conflict"); assert.equal(db.read("users/u1/idCounters/invoice")!.next, 1111201); assert.equal(db.read("users/u1/invoices/1111201"), undefined);
  const cf = db.read(`users/u1/syncConflicts/${c.conflictId}`)!; assert.deepEqual([cf.kind, cf.status, cf.officeId, cf.first.amount, cf.second.amount, cf.second.actor], ["invoice_amount", "open", "nbo", 6200, 6500, NBO]);
  assert.equal((await store.createInvoice("u1", { ...INV, totalAmount: 6500, rentAmount: 6300 }, ctx())).conflictId, c.conflictId);   // a retry does not open a second conflict
});

test("createInvoice refuses when the counter is behind an existing invoice id", async () => {
  const { db, store } = fresh(); db.seed({ "users/u1/invoices/1111200": { id: 1111200 } });
  await assert.rejects(store.createInvoice("u1", INV, ctx()), /counters are not initialised/);
});

test("attachInvoicePdf touches only the receipt fields, stamps the desk, and is scoped", async () => {
  const { db, store } = fresh(); await store.createInvoice("u1", INV, ctx());
  assert.equal(await store.attachInvoicePdf("u1", "1111200", { pdfUrl: "https://f.test/a.pdf", pdfStatus: "ready", paymentReference: "R1" }, ["2"], ctx()), "attached");
  const i = db.read("users/u1/invoices/1111200")!; assert.deepEqual([i.pdfUrl, i.pdfStatus, i.paymentReference, i.amountPaid, i.isPaid, i.totalAmount, i.updatedBy, i.rev], ["https://f.test/a.pdf", "ready", "R1", 0, false, 6200, NBO, 2]);
  assert.equal(await store.attachInvoicePdf("u1", "1111200", { pdfUrl: "https://f.test/b.pdf", pdfStatus: "ready" }, ["3"], ctx()), "not_found");
  assert.equal(await store.attachInvoicePdf("u1", "42", { pdfUrl: "https://f.test/b.pdf", pdfStatus: "ready" }, ["2"], ctx()), "not_found");
});

test("reserveTokens: the ROOT pool pays; an office on a monthly cap is held to it, a refused reservation charges nothing, a refund gives the cap back", async () => {
  const { db, store } = fresh(); const month = new Date().toISOString().slice(0, 7);
  assert.deepEqual(await store.reserveTokens("u1", 3, "msa"), { remaining: 17 });
  assert.deepEqual([db.read("users/u1")!.tokens, db.read(`users/u1/offices/msa/smsUsage/${month}`)!.used], [17, 3]);
  assert.deepEqual(await store.reserveTokens("u1", 3, "msa"), { insufficient: 2 });                                   // 5 cap - 3 used
  assert.equal(db.read("users/u1")!.tokens, 17);
  assert.deepEqual(await store.reserveTokens("u1", 2, "msa"), { remaining: 15 });
  assert.deepEqual(await store.reserveTokens("u1", 10, "nbo"), { remaining: 5 });                                      // 'shared': only the pool limits
  assert.deepEqual(await store.reserveTokens("u1", 1), { remaining: 4 });                                              // HO: no office
  assert.deepEqual(await store.reserveTokens("u1", 50), { insufficient: 4 });
  await store.refundTokens("u1", 2, "msa"); assert.deepEqual([db.read("users/u1")!.tokens, db.read(`users/u1/offices/msa/smsUsage/${month}`)!.used], [6, 3]);
});

test("end to end through handleDelegate: create_invoice twice with different requestIds is created once; the second is a duplicate", async () => {
  const { db, store } = fresh();
  db.seed({ "users/u1/tenants/12345678": { id: 12345678, propertyId: 2, name: "Gus", phone: "254712345678", isActive: true, isRestricted: false }, "desk_agents/d1": { agentCode: "COG-0001", status: "active" } });
  const sms: SmsPort = { normalizePhone: (r) => r, validateBody: () => ({ valid: true }), tokensFor: () => 1, send: async () => ({ success: true }) };
  const deps: DelegateDeps = { store, sms, now: () => Date.now() };
  const call = (requestId: string, payload: Record<string, unknown>) => handleDelegate(deps, { action: "create_invoice", apiVersion: 2, entityCode: "PYL-0001", agentCode: "COG-0001", requestId, officeId: "nbo", payload });
  const p = { propertyId: "2", tenantId: "12345678", billingMonth: "2026-11", rentAmount: 6000, waterAmount: 200, total: 1 };
  const r1 = await call("req-aaaaaaaa", p), r2 = await call("req-bbbbbbbb", p), r3 = await call("req-aaaaaaaa", p);
  assert.ok(r1.ok && r2.ok && r3.ok);
  assert.deepEqual([r1.result, r2.result, r3.result].map((r) => (r as { result: string }).result), ["created", "duplicate", "created"]);   // r3 = the idempotent replay of r1
  assert.equal(db.list("users/u1/invoices/").length, 1);
  assert.equal(db.read("users/u1/invoices/1111200")!.createdBy.role, "desk");
});

test("the fingerprints the delegate uses are the contract's (section 14 vector)", () => {
  assert.equal(fingerprint({ rootId: "111", invoiceKey: "7:222:2026-11", amount: 5000, paymentDate: "2026-11-02", method: "mpesa", reference: "QK12ABC" }), "baabf3fd3373ffadf2443857572b63cd923ce787ec24bb2600a40d6d5b7b7068");
  assert.equal(nearFingerprint({ rootId: "1", invoiceKey: "a", paymentDate: "d" }).length, 64);
  assert.equal(invoiceNumber("NBO", "2026-11", 7), "INV-NBO-202611-7"); assert.equal(invoiceNumber(null, "2026-11", 7), "INV-202611-7");
});
