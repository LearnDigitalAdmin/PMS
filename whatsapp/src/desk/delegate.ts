/**
 * Plot Yangu's side of the desk delegate API (contract: DelegateAction). Desk never writes PMS data itself: it calls this and PMS
 * runs its OWN rules. All Firestore/SMS access goes through the ports below so the rules are unit-testable; the production
 * implementations are in delegateStore.ts and index.ts.
 */
import { createHash } from "node:crypto";
import { DESK_CODE_RE, DESK_TOP_CODE, LANDLORD_CODE_RE } from "./constants";
import { isAudience, selectRecipients, AUDIENCES, type Audience, type InvoiceRec, type Recipient, type TenantRec } from "./audiences";
import { toCsv } from "./csv";
import { listTenantsPage } from "./tenantList";
import { DeskError, type DeskErrorCode } from "./errors";
import { nextRunAt, validateSchedule, type ScheduleSpec } from "./schedule";
import { normaliseDate, toImportRow, validateTenantRows, type ExistingTenant, type ImportError, type ImportRow, type NewTenant, type PropertyRec } from "./tenantRules";
import { firstName } from '../dear';
import { deskActor, HO_OFFICE_ID, type DeskActor } from "./multiuser";
import { MAX_UNITS_PER_PROPERTY, validateUnitSpecs, type UnitSpec } from "./units";

/** apiVersion 1 actions keep working untouched; the V2 actions (multi-user) exist so DESK never writes users/{asset}/... itself. */
export const DELEGATE_ACTIONS = ["entity_info", "validate_records", "commit_records", "schedule_sms", "send_sms_now", "run_report", "export_data", "list_tenants", "compliance_report",
  "upsert_property", "create_tenant", "update_tenant", "delete_tenant", "create_invoice", "attach_invoice_pdf",
  "get_plan", "set_plan", "list_offices", "list_members", "create_office", "create_member"] as const;
export const V2_ACTIONS: ReadonlySet<string> = new Set(["get_plan", "set_plan", "list_offices", "list_members", "create_office", "create_member", "upsert_property", "create_tenant", "update_tenant", "delete_tenant", "create_invoice", "attach_invoice_pdf"]);
export const API_VERSION = 2;
/** Optional on EVERY action (apiVersion 2). Without it the desk acts at HO scope only. */
export interface DeskScope { officeId?: string; propertyId?: string }
export const PLAN_TIERS = ["free", "solo", "business", "pro", "enterprise", "custom"] as const;
export interface PlanState {
  tier: string; expiry: string | null; entitlements: { maxStaff?: number; maxOffices?: number; maxAgents?: number; maxAccountants?: number } | null;
  customPlatformPct: number | null; customPlanPrice: { monthly: number; annual: number } | null; accountType: string | null;
}
export interface PlanWrite { tier: string; expiry?: string | null; entitlements?: PlanState["entitlements"]; customPlatformPct?: number | null; customPlanPrice?: PlanState["customPlanPrice"] }
export interface OfficeSummary { id: string; name: string; code: string; status: string; adminUid: string }
export interface MemberSummary { uid: string; role: string; officeId: string; status: string; name: string; phone: string }
export interface OfficeRec { id: string; code: string; status: string; smsTokenPolicy: "shared" | { monthlyCap: number } }
export type DelegateAction = typeof DELEGATE_ACTIONS[number];
export type DelegateResponse<T> = { ok: true; result: T } | { ok: false; error: { code: string; message: string } };

export const MAX_ROWS = 500;
export const MAX_SMS_RECIPIENTS = 200; // sendPmsSms: "Maximum 200 recipients per send."
export const MAX_ACTIVE_SCHEDULES = 20;
export const EXPORT_KINDS = ["tenants"] as const;
export const EXPORT_TTL_MS = 60 * 60 * 1000;
const REQUEST_ID_RE = /^[A-Za-z0-9_-]{8,128}$/;

export interface Landlord {
  uid: string; code: string; name: string; company: string; phone: string; tier: string; tokens: number;
  supportAgents: Record<string, unknown>;
  accountType?: string;   // 'agency' | 'landlord'
}
export interface ScheduleDoc {
  id: string; name: string; message: string; audience: Audience; memberIds: string[]; schedule: ScheduleSpec;
  active: boolean; nextRunAt: number | null; createdByAgent: string; createdAt: number; runs: number;
  officeId?: string; propertyId?: string;   // the scope the schedule was made in: every run resolves its audience inside it
}
export type ClaimResult = { state: "claimed" } | { state: "replay"; response: DelegateResponse<unknown> } | { state: "conflict" } | { state: "in_progress" };
export interface SmsLogEntry { recipientCount: number; tokensCharged: number; successCount: number; failCount: number; via: string; agentCode?: string; scheduleId?: string }

