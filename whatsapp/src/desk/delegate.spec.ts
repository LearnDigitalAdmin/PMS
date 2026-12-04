import test from "node:test";
import assert from "node:assert/strict";
import { handleDelegate, fingerprintOf, parsePlanWrite, type ReportsPort, type ClaimResult, type DelegateDeps, type DelegateResponse, type DelegateStore, type Landlord, type ScheduleDoc, type SmsPort } from "./delegate";
import type { NewTenant } from "./tenantRules";

// ---- test doubles (test file only) ----
function world(over: Partial<Landlord> = {}) {
  const landlord: Landlord = { uid: "u1", code: "PYL-0001", name: "Mary Landlord", company: "Mary Rentals", phone: "0700111222", tier: "business", tokens: 100, supportAgents: { "COG-0001": { name: "Desk One" } }, ...over };
  const s = {
    landlord, activeDesks: new Set(["COG-0001", "COG-0002"]),
    tenants: [
      { id: "11111111", propertyId: "1", name: "Ann Wangui", phone: "0711000001", isRestricted: false, isActive: true, unitNumber: "A1", email: "", rentAmount: 1, standingFees: 0, depositAmount: 0, leaseStart: "", leaseEnd: "" },
      { id: "22222222", propertyId: "1", name: "Bob Otieno", phone: "0711000002", isRestricted: false, isActive: true, unitNumber: "A2", email: "", rentAmount: 1, standingFees: 0, depositAmount: 0, leaseStart: "", leaseEnd: "" },
    ],
    invoices: [{ tenantId: "22222222", totalAmount: 1000, amountPaid: 200 }, { tenantId: "11111111", totalAmount: 1000, amountPaid: 1000 }],
    claims: new Map<string, { fp: string; response?: DelegateResponse<unknown> }>(),
    created: [] as NewTenant[], schedules: [] as ScheduleDoc[], audits: [] as string[], sent: [] as string[], smsLog: 0, exports: 0,
    failPhones: new Set<string>(),
  };
  const store: DelegateStore = {
    findLandlord: async (c) => (c === landlord.code ? landlord : null),
    isActiveDesk: async (c) => s.activeDesks.has(c),
    listProperties: async () => [{ id: "1", name: "Sunrise", isRestricted: false }],
    listTenants: async () => [...s.tenants, ...s.created.map((t) => ({ id: String(t.id), propertyId: t.propertyId, name: t.name, phone: t.phone, isRestricted: false, isActive: true, unitNumber: t.unitNumber, email: "", rentAmount: t.rentAmount, standingFees: 0, depositAmount: 0, leaseStart: "", leaseEnd: "" }))],
    listInvoices: async () => s.invoices,
    createTenants: async (_u, ts) => { s.created.push(...ts); return { created: ts.map((t) => String(t.id)), existing: [] }; },
    claimRequest: async (_u, id, fp): Promise<ClaimResult> => {
      const c = s.claims.get(id);
      if (!c) { s.claims.set(id, { fp }); return { state: "claimed" }; }
      if (c.fp !== fp) return { state: "conflict" };
      return c.response ? { state: "replay", response: c.response } : { state: "in_progress" };
    },
    completeRequest: async (_u, id, r) => { s.claims.get(id)!.response = r; },
    releaseRequest: async (_u, id) => { s.claims.delete(id); },
    reserveTokens: async (_u, n) => { if (landlord.tokens < n) return { insufficient: landlord.tokens }; landlord.tokens -= n; return { remaining: landlord.tokens }; },
    refundTokens: async (_u, n) => { landlord.tokens += n; },
    recordSmsSent: async () => { s.smsLog += 1; },
    countActiveSchedules: async () => s.schedules.filter((x) => x.active).length,
    saveSchedule: async (_u, d) => { s.schedules.push(d); },
    putExport: async (_u, name, csv) => { s.exports += 1; s.lastCsv = csv; return { downloadUrl: `https://files.test/${name}`, expiresAt: 1 }; },
    audit: async (e) => { s.audits.push(e.action); },
      findOffice: async () => null, upsertProperty: async () => ({ propertyId: 0, ownerId: "", created: false, units: 0 }), createTenant: async () => ({ tenantId: 0, unitNumber: "" }),
    updateTenant: async () => undefined, deleteTenant: async () => undefined, createInvoice: async () => ({ result: "created" as const }), attachInvoicePdf: async () => "attached" as const,
  } as DelegateStore;
  const sms: SmsPort = {
    normalizePhone: (r) => r.replace(/^0/, "254"),
    validateBody: (r) => (/^[A-Za-z0-9 .,'\-!?():/]*$/.test(r) && r.trim() ? { valid: true } : { valid: false, reason: "Message contains characters that are not allowed (no emojis, symbols, or special characters)." }),
    tokensFor: (m) => Math.max(1, Math.ceil(m.length / 150)),
    send: async (mobile, message) => { if (s.failPhones.has(mobile)) return { success: false, error: "provider said no" }; s.sent.push(`${mobile}|${message}`); return { success: true }; },
  };
  const deps: DelegateDeps = { store, sms, now: () => Date.UTC(2026, 9, 11, 9, 0) };
  return Object.assign(s, { deps, lastCsv: "" });
}
const call = (w: ReturnType<typeof world>, over: Record<string, unknown>) =>
  handleDelegate(w.deps, { action: "entity_info", entityCode: "PYL-0001", agentCode: "COG-0001", requestId: "req-00000001", payload: {}, ...over });
const good = { name: "Jane Wanjiru", id: "33333333", phone: "0712345678", unitNumber: "B1", rentAmount: 9000 };

test("an unauthorised desk is refused on every action", async () => {
  const w = world();
  for (const action of ["entity_info", "validate_records", "commit_records", "send_sms_now", "export_data", "run_report", "compliance_report", "schedule_sms"]) {
    const r = await call(w, { action, agentCode: "COG-0002", payload: { rows: [good], source: "manual", message: "Hi", audience: "all_tenants", kind: "tenants" } });
    assert.deepEqual(r.ok === false && r.error.code, "permission_denied", action);
  }
  assert.equal(w.created.length, 0);
  assert.equal(w.sent.length, 0);
});
test("a connected desk that has been suspended is refused", async () => {
  const w = world(); w.activeDesks.delete("COG-0001");
  const r = await call(w, {});
  assert.ok(!r.ok && r.error.code === "permission_denied");
});
test("COG-0000 is always authorised, even when the landlord has no support agents", async () => {
  const w = world({ supportAgents: {} });
  const r = await call(w, { agentCode: "COG-0000" });
  assert.ok(r.ok);
  assert.deepEqual(r.ok && (r.result as { adminName: string; plan: string; creditsBalance: number; audiences: string[]; reportTypes: string[]; exportKinds: string[] }), {
    displayName: "Mary Rentals", adminName: "Mary Landlord", adminPhone: "0700111222", agentAuthorised: true, plan: "business",
    creditsBalance: 100, audiences: ["all_tenants", "tenants_with_arrears"], reportTypes: [], exportKinds: ["tenants"],
  });
});
test("unknown landlord, malformed requests and unknown actions are rejected cleanly", async () => {
  const w = world();
  assert.ok(!(await call(w, { entityCode: "PYL-9999" })).ok);
  assert.ok(!(await call(w, { entityCode: "nonsense" })).ok);
  assert.ok(!(await call(w, { agentCode: "AGT-1" })).ok);
  assert.ok(!(await call(w, { requestId: "x" })).ok);
  assert.ok(!(await call(w, { action: "drop_tables" })).ok);
  assert.ok(!(await handleDelegate(w.deps, null)).ok);
});
test("run_report stays not_found: the free report path offers nothing, so a compliance report can never be made without a paid ticket", async () => {
  const r = await call(world(), { action: "run_report", payload: { reportType: "x", params: {} } });
  assert.ok(!r.ok && r.error.code === "not_found");
});
test("validate_records returns canonical valid rows and row errors, writes nothing", async () => {
  const w = world();
  const r = await call(w, { action: "validate_records", payload: { rows: [good, { ...good, id: "1" }] } });
  assert.ok(r.ok);
  const res = r.ok ? (r.result as { valid: unknown[]; errors: { row: number; field: string }[] }) : null;
  assert.equal(res?.valid.length, 1);
  assert.deepEqual(res?.errors.map((e) => `${e.row}:${e.field}`), ["2:id"]);
  assert.equal(w.created.length, 0);
});
test("commit_records is idempotent by requestId: a replay creates nothing more and returns the same answer", async () => {
  const w = world();
  const payload = { rows: [good], source: "excel" };
  const a = await call(w, { action: "commit_records", payload });
  const b = await call(w, { action: "commit_records", payload });
  assert.deepEqual(a, b);
  assert.equal(w.created.length, 1);
  assert.deepEqual(a.ok && a.result, { created: 1, skipped: 0, errors: [] });
});
test("reusing a requestId for a different request is refused", async () => {
  const w = world();
  await call(w, { action: "commit_records", payload: { rows: [good], source: "excel" } });
  const r = await call(w, { action: "commit_records", payload: { rows: [{ ...good, id: "44444444" }], source: "excel" } });
  assert.ok(!r.ok && r.error.code === "invalid_argument");
  assert.equal(w.created.length, 1);
});
test("commit_records re-validates: duplicates and invalid rows are skipped and reported", async () => {
  const w = world();
  const r = await call(w, { action: "commit_records", payload: { rows: [good, good, { ...good, id: "55555555", rentAmount: -1 }], source: "manual" } });
  assert.deepEqual(r.ok && r.result, { created: 1, skipped: 2, errors: [{ row: 2, field: "id", reason: "A tenant with this ID already exists" }, { row: 3, field: "rentAmount", reason: "Please enter a valid rent amount" }] });
});
test("send_sms_now dryRun counts recipients and credits without sending or charging", async () => {
  const w = world();
  const r = await call(w, { action: "send_sms_now", payload: { message: "Rent is due", audience: "all_tenants", dryRun: true } });
  assert.deepEqual(r.ok && r.result, { queued: 2, creditsUsed: 2, creditsRemaining: 100 });
  assert.equal(w.sent.length, 0);
  assert.equal(w.landlord.tokens, 100);
});
test("send_sms_now composes like sendPmsSms, deducts tokens, and is idempotent", async () => {
  const w = world();
  const p = { message: "Rent is due", audience: "tenants_with_arrears" };
  const a = await call(w, { action: "send_sms_now", payload: p });
  const b = await call(w, { action: "send_sms_now", payload: p });
  assert.deepEqual(a, b);
  assert.deepEqual(w.sent, ["254711000002|Dear Bob Otieno, Rent is due - Mary Rentals, 0700111222"]);
  assert.deepEqual(a.ok && a.result, { queued: 1, creditsUsed: 1, creditsRemaining: 99 });
  assert.equal(w.landlord.tokens, 99);
  assert.equal(w.smsLog, 1);
});
test("failed sends are refunded; nothing delivered ends as an error that keeps the credits", async () => {
  const w = world();
  w.failPhones.add("254711000001");
  const half = await call(w, { action: "send_sms_now", payload: { message: "Hello all", audience: "all_tenants" } });
  assert.deepEqual(half.ok && half.result, { queued: 1, creditsUsed: 1, creditsRemaining: 99 });
  const w2 = world(); w2.failPhones.add("254711000001"); w2.failPhones.add("254711000002");
  const none = await call(w2, { action: "send_sms_now", payload: { message: "Hello all", audience: "all_tenants" } });
  assert.ok(!none.ok && /No messages could be sent/.test(none.error.message));
  assert.equal(w2.landlord.tokens, 100);
});
test("PMS SMS rules: strict body, credit balance", async () => {
  const w = world({ tokens: 1 });
  const bad = await call(w, { action: "send_sms_now", payload: { message: "Pay now 😀", audience: "all_tenants" } });
  assert.ok(!bad.ok && /not allowed/.test(bad.error.message));
  const poor = await call(w, { action: "send_sms_now", payload: { message: "Hello all", audience: "all_tenants" }, requestId: "req-00000002" });
  assert.ok(!poor.ok && poor.error.message === "Insufficient SMS credits. Required: 2, available: 1.");
  assert.equal(w.sent.length, 0);
});
test("schedule_sms stores one schedule per requestId and quotes the credits per run", async () => {
  const w = world();
  const payload = { name: "Rent reminder", message: "Rent is due on the 5th", audience: "all_tenants", schedule: { kind: "monthly", at: "09:00", days: [3] } };
  const a = await call(w, { action: "schedule_sms", payload });
  const b = await call(w, { action: "schedule_sms", payload });
  assert.deepEqual(a, b);
  assert.deepEqual(a.ok && a.result, { scheduleId: "sch_req-00000001", recipients: 2, creditsPerRun: 2 });
  assert.equal(w.schedules.length, 1);
  assert.equal(w.schedules[0].nextRunAt, Date.UTC(2026, 10, 3, 6, 0));
  assert.equal(w.landlord.tokens, 100);
});
test("export_data builds a CSV of the landlord's tenants and neutralises formulas", async () => {
  const w = world(); w.tenants[0].name = "=cmd|' /C calc'!A0";
  const r = await call(w, { action: "export_data", payload: { kind: "tenants" } });
  assert.ok(r.ok);
  assert.match(w.lastCsv, /^property,id,name,phone/);
  assert.match(w.lastCsv, /'=cmd/);
  assert.equal(w.exports, 1);
  const rep = await call(w, { action: "export_data", payload: { kind: "reports" }, requestId: "req-00000009" });
  assert.ok(!rep.ok && rep.error.code === "not_found");
});
test("fingerprints ignore key order", () => {
  assert.equal(fingerprintOf("a", "PYL-0001", "COG-0001", { x: 1, y: [1, 2] }), fingerprintOf("a", "PYL-0001", "COG-0001", { y: [1, 2], x: 1 }));
});

test("list_tenants: masked phones, arrears in minor units, search and paging; unauthorised desk refused", async () => {
  const w = world();
  const all = await call(w, { action: "list_tenants", payload: { limit: 1 } });
  assert.ok(all.ok);
  const p1 = all.ok ? (all.result as { tenants: { tenantId: string; name: string; phoneMasked: string; rentDueMinor?: number }[]; nextCursor?: string }) : null;
  assert.equal(p1?.tenants.length, 1);
  assert.equal(p1?.tenants[0].name, "Ann Wangui");
  assert.equal(p1?.tenants[0].rentDueMinor, undefined);
  assert.ok(p1?.nextCursor);
  assert.ok(!JSON.stringify(p1).includes("0711000001") && !JSON.stringify(p1).includes("254711000001"), "raw phone must never leave PMS");
  const p2 = await call(w, { action: "list_tenants", payload: { limit: 1, cursor: p1?.nextCursor } });
  const r2 = p2.ok ? (p2.result as { tenants: { tenantId: string; rentDueMinor?: number }[]; nextCursor?: string }) : null;
  assert.equal(r2?.tenants[0].tenantId, "22222222");
  assert.equal(r2?.tenants[0].rentDueMinor, 80000); // KES 800 owed
  assert.equal(r2?.nextCursor, undefined);
  const q = await call(w, { action: "list_tenants", payload: { query: "a2" } });
  assert.ok(q.ok && (q.result as { tenants: unknown[] }).tenants.length === 1);
  const denied = await call(w, { action: "list_tenants", agentCode: "COG-0002" });
  assert.ok(!denied.ok && denied.error.code === "permission_denied");
});
test("list_tenants hides restricted and deactivated tenants", async () => {
  const w = world();
  w.tenants[0].isActive = false;
  const r = await call(w, { action: "list_tenants", payload: {} });
  assert.ok(r.ok);
  assert.deepEqual((r.ok ? (r.result as { tenants: { tenantId: string }[] }).tenants : []).map((t) => t.tenantId), ["22222222"]);
});

// ---- compliance reports (paid desk service; made by PAY's report engine) ----
function reportsWorld() {
  const w = world();
  const calls: Record<string, unknown>[] = [];
  let next: Awaited<ReturnType<ReportsPort["call"]>> = { ok: true, data: { orderId: "abc", state: "ready", url: "https://signed.example/r.pdf", urlExpiresAt: "2026-11-12T08:00:00.000Z", fileName: "mri-working-paper-2026-10-abc.pdf" } };
  w.deps.reports = { call: async (b) => { calls.push(b); return next; } };
  return { w, calls, answer: (r: typeof next) => { next = r; } };
}
test("entity_info offers no free report types, even when the report engine is wired", async () => {
  const { w } = reportsWorld();
  const r = await call(w, { action: "entity_info" });
  assert.ok(r.ok && (r.result as { reportTypes: string[] }).reportTypes.length === 0);
});
test("compliance_report: a dry run lists properties, and previews one property without making anything", async () => {
  const { w, calls, answer } = reportsWorld();
  answer({ ok: true, data: { properties: [{ id: "3", name: "Sunrise" }], ready: false } });
  const list = await call(w, { action: "compliance_report", payload: { dryRun: true } });
  assert.ok(list.ok && (list.result as { reportTypes: string[] }).reportTypes.includes("mri_monthly"));
  answer({ ok: true, data: { ready: true, tenants: 12 } });
  const prev = await call(w, { action: "compliance_report", payload: { dryRun: true, reportType: "mri_monthly", propertyId: "3", month: "2026-10" } });
  assert.ok(prev.ok);
  assert.deepEqual(calls.map((c) => c.action), ["deskPreview", "deskPreview"]);
  assert.equal(w.claims.size, 0);                                            // a dry run is not an effectful request
});
test("compliance_report: generating needs the paid ticket (requestId) and is sent to PAY with the agent and ticket", async () => {
  const { w, calls } = reportsWorld();
  const p = { reportType: "annual_summary", propertyId: "3", month: "2026-10" };
  const noTicket = await call(w, { action: "compliance_report", requestId: "tkt-0000000a", payload: p });
  assert.ok(!noTicket.ok && noTicket.error.code === "invalid_argument"); assert.equal(calls.length, 0);
  const wrong = await call(w, { action: "compliance_report", requestId: "tkt-0000000b", payload: { ...p, ticketId: "tkt-99999999" } });
  assert.ok(!wrong.ok && wrong.error.code === "invalid_argument"); assert.equal(calls.length, 0);
  const done = await call(w, { action: "compliance_report", requestId: "tkt-00000001", payload: { ...p, ticketId: "tkt-00000001" } });
  assert.ok(done.ok);
  assert.deepEqual(done.result, { downloadUrl: "https://signed.example/r.pdf", expiresAt: Date.parse("2026-11-12T08:00:00.000Z"), fileName: "mri-working-paper-2026-10-abc.pdf", orderId: "abc" });
  assert.deepEqual(calls, [{ action: "deskGenerate", uid: "u1", propertyId: "3", month: "2026-10", kind: "annual_summary", ticketId: "tkt-00000001", agentId: "COG-0001" }]);
  const again = await call(w, { action: "compliance_report", requestId: "tkt-00000001", payload: { ...p, ticketId: "tkt-00000001" } });
  assert.deepEqual(again, done); assert.equal(calls.length, 1);                // replayed, not made twice
});
test("compliance_report: bad input and report-engine refusals become desk errors", async () => {
  const { w, answer } = reportsWorld();
  for (const payload of [{ reportType: "everything", propertyId: "3", month: "2026-10" }, { reportType: "mri_monthly", month: "2026-10" }, { reportType: "mri_monthly", propertyId: "3", month: "2026-13" }]) {
    const r = await call(w, { action: "compliance_report", requestId: "tkt-00000002", payload: { ...payload, ticketId: "tkt-00000002" } });
    assert.ok(!r.ok && r.error.code === "invalid_argument");
  }
  answer({ ok: false, error: { code: "CR_NO_DATA", message: "There are no synced tenant or invoice records for this property." } });
  const none = await call(w, { action: "compliance_report", requestId: "tkt-00000003", payload: { dryRun: true, reportType: "mri_monthly", propertyId: "3", month: "2026-10" } });
  assert.ok(!none.ok && none.error.code === "failed_precondition");
  answer({ ok: false, error: { code: "CR_STALE_DATA", message: "This landlord's records were last synced on 2026-11-05 (9 days ago), which is too old for a report. Open Plot Yangu online so it syncs, then try again." } });
  const stale = await call(w, { action: "compliance_report", payload: { dryRun: true, reportType: "mri_monthly", propertyId: "3", month: "2026-10" } });
  assert.ok(!stale.ok && stale.error.code === "failed_precondition" && /too old for a report/.test(stale.error.message));   // the desk agent is told why, and nobody is asked to pay
  w.deps.reports = undefined;
  const off = await call(w, { action: "compliance_report", payload: { dryRun: true } });
  assert.ok(!off.ok && off.error.code === "not_found");
});

test("parsePlanWrite accepts a custom plan with fee cut, price and limits", () => {
  const now = Date.parse("2026-12-04T00:00:00Z");
  const w = parsePlanWrite({ tier: "custom", customPlatformPct: 1.25, customPlanPrice: { monthly: 5000, annual: 50000 }, entitlements: { maxOffices: 5 }, expiry: "2027-01-01" }, now);
  assert.equal(w.customPlatformPct, 1.25); assert.equal(w.entitlements?.maxOffices, 5); assert.ok(String(w.expiry).startsWith("2027-01-01"));
});
test("parsePlanWrite refuses bad fee cuts, missing price, unknown tier, past expiry; non-custom drops custom fields", () => {
  const now = Date.parse("2026-12-04T00:00:00Z");
  const ok = { tier: "custom", customPlatformPct: 1, customPlanPrice: { monthly: 1, annual: 1 } };
  assert.throws(() => parsePlanWrite({ ...ok, customPlatformPct: 5.01 }, now));
  assert.throws(() => parsePlanWrite({ ...ok, customPlatformPct: 1.234 }, now));
  assert.throws(() => parsePlanWrite({ tier: "custom", customPlatformPct: 1 }, now));
  assert.throws(() => parsePlanWrite({ tier: "gold" }, now));
  assert.throws(() => parsePlanWrite({ tier: "pro", expiry: "2020-01-01" }, now));
  assert.deepEqual(parsePlanWrite({ tier: "pro", customPlatformPct: 0.1 }, now), { tier: "pro", expiry: undefined });
});

test("parsePlanWrite is not needed for office/staff relay: names are in the action list and the V2 set", async () => {
  const m = await import("./delegate");
  for (const a of ["create_office", "create_member", "list_offices", "list_members", "get_plan"]) assert.ok((m.DELEGATE_ACTIONS as readonly string[]).includes(a), a);
  assert.ok(m.V2_ACTIONS.has("create_office") && m.V2_ACTIONS.has("create_member"));
});
