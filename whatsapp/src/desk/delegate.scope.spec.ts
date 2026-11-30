import test from "node:test";
import assert from "node:assert/strict";
import { handleDelegate, runScheduledSend, type DelegateDeps, type DelegateStore, type Landlord, type OfficeRec, type ScheduleDoc, type SmsPort, type WriteCtx, type StampCtx } from "./delegate";
import { assertOwnerCaller } from "./supportAgents";

/** Stateful double: a 3-property agency account (HO, Nairobi office, Mombasa office on a monthly SMS cap) with a tenant in each. */
function world() {
  const landlord: Landlord = { uid: "u1", code: "PYL-0001", name: "Mary", company: "Mary Agency", phone: "0700111222", tier: "enterprise", tokens: 100, supportAgents: { "COG-0001": {} }, accountType: "agency" };
  const offices: Record<string, OfficeRec> = {
    nbo: { id: "nbo", code: "NBO", status: "active", smsTokenPolicy: "shared" }, msa: { id: "msa", code: "MSA", status: "active", smsTokenPolicy: { monthlyCap: 5 } }, old: { id: "old", code: "OLD", status: "closed", smsTokenPolicy: "shared" },
  };
  const t = (id: string, propertyId: string, name: string, phone: string) => ({ id, propertyId, name, phone, isRestricted: false, isActive: true, unitNumber: "A1", email: "", rentAmount: 1, standingFees: 0, depositAmount: 0, leaseStart: "", leaseEnd: "" });
  const s = {
    landlord, offices,
    props: [{ id: "1", name: "HO Plaza", isRestricted: false, officeId: "HO", assignedAgentUids: [] as string[] }, { id: "2", name: "Nairobi Court", isRestricted: false, officeId: "nbo", assignedAgentUids: ["AG1"] },
      { id: "3", name: "Mombasa Villas", isRestricted: false, officeId: "msa", assignedAgentUids: [] as string[] }, { id: "4", name: "Old Place", isRestricted: false, officeId: "old", assignedAgentUids: [] as string[] }],
    tenants: [t("11111111", "1", "Ann Ho", "0711000001"), t("22222222", "2", "Bob Nairobi", "0711000002"), t("33333333", "3", "Cy Mombasa", "0711000003")],
    invoices: [{ tenantId: "22222222", totalAmount: 1000, amountPaid: 0 }],
    claims: new Map<string, { fp: string; response?: unknown }>(), created: [] as Array<{ id: number; propertyId: string }>, stampCtx: [] as StampCtx[], writes: [] as Array<{ op: string; ctx: WriteCtx; arg?: unknown }>,
    sent: [] as string[], reserved: [] as Array<{ n: number; officeId?: string }>, schedules: [] as ScheduleDoc[], audits: [] as Array<Record<string, unknown>>, exportedRows: "",
  };
  const store = {
    findLandlord: async (c: string) => (c === landlord.code ? landlord : null), isActiveDesk: async () => true,
    listProperties: async () => s.props, listTenants: async () => [...s.tenants, ...s.created.map((c) => t(String(c.id), c.propertyId, "New", "0722000000"))], listInvoices: async () => s.invoices,
    findOffice: async (_u: string, id: string) => s.offices[id] ?? null,
    createTenants: async (_u: string, ts: Array<{ id: number; propertyId: string }>, ctx: StampCtx) => { s.stampCtx.push(ctx); s.created.push(...ts.map((x) => ({ id: x.id, propertyId: x.propertyId }))); return { created: ts.map((x) => String(x.id)), existing: [] }; },
    upsertProperty: async (_u: string, p: { propertyId?: number }, ctx: WriteCtx) => { s.writes.push({ op: "upsertProperty", ctx, arg: p }); return { propertyId: p.propertyId ?? 111, ownerId: "PYP-0001", created: p.propertyId === undefined, units: 0 }; },
    createTenant: async (_u: string, x: { id: number }, ctx: WriteCtx) => { s.writes.push({ op: "createTenant", ctx, arg: x }); return { tenantId: x.id, unitNumber: "A1" }; },
    updateTenant: async (_u: string, id: string, patch: unknown, ctx: WriteCtx) => { s.writes.push({ op: "updateTenant", ctx, arg: { id, patch } }); },
    deleteTenant: async (_u: string, x: unknown, ctx: WriteCtx) => { s.writes.push({ op: "deleteTenant", ctx, arg: x }); },
    createInvoice: async (_u: string, x: unknown, ctx: WriteCtx) => { s.writes.push({ op: "createInvoice", ctx, arg: x }); return { result: "created" as const, invoiceId: 1111111, invoiceNumber: "INV-X" }; },
    attachInvoicePdf: async (_u: string, id: string, patch: unknown, allowed: string[], ctx: WriteCtx) => { s.writes.push({ op: "attachInvoicePdf", ctx, arg: { id, patch, allowed } }); return id === "9" ? ("not_found" as const) : ("attached" as const); },
    claimRequest: async (_u: string, id: string, fp: string) => { const c = s.claims.get(id); if (!c) { s.claims.set(id, { fp }); return { state: "claimed" as const }; } if (c.fp !== fp) return { state: "conflict" as const }; return c.response ? { state: "replay" as const, response: c.response } : { state: "in_progress" as const }; },
    completeRequest: async (_u: string, id: string, r: unknown) => { s.claims.get(id)!.response = r; }, releaseRequest: async (_u: string, id: string) => { s.claims.delete(id); },
    reserveTokens: async (_u: string, n: number, officeId?: string) => { s.reserved.push({ n, officeId }); landlord.tokens -= n; return { remaining: landlord.tokens }; }, refundTokens: async () => undefined, recordSmsSent: async () => undefined,
    countActiveSchedules: async () => 0, saveSchedule: async (_u: string, d: ScheduleDoc) => { s.schedules.push(d); },
    putExport: async (_u: string, _n: string, csv: string) => { s.exportedRows = csv; return { downloadUrl: "https://files.test/x", expiresAt: 1 }; },
    audit: async (e: Record<string, unknown>) => { s.audits.push(e); },
  } as unknown as DelegateStore;
  const sms: SmsPort = { normalizePhone: (r) => r.replace(/^0/, "254"), validateBody: (r) => (/^[A-Za-z0-9 .,'\-!?():/]*$/.test(r) && r.trim() ? { valid: true } : { valid: false, reason: "bad" }), tokensFor: () => 1, send: async (m, x) => { s.sent.push(`${m}|${x}`); return { success: true }; } };
  const deps: DelegateDeps = { store, sms, now: () => Date.UTC(2026, 9, 11, 9, 0), reports: { call: async (b) => (b.action === "deskPreview" && !b.propertyId ? { ok: true, data: { properties: [{ id: "1" }, { id: "2" }, { id: "3" }] } } : { ok: true, data: { url: "https://r.test/x.pdf", urlExpiresAt: new Date(Date.UTC(2030, 0, 1)).toISOString(), fileName: "r.pdf", orderId: "o1" } }) } };
  return Object.assign(s, { deps });
}
type W = ReturnType<typeof world>;
let n = 0;
const call = (w: W, over: Record<string, unknown>) => handleDelegate(w.deps, { action: "list_tenants", entityCode: "PYL-0001", agentCode: "COG-0001", requestId: `req-${String(++n).padStart(8, "0")}`, apiVersion: 2, payload: {}, ...over });
const names = (r: Awaited<ReturnType<typeof call>>) => (r.ok ? (r.result as { tenants: Array<{ name: string }> }).tenants.map((x) => x.name).sort() : ["<error>"]);
const code = (r: Awaited<ReturnType<typeof call>>) => (r.ok ? "ok" : r.error.code);

test("without a scope the desk sees head office only; officeId and propertyId narrow to exactly that", async () => {
  const w = world();
  assert.deepEqual(names(await call(w, {})), ["Ann Ho"]);
  assert.deepEqual(names(await call(w, { officeId: "nbo" })), ["Bob Nairobi"]);
  assert.deepEqual(names(await call(w, { officeId: "msa" })), ["Cy Mombasa"]);
  assert.deepEqual(names(await call(w, { propertyId: "3" })), ["Cy Mombasa"]);
  assert.deepEqual(names(await call(w, { propertyId: "2", officeId: "nbo" })), ["Bob Nairobi"]);
});
test("a property outside the requested office, an unknown or closed office, an unknown property: not_found", async () => {
  const w = world();
  for (const scope of [{ propertyId: "2", officeId: "msa" }, { officeId: "nope" }, { officeId: "old" }, { propertyId: "999" }]) assert.equal(code(await call(w, scope)), "not_found", JSON.stringify(scope));
});
test("apiVersion 1 stays as it was: no scope fields allowed, V2 actions refused; a bad apiVersion is invalid", async () => {
  const w = world();
  assert.equal(code(await call(w, { apiVersion: undefined })), "ok");
  assert.equal(code(await call(w, { apiVersion: 1, officeId: "nbo" })), "invalid_argument");
  assert.equal(code(await call(w, { apiVersion: 1, action: "create_invoice", payload: {} })), "invalid_argument");
  assert.equal(code(await call(w, { apiVersion: 3 })), "invalid_argument");
  assert.equal(code(await call(w, { officeId: "bad id!" })), "invalid_argument");
  assert.equal(code(await call(w, { propertyId: "12ab" })), "invalid_argument");
});
test("the scope is part of the request's idempotency fingerprint: the same requestId in another office is refused, not replayed", async () => {
  const w = world(); const row = { id: "44444444", name: "Dee New", phone: "0733000000", unit: "B1", rent: 5000, property: "Nairobi Court" };
  const a = await call(w, { action: "commit_records", requestId: "req-same-0001", officeId: "nbo", payload: { rows: [row], source: "manual" } });
  assert.equal(code(a), "ok");
  assert.equal(code(await call(w, { action: "commit_records", requestId: "req-same-0001", officeId: "msa", payload: { rows: [row], source: "manual" } })), "invalid_argument");
});
test("commit_records: rows can only land in the scoped properties; tenant ids stay unique across the WHOLE account", async () => {
  const w = world();
  const rows = [{ id: "55555555", name: "Eve Nbo", phone: "0711999001", unit: "C1", rent: 5000, property: "Nairobi Court" }, { id: "66666666", name: "Fay Ho", phone: "0711999002", unit: "C2", rent: 5000, property: "HO Plaza" },
    { id: "11111111", name: "Dup Ann", phone: "0711999003", unit: "C3", rent: 5000, property: "Nairobi Court" }];
  const r = await call(w, { action: "commit_records", officeId: "nbo", payload: { rows, source: "excel" } });
  assert.ok(r.ok); const out = r.result as { created: number; errors: Array<{ row: number; field: string }> };
  assert.equal(out.created, 1); assert.deepEqual(w.created.map((c) => c.id), [55555555]);
  assert.deepEqual(out.errors.map((e) => e.row).sort(), [2, 3]);   // the HO row is outside the office; the duplicate National ID exists in HO
});
test("commit_records stamping context: the desk as actor, the property's office and agents", async () => {
  const w = world();
  await call(w, { action: "commit_records", officeId: "nbo", payload: { rows: [{ id: "55555555", name: "Eve Nbo", phone: "0711999001", unit: "C1", rent: 5000, property: "Nairobi Court" }], source: "manual" } });
  const ctx = w.stampCtx[0];
  assert.deepEqual(ctx.actor, { uid: "COG-0001", role: "desk", officeId: "nbo" }); assert.equal(ctx.agentCode, "COG-0001");
  assert.deepEqual(ctx.byProperty["2"], { officeId: "nbo", assignedAgentUids: ["AG1"] });
});
test("SMS: only the scoped tenants are messaged, and the token reservation names the office (so its monthly cap applies)", async () => {
  const w = world();
  assert.ok((await call(w, { action: "send_sms_now", payload: { message: "Hello there", audience: "all_tenants" } })).ok);
  assert.deepEqual(w.sent.map((x) => x.split("|")[0]), ["254711000001"]); assert.equal(w.reserved.at(-1)!.officeId, undefined);
  w.sent.length = 0;
  assert.ok((await call(w, { action: "send_sms_now", officeId: "msa", payload: { message: "Hello there", audience: "all_tenants" } })).ok);
  assert.deepEqual(w.sent.map((x) => x.split("|")[0]), ["254711000003"]); assert.equal(w.reserved.at(-1)!.officeId, "msa");
  const dry = await call(w, { action: "send_sms_now", officeId: "nbo", payload: { message: "Hello there", audience: "all_tenants", dryRun: true } });
  assert.ok(dry.ok && (dry.result as { queued: number }).queued === 1);
});
test("schedule_sms remembers its scope, and every run resolves its audience inside it", async () => {
  const w = world();
  const r = await call(w, { action: "schedule_sms", officeId: "nbo", payload: { name: "Rent reminder", message: "Rent is due", audience: "all_tenants", schedule: { kind: "once", at: "2026-10-20T09:00" } } });
  assert.ok(r.ok, JSON.stringify(r)); const doc = w.schedules[0]; assert.equal(doc.officeId, "nbo"); assert.equal(doc.propertyId, undefined);
  w.sent.length = 0; await runScheduledSend(w.deps, w.landlord, doc);
  assert.deepEqual(w.sent.map((x) => x.split("|")[0]), ["254711000002"]); assert.equal(w.reserved.at(-1)!.officeId, "nbo");
});
test("export_data and compliance_report respect the scope", async () => {
  const w = world();
  await call(w, { action: "export_data", officeId: "nbo", payload: { kind: "tenants" } }); assert.ok(w.exportedRows.includes("Bob Nairobi") && !w.exportedRows.includes("Ann Ho") && !w.exportedRows.includes("Cy Mombasa"));
  const list = await call(w, { action: "compliance_report", officeId: "nbo", payload: { dryRun: true } });
  assert.deepEqual(list.ok && (list.result as { properties: Array<{ id: string }> }).properties.map((p) => p.id), ["2"]);
  assert.equal(code(await call(w, { action: "compliance_report", officeId: "nbo", payload: { dryRun: true, reportType: "mri_monthly", propertyId: "3", month: "2026-09" } })), "not_found");
});
test("V2 writes: update/delete tenant and invoice/receipt only inside the scope, with the desk as actor and the right office", async () => {
  const w = world();
  assert.equal(code(await call(w, { action: "update_tenant", payload: { tenantId: "22222222", updates: { name: "X Y" } } })), "not_found");          // HO scope cannot touch a Nairobi tenant
  assert.equal(code(await call(w, { action: "delete_tenant", payload: { tenantId: "22222222" } })), "not_found");
  assert.ok((await call(w, { action: "update_tenant", officeId: "nbo", payload: { tenantId: "22222222", updates: { name: "Bob N", phone: "0711000009", standingFees: 100 } } })).ok);
  const u = w.writes.find((x) => x.op === "updateTenant")!; assert.deepEqual(u.ctx.actor, { uid: "COG-0001", role: "desk", officeId: "nbo" }); assert.deepEqual(u.ctx.assignedAgentUids, ["AG1"]); assert.deepEqual((u.arg as { patch: unknown }).patch, { name: "Bob N", phone: "254711000009", standingFees: 100 });
  assert.equal(code(await call(w, { action: "update_tenant", officeId: "nbo", payload: { tenantId: "22222222", updates: { phone: "123" } } })), "invalid_argument");
  assert.equal(code(await call(w, { action: "update_tenant", officeId: "nbo", payload: { tenantId: "22222222", updates: { rentAmount: 5 } } })), "invalid_argument");   // not an editable field
  assert.ok((await call(w, { action: "delete_tenant", officeId: "nbo", payload: { tenantId: "22222222" } })).ok);
  const inv = await call(w, { action: "create_invoice", officeId: "nbo", payload: { propertyId: "2", tenantId: "22222222", billingMonth: "2026-11", rentAmount: 10000, waterAmount: 250.5, powerAmount: 100, otherCharges: 50, total: 1, totalAmount: 1 } });
  assert.ok(inv.ok, JSON.stringify(inv)); const iw = w.writes.find((x) => x.op === "createInvoice")!; assert.equal((iw.arg as { totalAmount: number }).totalAmount, 10400.5);   // the server adds it up
  assert.equal(iw.ctx.officeCode, "NBO");
  assert.equal(code(await call(w, { action: "create_invoice", officeId: "nbo", payload: { propertyId: "2", tenantId: "11111111", billingMonth: "2026-11", rentAmount: 1 } })), "not_found");   // tenant of another property
  assert.equal(code(await call(w, { action: "create_invoice", officeId: "nbo", payload: { propertyId: "2", tenantId: "22222222", billingMonth: "2026-13", rentAmount: 1 } })), "invalid_argument");
  assert.equal(code(await call(w, { action: "create_invoice", officeId: "nbo", payload: { propertyId: "2", tenantId: "22222222", billingMonth: "2026-11", rentAmount: 0 } })), "invalid_argument");
  assert.equal(code(await call(w, { action: "create_invoice", payload: { propertyId: "2", tenantId: "22222222", billingMonth: "2026-11", rentAmount: 5 } })), "not_found");   // no scope = HO: property 2 is Nairobi's
  const pdf = await call(w, { action: "attach_invoice_pdf", officeId: "nbo", payload: { invoiceId: "1111111", pdfUrl: "https://f.test/a.pdf", pdfStatus: "ready", paymentReference: "R1", amountPaid: 99999, isPaid: true } });
  assert.ok(pdf.ok); const pw = w.writes.find((x) => x.op === "attachInvoicePdf")!; assert.deepEqual((pw.arg as { patch: unknown }).patch, { pdfUrl: "https://f.test/a.pdf", pdfStatus: "ready", paymentReference: "R1" });   // never money
  assert.deepEqual((pw.arg as { allowed: string[] }).allowed, ["2"]);
  assert.equal(code(await call(w, { action: "attach_invoice_pdf", officeId: "nbo", payload: { invoiceId: "9", pdfUrl: "https://f.test/a.pdf" } })), "not_found");
  assert.equal(code(await call(w, { action: "attach_invoice_pdf", officeId: "nbo", payload: { invoiceId: "1", pdfUrl: "http://insecure" } })), "invalid_argument");
});
test("upsert_property: create needs an owner phone and valid units, lands in the scoped office as the desk; update is scoped and cannot add units", async () => {
  const w = world();
  const units = [{ unitType: "residential", unitSize: "bedsitter", count: 3, rentAmount: 6000, depositAmount: 6000, condition: "new" }];
  assert.equal(code(await call(w, { action: "upsert_property", officeId: "nbo", payload: { name: "New Plaza", units } })), "invalid_argument");                           // owner phone missing
  assert.equal(code(await call(w, { action: "upsert_property", officeId: "nbo", payload: { name: "New Plaza", ownerPhone: "0111", units } })), "invalid_argument");
  assert.equal(code(await call(w, { action: "upsert_property", officeId: "nbo", payload: { name: "New Plaza", ownerPhone: "0712000111", units: [] } })), "invalid_argument");
  assert.equal(code(await call(w, { action: "upsert_property", propertyId: "2", payload: { name: "New Plaza", ownerPhone: "0712000111", units } })), "invalid_argument");  // cannot create inside a property scope
  const r = await call(w, { action: "upsert_property", officeId: "nbo", payload: { name: "New Plaza", ownerPhone: "0712000111", units } });
  assert.ok(r.ok, JSON.stringify(r)); const c = w.writes.find((x) => x.op === "upsertProperty")!; assert.deepEqual(c.ctx.actor, { uid: "COG-0001", role: "desk", officeId: "nbo" }); assert.equal(c.ctx.officeId, "nbo");
  assert.equal((c.arg as { ownerPhone: string }).ownerPhone, "254712000111");
  assert.equal(code(await call(w, { action: "upsert_property", payload: { propertyId: "2", name: "Hijack" } })), "not_found");                                              // HO scope cannot edit Nairobi's
  assert.equal(code(await call(w, { action: "upsert_property", officeId: "nbo", payload: { propertyId: "2", name: "Renamed", units } })), "invalid_argument");
  assert.ok((await call(w, { action: "upsert_property", officeId: "nbo", payload: { propertyId: "2", name: "Renamed", agentCommissionRate: 7.5 } })).ok);
  assert.equal(code(await call(w, { action: "upsert_property", officeId: "nbo", payload: { propertyId: "2", agentCommissionRate: 150 } })), "invalid_argument");
});
test("create_tenant validates the National ID, phone and unit and is scoped to the property", async () => {
  const w = world(); const base = { propertyId: "2", id: 12345678, name: "Gus Tenant", phone: "0712345678", unitId: 2001 };
  assert.ok((await call(w, { action: "create_tenant", officeId: "nbo", payload: base })).ok);
  assert.deepEqual(w.writes.find((x) => x.op === "createTenant")!.ctx.assignedAgentUids, ["AG1"]);
  assert.equal(code(await call(w, { action: "create_tenant", payload: base })), "not_found");
  for (const bad of [{ id: 12 }, { name: "G" }, { phone: "12345" }, { unitId: "x" }, { depositAmount: -1 }, { leaseStart: "11/2026" }]) assert.equal(code(await call(w, { action: "create_tenant", officeId: "nbo", payload: { ...base, ...bad } })), "invalid_argument", JSON.stringify(bad));
});
test("only the account owner edits supportAgents: a member (claim or member doc) is refused, the owner passes", async () => {
  await assert.rejects(assertOwnerCaller({ role: "member", agentId: "root" }, "AG1", async () => false), { code: "permission-denied" });
  await assert.rejects(assertOwnerCaller({}, "AG1", async () => true), { code: "permission-denied" });
  await assertOwnerCaller({ role: "landlord", agentId: "root" }, "root", async () => false);
});