export interface DelegateStore {
  findLandlord(code: string): Promise<Landlord | null>;
  isActiveDesk(agentCode: string): Promise<boolean>;
  listProperties(uid: string): Promise<PropertyRec[]>;
  listTenants(uid: string): Promise<(TenantRec & { unitNumber: string; email: string; rentAmount: number; standingFees: number; depositAmount: number; leaseStart: string; leaseEnd: string })[]>;
  listInvoices(uid: string): Promise<InvoiceRec[]>;
  /** Create-only: a tenant document that already exists is left untouched and reported back in `existing`. Every document is Stamped (contract 2). */
  createTenants(uid: string, tenants: NewTenant[], ctx: StampCtx): Promise<{ created: string[]; existing: string[] }>;
  findOffice(uid: string, officeId: string): Promise<OfficeRec | null>;
  /** Plan administration (top desk only). Optional so older fakes keep compiling; the actions refuse when missing. */
  getPlan?(uid: string): Promise<PlanState>;
  setPlan?(uid: string, p: PlanWrite): Promise<PlanState>;
  listOffices?(uid: string): Promise<OfficeSummary[]>;
  listMembers?(uid: string): Promise<MemberSummary[]>;
  /** V2: counters-allocated ids, stamped, scoped. Pure Firestore; every rule is decided in delegate.ts before these are called. */
  upsertProperty(uid: string, p: PropertyWrite, ctx: WriteCtx): Promise<{ propertyId: number; ownerId: string; created: boolean; units: number }>;
  createTenant(uid: string, t: TenantWrite, ctx: WriteCtx): Promise<{ tenantId: number; unitNumber: string }>;
  updateTenant(uid: string, tenantId: string, patch: Record<string, unknown>, ctx: WriteCtx): Promise<void>;
  deleteTenant(uid: string, tenant: { id: string; propertyId: string; unitId: string | null }, ctx: WriteCtx): Promise<void>;
  /** Gate: invoiceKeys/{sha(invoiceKey)}. Same total -> duplicate, different -> held in an invoice_amount conflict. */
  createInvoice(uid: string, inv: InvoiceWrite, ctx: WriteCtx): Promise<{ result: "created" | "duplicate" | "conflict"; invoiceId?: number; invoiceNumber?: string; conflictId?: string }>;
  attachInvoicePdf(uid: string, invoiceId: string, patch: { pdfUrl: string; pdfStatus: string; paymentReference?: string }, allowedPropertyIds: string[], ctx: WriteCtx): Promise<"attached" | "not_found">;
  claimRequest(uid: string, requestId: string, fingerprint: string): Promise<ClaimResult>;
  completeRequest(uid: string, requestId: string, response: DelegateResponse<unknown>): Promise<void>;
  releaseRequest(uid: string, requestId: string): Promise<void>;
  /** Atomically deduct `n` tokens when the balance covers them: the balance after, or `insufficient` carrying the balance that was available. */
  reserveTokens(uid: string, n: number, officeId?: string): Promise<{ remaining: number } | { insufficient: number }>;
  refundTokens(uid: string, n: number, officeId?: string): Promise<void>;
  recordSmsSent(uid: string, entry: SmsLogEntry): Promise<void>;
  countActiveSchedules(uid: string): Promise<number>;
  saveSchedule(uid: string, doc: ScheduleDoc): Promise<void>;
  putExport(uid: string, fileName: string, csv: string, ttlMs: number): Promise<{ downloadUrl: string; expiresAt: number }>;
  audit(entry: { action: string; entityKey: string; agentCode: string; requestId: string; meta: Record<string, unknown> }): Promise<void>;
}
/** What the store needs to stamp a desk-written document: who (actor), where (officeId) and who is assigned (denormalised from the property). */
export interface StampCtx { agentCode: string; actor: DeskActor; byProperty: Record<string, { officeId: string; assignedAgentUids: string[] }> }
export interface WriteCtx { agentCode: string; actor: DeskActor; officeId: string; assignedAgentUids: string[]; officeCode: string | null }
export interface PropertyWrite {
  propertyId?: number; name?: string; address?: string; description?: string; image?: string; agentCommissionRate?: number; billingMode?: "full" | "rent_only";
  ownerPhone?: string; units?: UnitSpec[]; companyId?: number | null;
}
export interface TenantWrite {
  id: number; propertyId: number; unitId: number; name: string; phone: string; email: string; standingFees: number; depositAmount: number | null;
  leaseStart: string | null; leaseEnd: string | null;
}
export interface InvoiceWrite {
  tenantId: number; propertyId: number; billingMonth: string; dueDate: string | null; rentAmount: number; waterAmount: number; powerAmount: number; otherCharges: number;
  otherChargesDescription: string; totalAmount: number; extra: Record<string, unknown>;
}
export interface SmsPort {
  normalizePhone(raw: string): string;
  validateBody(raw: string): { valid: boolean; reason?: string };
  tokensFor(fullMessage: string): number;
  send(mobile: string, message: string): Promise<{ success: boolean; error?: string }>;
}
/**
 * Compliance reports are made by PAY's report engine (headless Chromium lives there). This port is the server-to-server call:
 * `deskPreview` checks there is something to report on (before the customer pays), `deskGenerate` makes the PDF once the desk ticket is PAID.
 */
export interface ReportsPort {
  call(body: { action: "deskPreview" | "deskGenerate"; uid: string; propertyId?: string; month?: string; kind?: string; ticketId?: string; agentId?: string }):
    Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; error: { code: string; message: string } }>;
}
/** PAY's pmsDeskAdmin: office and staff creation runs the same code as the owner's own screens. */
export interface AdminPort { call(body: { action: "create_office" | "create_member"; rootId: string; agentCode: string; data: unknown }): Promise<{ ok: true; data: unknown } | { ok: false; error: { code: string; message: string } }> }
export interface DelegateDeps { store: DelegateStore; sms: SmsPort; now: () => number; reports?: ReportsPort; admin?: AdminPort }
export const REPORT_TYPES = ["mri_monthly", "annual_summary"] as const;

const ok = <T>(result: T): DelegateResponse<T> => ({ ok: true, result });
const fail = (code: string, message: string): DelegateResponse<never> => ({ ok: false, error: { code, message } });

/** Deterministic JSON so the same payload always hashes the same. */
export function stableStringify(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${stableStringify((v as Record<string, unknown>)[k])}`).join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}
export const fingerprintOf = (action: string, entityCode: string, agentCode: string, payload: unknown): string =>
  createHash("sha256").update(stableStringify({ action, entityCode, agentCode, payload })).digest("hex");

export const isAuthorised = (landlord: Landlord, agentCode: string): boolean =>
  agentCode === DESK_TOP_CODE || Object.prototype.hasOwnProperty.call(landlord.supportAgents ?? {}, agentCode);

interface Parsed { action: DelegateAction; entityCode: string; agentCode: string; requestId: string; payload: Record<string, unknown>; apiVersion: 1 | 2; scope: DeskScope }
function parseRequest(body: unknown): Parsed {
  const b = body as Record<string, unknown> | null;
  if (!b || typeof b !== "object") throw new DeskError("invalid_argument", "Request body must be a JSON object");
  const action = String(b.action ?? "") as DelegateAction;
  if (!DELEGATE_ACTIONS.includes(action)) throw new DeskError("invalid_argument", `Unknown action "${String(b.action ?? "")}"`);
  const entityCode = String(b.entityCode ?? "").trim().toUpperCase();
  if (!LANDLORD_CODE_RE.test(entityCode)) throw new DeskError("invalid_argument", "entityCode must be a landlord code like PYL-0001");
  const agentCode = String(b.agentCode ?? "").trim().toUpperCase();
  if (agentCode !== DESK_TOP_CODE && !DESK_CODE_RE.test(agentCode)) throw new DeskError("invalid_argument", "agentCode must be a desk code like COG-0001");
  const requestId = String(b.requestId ?? "");
  if (!REQUEST_ID_RE.test(requestId)) throw new DeskError("invalid_argument", "requestId must be 8-128 letters, digits, - or _");
  const payload = b.payload === undefined ? {} : b.payload;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new DeskError("invalid_argument", "payload must be an object");
  const apiVersion = b.apiVersion === undefined || b.apiVersion === null ? 1 : Number(b.apiVersion);
  if (apiVersion !== 1 && apiVersion !== 2) throw new DeskError("invalid_argument", "apiVersion must be 1 or 2");
  const scope: DeskScope = {};
  if (b.officeId !== undefined && b.officeId !== null && b.officeId !== "") {
    if (!/^[A-Za-z0-9_-]{1,60}$/.test(String(b.officeId))) throw new DeskError("invalid_argument", "officeId is not valid");
    scope.officeId = String(b.officeId);
  }
  if (b.propertyId !== undefined && b.propertyId !== null && b.propertyId !== "") {
    if (!/^\d{1,12}$/.test(String(b.propertyId))) throw new DeskError("invalid_argument", "propertyId is not valid");
    scope.propertyId = String(b.propertyId);
  }
  if (apiVersion === 1 && (scope.officeId || scope.propertyId)) throw new DeskError("invalid_argument", "officeId and propertyId need apiVersion 2");
  if (V2_ACTIONS.has(action) && apiVersion !== 2) throw new DeskError("invalid_argument", `Action "${action}" needs apiVersion 2`);
  return { action, entityCode, agentCode, requestId, payload: payload as Record<string, unknown>, apiVersion: apiVersion as 1 | 2, scope };
}

const EFFECTFUL: ReadonlySet<DelegateAction> = new Set(["commit_records", "schedule_sms", "send_sms_now", "export_data", "compliance_report", ...V2_ACTIONS].filter((a) => a !== "get_plan" && a !== "list_offices" && a !== "list_members") as DelegateAction[]);

export async function handleDelegate(deps: DelegateDeps, body: unknown): Promise<DelegateResponse<unknown>> {
  let req: Parsed;
  try { req = parseRequest(body); } catch (e) { return toFailure(e); }
  const { store } = deps;
  try {
    const landlord = await store.findLandlord(req.entityCode);
    if (!landlord) throw new DeskError("not_found", "No Plot Yangu landlord has that code");
    if (!isAuthorised(landlord, req.agentCode)) throw new DeskError("permission_denied", "This desk is not one of the landlord's support agents");
    if (req.agentCode !== DESK_TOP_CODE && !(await store.isActiveDesk(req.agentCode))) throw new DeskError("permission_denied", "This desk is not active");

    const dryRun = (req.action === "send_sms_now" || req.action === "compliance_report") && req.payload.dryRun === true;
    const effectful = EFFECTFUL.has(req.action) && !dryRun;
    if (!effectful) return ok(await run(deps, landlord, req));

    // scope and version are part of what the request MEANS, so they are part of its idempotency fingerprint (v1 requests hash exactly as before)
    const fpPayload = req.apiVersion === 1 ? req.payload : { payload: req.payload, scope: req.scope, apiVersion: req.apiVersion };
    const claim = await store.claimRequest(landlord.uid, req.requestId, fingerprintOf(req.action, req.entityCode, req.agentCode, fpPayload));
    if (claim.state === "replay") return claim.response;
    if (claim.state === "conflict") throw new DeskError("invalid_argument", "This requestId was already used for a different request");
    if (claim.state === "in_progress") throw new DeskError("failed_precondition", "This request is still being processed. Wait and retry with the same requestId");

    let response: DelegateResponse<unknown>;
    try {
      response = ok(await run(deps, landlord, req));
    } catch (e) {
      if (e instanceof DeskError) {
        response = toFailure(e); // deterministic refusal: replayed identically
      } else if (req.action === "send_sms_now") {
        console.error("deskdelegate send_sms_now failed after claim", e);
        response = fail("internal", "The send may have partly completed. Check the landlord's message history before sending again");
      } else {
        console.error(`deskdelegate ${req.action} failed`, e);
        await store.releaseRequest(landlord.uid, req.requestId); // nothing partial to protect: let the same requestId retry
        return fail("internal", "Plot Yangu could not complete the request. Please try again");
      }
    }
    await store.completeRequest(landlord.uid, req.requestId, response);
    return response;
  } catch (e) {
    return toFailure(e);
  }
}

function toFailure(e: unknown): DelegateResponse<never> {
  if (e instanceof DeskError) return fail(e.code, e.message);
  console.error("deskdelegate unexpected error", e);
  return fail("internal", "Plot Yangu could not complete the request. Please try again");
}

interface Scoped { props: PropertyRec[]; allowed: Set<string>; officeId: string; office: OfficeRec | null }
const officeOf = (p: PropertyRec): string => p.officeId || HO_OFFICE_ID;

/**
 * Who the desk is acting for. propertyId -> exactly that property (it must exist, and sit in officeId when both are given);
 * officeId -> that office's properties; neither -> HO properties only (a desk the owner connected sees head office, nothing more).
 */
export async function scopeOf(deps: DelegateDeps, l: Landlord, scope: DeskScope): Promise<Scoped> {
  const all = await deps.store.listProperties(l.uid);
  let office: OfficeRec | null = null;
  if (scope.officeId && scope.officeId !== HO_OFFICE_ID) {
    office = await deps.store.findOffice(l.uid, scope.officeId);
    if (!office || office.status === "closed") throw new DeskError("not_found", "No such office on this account");
  }
  if (scope.propertyId) {
    const p = all.find((x) => x.id === scope.propertyId);
    if (!p || (scope.officeId && officeOf(p) !== scope.officeId)) throw new DeskError("not_found", "That property is not in the requested scope");
    if (!office && officeOf(p) !== HO_OFFICE_ID) office = await deps.store.findOffice(l.uid, officeOf(p));
    return { props: [p], allowed: new Set([p.id]), officeId: officeOf(p), office };
  }
  const officeId = scope.officeId ?? HO_OFFICE_ID;
  const props = all.filter((p) => officeOf(p) === officeId);
  return { props, allowed: new Set(props.map((p) => p.id)), officeId, office };
}
const inScope = <T extends { propertyId: string }>(sc: Scoped, rows: T[]): T[] => rows.filter((r) => sc.allowed.has(String(r.propertyId)));

const PLAN_ACTIONS: ReadonlySet<string> = new Set(["get_plan", "set_plan", "list_offices", "list_members", "create_office", "create_member"]);
const num0 = (v: unknown, max: number, what: string): number | undefined => {
  if (v === undefined || v === null || v === "") return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > max) throw new DeskError("invalid_argument", `${what} must be a whole number from 0 to ${max}`);
  return n;
};
/** Pure: validates a set_plan payload. Custom plans need a price, a fee cut (0-5%, 2 dp) and numbers; expiry is a future date. */
export function parsePlanWrite(payload: Record<string, unknown>, nowMs: number): PlanWrite {
  const tier = String(payload.tier ?? "").trim().toLowerCase();
  if (!(PLAN_TIERS as readonly string[]).includes(tier)) throw new DeskError("invalid_argument", `tier must be one of ${PLAN_TIERS.join(", ")}`);
  let expiry: string | null | undefined;
  if (payload.expiry === null) expiry = null;
  else if (payload.expiry !== undefined) {
    const t = Date.parse(String(payload.expiry));
    if (!Number.isFinite(t)) throw new DeskError("invalid_argument", "expiry must be a date");
    if (t < nowMs - 86_400_000) throw new DeskError("invalid_argument", "expiry is in the past");
    expiry = new Date(t).toISOString();
  }
  if (tier !== "custom") return { tier, expiry };
  const pct = Number(payload.customPlatformPct);
  if (!Number.isFinite(pct) || pct < 0 || pct > 5 || Math.round(pct * 100) !== pct * 100) throw new DeskError("invalid_argument", "customPlatformPct must be 0 to 5 with at most 2 decimals");
  const pr = (payload.customPlanPrice ?? {}) as Record<string, unknown>;
  const monthly = Number(pr.monthly), annual = Number(pr.annual);
  if (!(monthly > 0 && annual > 0) || monthly > 10_000_000 || annual > 10_000_000) throw new DeskError("invalid_argument", "customPlanPrice needs monthly and annual KES amounts");
  const e = (payload.entitlements ?? {}) as Record<string, unknown>;
  const entitlements = { maxStaff: num0(e.maxStaff, 1000, "maxStaff"), maxOffices: num0(e.maxOffices, 100, "maxOffices"), maxAgents: num0(e.maxAgents, 5000, "maxAgents"), maxAccountants: num0(e.maxAccountants, 500, "maxAccountants") };
  return { tier, expiry, customPlatformPct: pct, customPlanPrice: { monthly: Math.round(monthly * 100) / 100, annual: Math.round(annual * 100) / 100 }, entitlements };
}

async function run(deps: DelegateDeps, l: Landlord, req: Parsed): Promise<unknown> {
  const { store } = deps;
  const entityKey = `pms:${l.code}`;
  const audit = (action: string, meta: Record<string, unknown>) =>
    store.audit({ action: `pms.delegate.${action}`, entityKey, agentCode: req.agentCode, requestId: req.requestId, meta: { ...meta, ...(req.scope.officeId ? { officeId: req.scope.officeId } : {}), ...(req.scope.propertyId ? { propertyId: req.scope.propertyId } : {}) } });
  const sc = (req.action === "entity_info" || PLAN_ACTIONS.has(req.action)) ? null : await scopeOf(deps, l, req.scope);
  const wctx = (prop?: PropertyRec | null): WriteCtx => {
    const officeId = prop ? officeOf(prop) : sc!.officeId;
    return { agentCode: req.agentCode, actor: deskActor(req.agentCode, officeId), officeId, assignedAgentUids: prop?.assignedAgentUids ?? [], officeCode: sc!.office?.code ?? null };
  };

  switch (req.action) {
    case "entity_info": {
      const out = {
        displayName: l.company || l.name || l.code, adminName: l.name, adminPhone: l.phone, agentAuthorised: true, plan: l.tier,
        creditsBalance: l.tokens, audiences: [...AUDIENCES] as string[],
        reportTypes: [] as string[], // the free report path stays empty: compliance reports are PAID desk tickets (action compliance_report)
        exportKinds: [...EXPORT_KINDS] as string[],
      };
      await audit("entity_info", {});
      return out;
    }

    case "get_plan": case "list_offices": case "list_members": {
      const fn = req.action === "get_plan" ? deps.store.getPlan : req.action === "list_offices" ? deps.store.listOffices : deps.store.listMembers;
      if (!fn) throw new DeskError("failed_precondition", "Not available");
      const r = await (fn as (uid: string) => Promise<unknown>).call(deps.store, l.uid);
      return req.action === "get_plan" ? r : { items: r };
    }
    case "create_office": case "create_member": {
      if (!deps.admin) throw new DeskError("failed_precondition", "Office and staff setup is not available");
      const r = await deps.admin.call({ action: req.action, rootId: l.uid, agentCode: req.agentCode, data: req.payload });
      if (!r.ok) {
        const c = r.error.code;
        throw new DeskError(c === "permission-denied" ? "permission_denied" : c === "not-found" ? "not_found" : c === "invalid-argument" ? "invalid_argument" : "failed_precondition", r.error.message);
      }
      await audit(req.action, { rootId: l.uid });
      return r.data;
    }
    case "set_plan": {
      if (req.agentCode !== DESK_TOP_CODE) throw new DeskError("permission_denied", "Only the top desk can change a plan");
      if (!deps.store.setPlan) throw new DeskError("failed_precondition", "Not available");
      const w = parsePlanWrite(req.payload, deps.now());
      const before = deps.store.getPlan ? await deps.store.getPlan(l.uid) : null;
      const after = await deps.store.setPlan(l.uid, w);
      await audit("set_plan", { from: before ? { tier: before.tier, expiry: before.expiry } : null, to: { tier: after.tier, expiry: after.expiry, pct: after.customPlatformPct } });
      return after;
    }

    case "validate_records": {
      const rows = rowsOf(req.payload);
      const { valid, errors } = validateTenantRows(rows, await tenantContext(store, l, sc!));
      await audit("validate_records", { rows: rows.length, valid: valid.length, errors: errors.length });
      return { valid: valid.map((v) => toImportRow(v.tenant)), errors };
    }

    case "commit_records": {
      const rows = rowsOf(req.payload);
      const source = req.payload.source;
      if (source !== "excel" && source !== "manual") throw new DeskError("invalid_argument", 'payload.source must be "excel" or "manual"');
      // Never trust an earlier validation: re-validate against the landlord's current data, then create.
      const { valid, errors } = validateTenantRows(rows, await tenantContext(store, l, sc!));
      const byProperty: StampCtx["byProperty"] = {};
      for (const p of sc!.props) byProperty[p.id] = { officeId: officeOf(p), assignedAgentUids: p.assignedAgentUids ?? [] };
      const { created, existing } = valid.length > 0 ? await store.createTenants(l.uid, valid.map((v) => v.tenant), { agentCode: req.agentCode, actor: deskActor(req.agentCode, sc!.officeId), byProperty }) : { created: [], existing: [] as string[] };
      const lost = new Set(existing);
      const raceErrors: ImportError[] = valid.filter((v) => lost.has(String(v.tenant.id))).map((v) => ({ row: v.index + 1, field: "id", reason: "A tenant with this ID already exists" }));
      const allErrors = [...errors, ...raceErrors].sort((a, b) => a.row - b.row);
      const result = { created: created.length, skipped: rows.length - created.length, errors: allErrors };
      await audit("commit_records", { source, rows: rows.length, created: created.length, errors: allErrors.length });
      return result;
    }

    case "send_sms_now": {
      const p = smsPayload(req.payload);
      const plan = await planSend(deps, l, p.message, p.audience, p.memberIds, req.scope);
      if (p.dryRun) {
        await audit("send_sms_now.dry_run", { audience: p.audience, recipients: plan.items.length, credits: plan.totalTokens });
        return { queued: plan.items.length, creditsUsed: plan.totalTokens, creditsRemaining: l.tokens };
      }
      const out = await sendPlan(deps, l, plan, { via: "desk", agentCode: req.agentCode, officeId: sc!.office ? sc!.officeId : undefined });
      await audit("send_sms_now", { audience: p.audience, recipients: plan.items.length, queued: out.queued, credits: out.creditsUsed });
      return out;
    }

    case "schedule_sms": {
      const name = String(req.payload.name ?? "").trim();
      if (name.length < 1 || name.length > 60) throw new DeskError("invalid_argument", "Schedule name must be 1-60 characters");
      const message = String(req.payload.message ?? "");
      const audience = req.payload.audience;
      if (!isAudience(audience)) throw new DeskError("invalid_argument", `Audience must be one of: ${AUDIENCES.join(", ")}`);
      const memberIds = idList(req.payload.memberIds);
      const now = deps.now();
      const spec = validateSchedule(req.payload.schedule, now);
      const plan = await planSend(deps, l, message, audience, memberIds, req.scope);
      if ((await store.countActiveSchedules(l.uid)) >= MAX_ACTIVE_SCHEDULES) {
        throw new DeskError("failed_precondition", `This landlord already has ${MAX_ACTIVE_SCHEDULES} active schedules. Remove one first`);
      }
      const scheduleId = `sch_${req.requestId}`; // deterministic: a retried request can never create a second schedule
      await store.saveSchedule(l.uid, {
        id: scheduleId, name, message: message.trim(), audience, memberIds, schedule: spec, active: true,
        nextRunAt: nextRunAt(spec, now), createdByAgent: req.agentCode, createdAt: now, runs: 0,
        ...(req.scope.officeId ? { officeId: req.scope.officeId } : {}), ...(req.scope.propertyId ? { propertyId: req.scope.propertyId } : {}),
      });
      await audit("schedule_sms", { scheduleId, audience, kind: spec.kind, recipients: plan.items.length, creditsPerRun: plan.totalTokens });
      return { scheduleId, recipients: plan.items.length, creditsPerRun: plan.totalTokens };
    }

    case "export_data": {
      const kind = String(req.payload.kind ?? "");
      if (kind === "reports") throw new DeskError("not_found", "Plot Yangu has no server-side report engine, so there is nothing to export for reports");
      if (!(EXPORT_KINDS as readonly string[]).includes(kind)) throw new DeskError("invalid_argument", `Export kind must be one of: ${EXPORT_KINDS.join(", ")}`);
      const props = sc!.props;
      const tenants = inScope(sc!, await store.listTenants(l.uid));
      const names = new Map(props.map((p) => [p.id, p.name]));
      const live = tenants.filter((t) => !t.isRestricted && !props.find((p) => p.id === t.propertyId)?.isRestricted);
      const csv = toCsv(
        ["property", "id", "name", "phone", "email", "unit", "rent", "standing_fees", "deposit", "lease_start", "lease_end"],
        live.map((t) => [names.get(t.propertyId) ?? t.propertyId, t.id, t.name, t.phone, t.email, t.unitNumber, t.rentAmount, t.standingFees, t.depositAmount, t.leaseStart, t.leaseEnd]),
      );
      const file = await store.putExport(l.uid, `${l.code}-tenants-${req.requestId}.csv`, csv, EXPORT_TTL_MS);
      await audit("export_data", { kind, rows: live.length });
      return file;
    }

    case "list_tenants": {
      const props = sc!.props;
      const [allTenants, invoices] = await Promise.all([store.listTenants(l.uid), store.listInvoices(l.uid)]);
      const tenants = inScope(sc!, allTenants);
      const restricted = new Set(props.filter((x) => x.isRestricted).map((x) => x.id));
      const page = listTenantsPage(req.payload, tenants, invoices, restricted, (raw) => deps.sms.normalizePhone(raw));
      await audit("list_tenants", { returned: page.tenants.length, searched: typeof req.payload.query === "string" && req.payload.query.trim() !== "", paged: Boolean(req.payload.cursor) });
      return page;
    }

    // ---- apiVersion 2: the writes DESK used to make straight into users/{asset}/... ----------------------------------------------------
    case "upsert_property": {
      const p = req.payload;
      const hasId = p.propertyId !== undefined && p.propertyId !== null && p.propertyId !== "";
      const text = (v: unknown, max: number): string => String(v ?? "").trim().slice(0, max);
      const num = (v: unknown, field: string, min = 0, max = Number.MAX_SAFE_INTEGER): number => {
        const n = Number(v); if (!Number.isFinite(n) || n < min || n > max) throw new DeskError("invalid_argument", `${field} is not valid`); return n;
      };
      const patch: PropertyWrite = {};
      if (p.name !== undefined) { const n = text(p.name, 80); if (n.length < 1) throw new DeskError("invalid_argument", "name is required"); patch.name = n; }
      if (p.address !== undefined) patch.address = text(p.address, 200);
      if (p.description !== undefined) patch.description = text(p.description, 500);
      if (p.image !== undefined) patch.image = text(p.image, 500);
      if (p.agentCommissionRate !== undefined) patch.agentCommissionRate = num(p.agentCommissionRate, "agentCommissionRate", 0, 100);
      if (p.billingMode !== undefined) patch.billingMode = p.billingMode === "rent_only" ? "rent_only" : "full";
      if (p.ownerPhone !== undefined) {
        const phone = deps.sms.normalizePhone(String(p.ownerPhone));
        if (!/^254[17]\d{8}$/.test(phone)) throw new DeskError("invalid_argument", "Owner phone must be a Safaricom number");
        patch.ownerPhone = phone;
      }
      if (hasId) {   // update: only inside the desk's scope; the office of a property never changes here (the owner moves it)
        const pid = String(p.propertyId);
        const prop = sc!.props.find((x) => x.id === pid);
        if (!prop) throw new DeskError("not_found", "That property is not in the requested scope");
        if (p.units !== undefined) throw new DeskError("invalid_argument", "Units are added when the property is created");
        const out = await store.upsertProperty(l.uid, { ...patch, propertyId: Number(pid) }, wctx(prop));
        await audit("upsert_property", { propertyId: pid, created: false });
        return out;
      }
      if (req.scope.propertyId) throw new DeskError("invalid_argument", "A new property cannot be created inside a propertyId scope");
      if (!patch.name) throw new DeskError("invalid_argument", "name is required");
      if (!patch.ownerPhone) throw new DeskError("invalid_argument", "ownerPhone is required");
      const units = Array.isArray(p.units) ? (p.units as UnitSpec[]) : [];
      const problem = validateUnitSpecs(units.map((u) => ({ ...u, count: Number(u?.count), rentAmount: Number(u?.rentAmount), depositAmount: Number(u?.depositAmount ?? 0) })));
      if (problem) throw new DeskError("invalid_argument", `Units: ${problem}`);
      if (units.reduce((n, u) => n + Number(u.count), 0) > MAX_UNITS_PER_PROPERTY) throw new DeskError("invalid_argument", `A property can have at most ${MAX_UNITS_PER_PROPERTY} units`);
      const out = await store.upsertProperty(l.uid, { ...patch, units: units.map((u) => ({ ...u, count: Number(u.count), rentAmount: Number(u.rentAmount), depositAmount: Number(u.depositAmount ?? 0) })) }, wctx());
      await audit("upsert_property", { propertyId: out.propertyId, created: true, units: out.units });
      return out;
    }

    case "create_tenant": {
      const p = req.payload;
      const propertyId = String(p.propertyId ?? req.scope.propertyId ?? "");
      const prop = sc!.props.find((x) => x.id === propertyId);
      if (!prop) throw new DeskError("not_found", "That property is not in the requested scope");
      const id = Number(p.id);
      if (!Number.isSafeInteger(id) || id < 10000) throw new DeskError("invalid_argument", "id must be the tenant's National ID number");
      const name = String(p.name ?? "").trim();
      if (name.length < 2 || name.length > 100) throw new DeskError("invalid_argument", "name is required");
      const phoneRaw = String(p.phone ?? "").trim();
      const phone = phoneRaw ? deps.sms.normalizePhone(phoneRaw) : "";
      if (phoneRaw && !/^254[17]\d{8}$/.test(phone)) throw new DeskError("invalid_argument", "phone must be a Safaricom number");
      const unitId = Number(p.unitId);
      if (!Number.isSafeInteger(unitId)) throw new DeskError("invalid_argument", "Select a vacant unit for this tenant.");
      const money = (v: unknown, f: string): number => { const n = Number(v ?? 0); if (!Number.isFinite(n) || n < 0) throw new DeskError("invalid_argument", `${f} is not valid`); return n; };
      const date = (v: unknown): string | null => { const x = normaliseDate(v); if (v !== undefined && v !== null && v !== "" && !x) throw new DeskError("invalid_argument", "Dates must be YYYY-MM-DD"); return x; };
      const out = await store.createTenant(l.uid, {
        id, propertyId: Number(propertyId), unitId, name, phone, email: String(p.email ?? "").trim().slice(0, 120), standingFees: money(p.standingFees, "standingFees"),
        depositAmount: p.depositAmount === undefined || p.depositAmount === null ? null : money(p.depositAmount, "depositAmount"), leaseStart: date(p.leaseStart), leaseEnd: date(p.leaseEnd),
      }, wctx(prop));
      await audit("create_tenant", { tenantId: id, propertyId });
      return out;
    }

    case "update_tenant": {
      const tenantId = String(req.payload.tenantId ?? "");
      const t = inScope(sc!, await store.listTenants(l.uid)).find((x) => x.id === tenantId);
      if (!t) throw new DeskError("not_found", "That tenant is not in the requested scope");
      const u = (req.payload.updates ?? {}) as Record<string, unknown>;
      const patch: Record<string, unknown> = {};
      for (const k of ["name", "email", "leaseStart", "leaseEnd"]) if (u[k] !== undefined) patch[k] = u[k] === null ? null : String(u[k]).trim().slice(0, 120);
      if (u.phone !== undefined) { const ph = u.phone === "" ? "" : deps.sms.normalizePhone(String(u.phone)); if (ph && !/^254[17]\d{8}$/.test(ph)) throw new DeskError("invalid_argument", "phone must be a Safaricom number"); patch.phone = ph; }
      for (const k of ["standingFees", "depositAmount"]) if (u[k] !== undefined) { const n = Number(u[k]); if (!Number.isFinite(n) || n < 0) throw new DeskError("invalid_argument", `${k} is not valid`); patch[k] = n; }
      if (u.isActive !== undefined) patch.isActive = u.isActive === true;
      if (!Object.keys(patch).length) throw new DeskError("invalid_argument", "Nothing to update");
      const prop = sc!.props.find((x) => x.id === t.propertyId) ?? null;
      await store.updateTenant(l.uid, tenantId, patch, wctx(prop));
      await audit("update_tenant", { tenantId, fields: Object.keys(patch) });
      return { ok: true };
    }

    case "delete_tenant": {
      const tenantId = String(req.payload.tenantId ?? "");
      const t = inScope(sc!, await store.listTenants(l.uid)).find((x) => x.id === tenantId);
      if (!t) throw new DeskError("not_found", "That tenant is not in the requested scope");
      const prop = sc!.props.find((x) => x.id === t.propertyId) ?? null;
      await store.deleteTenant(l.uid, { id: tenantId, propertyId: t.propertyId, unitId: null }, wctx(prop));
      await audit("delete_tenant", { tenantId });
      return { ok: true };
    }

    case "create_invoice": {
      const p = req.payload;
      const propertyId = String(p.propertyId ?? req.scope.propertyId ?? "");
      const prop = sc!.props.find((x) => x.id === propertyId);
      if (!prop) throw new DeskError("not_found", "That property is not in the requested scope");
      const tenantId = String(p.tenantId ?? "");
      const tenant = (await store.listTenants(l.uid)).find((x) => x.id === tenantId && x.propertyId === propertyId);
      if (!tenant) throw new DeskError("not_found", "That tenant does not belong to this property");
      const billingMonth = String(p.billingMonth ?? "");
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(billingMonth)) throw new DeskError("invalid_argument", "billingMonth must be YYYY-MM");
      const dueDate = p.dueDate === undefined || p.dueDate === null || p.dueDate === "" ? null : normaliseDate(p.dueDate);
      if (p.dueDate && !dueDate) throw new DeskError("invalid_argument", "dueDate must be YYYY-MM-DD");
      const amt = (v: unknown, f: string): number => { const n = Number(v ?? 0); if (!Number.isFinite(n) || n < 0 || n > 100_000_000) throw new DeskError("invalid_argument", `${f} is not valid`); return Math.round(n * 100) / 100; };
      const rentAmount = amt(p.rentAmount, "rentAmount"), waterAmount = amt(p.waterAmount, "waterAmount"), powerAmount = amt(p.powerAmount, "powerAmount"), otherCharges = amt(p.otherCharges, "otherCharges");
      const totalAmount = Math.round((rentAmount + waterAmount + powerAmount + otherCharges) * 100) / 100;   // the server adds it up; the client's total is never trusted
      if (!(totalAmount > 0)) throw new DeskError("invalid_argument", "The invoice total must be greater than 0");
      const extra: Record<string, unknown> = {};
      for (const k of ["tenantName", "tenantEmail", "tenantPhone", "propertyName"]) if (p[k] !== undefined) extra[k] = String(p[k]).slice(0, 150);
      for (const k of ["waterCurrentReading", "waterPreviousReading", "waterStandingFee", "waterUnitPrice", "powerCurrentReading", "powerPreviousReading", "powerUnitPrice"]) if (p[k] !== undefined) extra[k] = amt(p[k], k);
      const out = await store.createInvoice(l.uid, { tenantId: Number(tenantId), propertyId: Number(propertyId), billingMonth, dueDate, rentAmount, waterAmount, powerAmount, otherCharges, otherChargesDescription: String(p.otherChargesDescription ?? "").slice(0, 200), totalAmount, extra }, wctx(prop));
      await audit("create_invoice", { invoiceId: out.invoiceId ?? null, result: out.result, billingMonth, propertyId });
      return out;
    }

    case "attach_invoice_pdf": {
      const invoiceId = String(req.payload.invoiceId ?? "");
      const pdfUrl = String(req.payload.pdfUrl ?? "");
      if (!/^\d+$/.test(invoiceId) || !pdfUrl.startsWith("https://")) throw new DeskError("invalid_argument", "invoiceId and an https pdfUrl are required");
      const pdfStatus = ["pending", "ready", "failed"].includes(String(req.payload.pdfStatus)) ? String(req.payload.pdfStatus) : "pending";
      const ref = req.payload.paymentReference === undefined ? undefined : String(req.payload.paymentReference).slice(0, 80);
      // only documents of the receipt: no amount, no paid flag, nothing the money gate owns
      const r = await store.attachInvoicePdf(l.uid, invoiceId, { pdfUrl, pdfStatus, ...(ref ? { paymentReference: ref } : {}) }, [...sc!.allowed], wctx());
      if (r === "not_found") throw new DeskError("not_found", "Invoice not found in the requested scope");
      await audit("attach_invoice_pdf", { invoiceId });
      return { ok: true };
    }

    case "run_report":
      throw new DeskError("not_found", "Plot Yangu has no free report types. Compliance reports are a paid desk service (compliance_report)");

    /**
     * Compliance reports (MRI working paper, annual summary): a PAID desk service, KES 200, never free. Generating is only ever reached from
     * a settled desk ticket (the requestId is the ticket); PAY makes at most one report per ticket. A dry run lists properties or checks there is
     * synced data to report on, before the customer pays.
     */
    case "compliance_report": {
      if (!deps.reports) throw new DeskError("not_found", "Reports are not available right now");
      const p = req.payload;
      if (p.dryRun === true && !p.propertyId) {
        const out = await deps.reports.call({ action: "deskPreview", uid: l.uid });
        if (!out.ok) throw reportFailure(out.error);
        await audit("compliance_report.list", {});
        const data = { ...out.data } as Record<string, unknown>;
        if (req.apiVersion === 2 && Array.isArray(data.properties)) data.properties = (data.properties as Array<{ id?: unknown }>).filter((x) => sc!.allowed.has(String(x?.id)));   // only what the desk's scope covers
        return { reportTypes: [...REPORT_TYPES], ...data };
      }
      const kind = String(p.reportType ?? "");
      if (!(REPORT_TYPES as readonly string[]).includes(kind)) throw new DeskError("invalid_argument", `payload.reportType must be one of: ${REPORT_TYPES.join(", ")}`);
      const propertyId = String(p.propertyId ?? "");
      const month = String(p.month ?? "");
      if (req.apiVersion === 2 && propertyId && !sc!.allowed.has(propertyId)) throw new DeskError("not_found", "That property is not in the requested scope");   // v1 callers keep the old behaviour (PAY checks ownership)
      if (!propertyId || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new DeskError("invalid_argument", "payload.propertyId and payload.month (YYYY-MM) are required");
      if (p.dryRun === true) {
        const out = await deps.reports.call({ action: "deskPreview", uid: l.uid, propertyId, month, kind });
        if (!out.ok) throw reportFailure(out.error);
        await audit("compliance_report.preview", { propertyId, month, kind });
        return out.data;
      }
      if (String(p.ticketId ?? "") !== req.requestId) throw new DeskError("invalid_argument", "payload.ticketId must be the paid desk ticket (the requestId)");
      const out = await deps.reports.call({ action: "deskGenerate", uid: l.uid, propertyId, month, kind, ticketId: req.requestId, agentId: req.agentCode });
      if (!out.ok) throw reportFailure(out.error);
      const r = out.data as { url?: unknown; urlExpiresAt?: unknown; fileName?: unknown; orderId?: unknown };
      const expiresAt = typeof r.urlExpiresAt === "string" ? Date.parse(r.urlExpiresAt) : NaN;
      if (typeof r.url !== "string" || !r.url.startsWith("https://") || !Number.isFinite(expiresAt)) throw new Error("report engine returned no usable link");
      await audit("compliance_report", { propertyId, month, kind });
      // Same shape as the other desk files (downloadUrl + expiresAt in ms): the desk shows it on the ticket once it is PAID and made.
      return { downloadUrl: r.url, expiresAt, fileName: typeof r.fileName === "string" ? r.fileName : undefined, orderId: String(r.orderId ?? "") };
    }
  }
}

/** PAY's report error codes as desk errors. An unknown code is left to the caller's generic retry path. */
function reportFailure(e: { code: string; message: string }): Error {
  const map: Record<string, string> = { CR_BAD_REQUEST: "invalid_argument", CR_TOO_LARGE: "invalid_argument", CR_NOT_FOUND: "not_found", CR_NO_DATA: "failed_precondition", CR_STALE_DATA: "failed_precondition", CR_NOT_ALLOWED: "permission_denied" };
  return map[e.code] ? new DeskError(map[e.code] as DeskErrorCode, e.message) : new Error(`report engine: ${e.code}`);
}

function rowsOf(payload: Record<string, unknown>): ImportRow[] {
  const rows = payload.rows;
  if (!Array.isArray(rows) || rows.length === 0) throw new DeskError("invalid_argument", "payload.rows must be a non-empty list");
  if (rows.length > MAX_ROWS) throw new DeskError("invalid_argument", `Send at most ${MAX_ROWS} rows at a time`);
  if (rows.some((r) => !r || typeof r !== "object" || Array.isArray(r))) throw new DeskError("invalid_argument", "Every row must be an object");
  return rows as ImportRow[];
}
function idList(v: unknown): string[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > 1000) throw new DeskError("invalid_argument", "memberIds must be a list of tenant ids");
  return v.map((x) => String(x));
}
function smsPayload(p: Record<string, unknown>): { message: string; audience: Audience; memberIds: string[]; dryRun: boolean } {
  if (!isAudience(p.audience)) throw new DeskError("invalid_argument", `Audience must be one of: ${AUDIENCES.join(", ")}`);
  return { message: String(p.message ?? ""), audience: p.audience, memberIds: idList(p.memberIds), dryRun: p.dryRun === true };
}

/** Properties are the SCOPED ones (a row can only land in the desk's scope); existing tenants are the WHOLE account (the tenant id is the National ID: unique across it, and the plan limits count all). */
async function tenantContext(store: DelegateStore, l: Landlord, sc: Scoped) {
  const properties = sc.props;
  const tenants = await store.listTenants(l.uid);
  const existingTenants: ExistingTenant[] = tenants.map((t) => ({ id: t.id, propertyId: t.propertyId, isRestricted: t.isRestricted }));
  return { tier: l.tier, properties, existingTenants };
}

interface SendItem { recipient: Recipient; mobile: string; full: string; tokens: number }
interface SendPlan { items: SendItem[]; totalTokens: number }

/** Same composition and validation as PMS's sendPmsSms: "Dear {name}, {message} - {sender, phone}", whole message validated, priced on the final text. */
async function planSend(deps: DelegateDeps, l: Landlord, message: string, audience: Audience, memberIds: string[], scope: DeskScope = {}): Promise<SendPlan> {
  const { store, sms } = deps;
  const sc = await scopeOf(deps, l, scope);
  const body = sms.validateBody(message);
  if (!body.valid) throw new DeskError("invalid_argument", body.reason || "Invalid message.");
  const props = sc.props;
  const [allTenants, invoices] = await Promise.all([store.listTenants(l.uid), audience === "tenants_with_arrears" ? store.listInvoices(l.uid) : Promise.resolve([] as InvoiceRec[])]);
  const tenants = inScope(sc, allTenants);
  const restricted = new Set(props.filter((p) => p.isRestricted).map((p) => p.id));
  const recipients = selectRecipients(audience, tenants, invoices, restricted, memberIds);
  if (recipients.length === 0) throw new DeskError("failed_precondition", "No tenants match this audience");
  if (recipients.length > MAX_SMS_RECIPIENTS) throw new DeskError("invalid_argument", `Maximum ${MAX_SMS_RECIPIENTS} recipients per send. Narrow the audience`);
  const senderName = l.company || l.name || "Property Manager";
  const signature = l.phone ? `${senderName}, ${l.phone}` : senderName;
  const items: SendItem[] = recipients.map((r) => {
    const nameCheck = sms.validateBody(r.name);
    if (!nameCheck.valid) throw new DeskError("invalid_argument", `Recipient name "${r.name}" contains disallowed characters.`);
    const full = `Dear ${firstName(r.name)}, ${message.trim()} - ${signature}`;
    const finalCheck = sms.validateBody(full);
    if (!finalCheck.valid) throw new DeskError("invalid_argument", finalCheck.reason || "Composed message is invalid.");
    return { recipient: r, mobile: sms.normalizePhone(r.phone), full, tokens: sms.tokensFor(full) };
  });
  return { items, totalTokens: items.reduce((s, i) => s + i.tokens, 0) };
}

/** Reserve tokens up front, send each message, refund the ones that failed (the sendPmsSms pattern, with an atomic reservation). */
export async function sendPlan(
  deps: DelegateDeps, l: Pick<Landlord, "uid" | "tokens">, plan: SendPlan, meta: { via: string; agentCode?: string; scheduleId?: string; officeId?: string },
): Promise<{ queued: number; creditsUsed: number; creditsRemaining: number }> {
  const { store, sms } = deps;
  const reservation = await store.reserveTokens(l.uid, plan.totalTokens, meta.officeId);
  if ("insufficient" in reservation) {
    throw new DeskError("failed_precondition", `Insufficient SMS credits. Required: ${plan.totalTokens}, available: ${reservation.insufficient}.`);
  }
  let refund = 0, success = 0, firstError = "";
  for (const item of plan.items) {
    let r: { success: boolean; error?: string };
    try { r = await sms.send(item.mobile, item.full); } catch (e) { r = { success: false, error: (e as Error).message }; }
    if (r.success) success += 1; else { refund += item.tokens; firstError ||= r.error ?? "SMS provider error"; }
  }
  let remaining = reservation.remaining;
  try {
    if (refund > 0) { await store.refundTokens(l.uid, refund, meta.officeId); remaining += refund; }
    await store.recordSmsSent(l.uid, { recipientCount: plan.items.length, tokensCharged: plan.totalTokens - refund, successCount: success, failCount: plan.items.length - success, via: meta.via, agentCode: meta.agentCode, scheduleId: meta.scheduleId });
  } catch (e) { console.error("deskdelegate SMS bookkeeping failed", e); }
  if (success === 0) throw new DeskError("failed_precondition", `No messages could be sent: ${firstError}. Your credits were not used`);
  return { queued: success, creditsUsed: plan.totalTokens - refund, creditsRemaining: remaining };
}

/** Used by the schedule runner: resolve the audience fresh and send. */
export async function runScheduledSend(deps: DelegateDeps, l: Landlord, s: ScheduleDoc): Promise<{ queued: number; creditsUsed: number }> {
  const scope: DeskScope = { ...(s.officeId ? { officeId: s.officeId } : {}), ...(s.propertyId ? { propertyId: s.propertyId } : {}) };
  const plan = await planSend(deps, l, s.message, s.audience, s.memberIds, scope);
  const out = await sendPlan(deps, l, plan, { via: "desk_schedule", agentCode: s.createdByAgent, scheduleId: s.id, officeId: s.officeId && s.officeId !== HO_OFFICE_ID ? s.officeId : undefined });
  return { queued: out.queued, creditsUsed: out.creditsUsed };
}
