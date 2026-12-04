/** Production implementation of DelegateStore over the shared Firestore database and the default Storage bucket. */
import { randomUUID } from "node:crypto";
import { FieldValue, type DocumentSnapshot, type Firestore } from "firebase-admin/firestore";
import { getStorage } from "firebase-admin/storage";
import { DESK } from "./constants";
import { writeAudit } from "./db";
import type { ClaimResult, DelegateResponse, DelegateStore, Landlord, MemberSummary, OfficeRec, OfficeSummary, PlanState, PlanWrite, ScheduleDoc, StampCtx } from "./delegate";
import type { NewTenant } from "./tenantRules";
import { DeskError } from "./errors";
import { allocateOwnerIdFor } from "../ownerId";
import { HO_OFFICE_ID, RANGE_START, invoiceKeyDocId, invoiceNumber, makeInvoiceKey, stampFields } from "./multiuser";
import { normalizeUnitCondition, normalizeUnitSize, normalizeUnitType, unitSizeCode } from "./units";

const num = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const text = (v: unknown): string => (v === null || v === undefined ? "" : String(v));
const WRITE_CHUNK = 400;

export function landlordFromSnap(s: DocumentSnapshot): Landlord | null {
  if (!s.exists) return null;
  const d = s.data() ?? {};
  return {
    uid: s.id, code: text(d.landlordCode), name: text(d.name), company: text(d.company?.name), phone: text(d.phone),
    tier: text(d.tier) || "free", tokens: num(d.tokens), supportAgents: (d.supportAgents ?? {}) as Record<string, unknown>, accountType: text(d.accountType) || "landlord",
  };
}

const tsIso = (v: unknown): string | null => (v && typeof (v as { toDate?: unknown }).toDate === "function" ? (v as { toDate(): Date }).toDate().toISOString() : null);
export function planStateOf(s: DocumentSnapshot): PlanState {
  const pct = s.get("customPlatformPct"), pr = s.get("customPlanPrice"), en = s.get("entitlements");
  return {
    tier: text(s.get("tier")) || "free", expiry: tsIso(s.get("subscriptionExpiry")), entitlements: en && typeof en === "object" ? en : null,
    customPlatformPct: typeof pct === "number" ? pct : null, customPlanPrice: pr && typeof pr === "object" ? { monthly: Number(pr.monthly), annual: Number(pr.annual) } : null,
    accountType: text(s.get("accountType")) || null,
  };
}
export function firestoreDelegateStore(store: Firestore): DelegateStore {
  const user = (uid: string) => store.collection("users").doc(uid);
  return {
    async findLandlord(code) {
      const q = await store.collection("users").where("landlordCode", "==", code).limit(1).get();
      return q.empty ? null : landlordFromSnap(q.docs[0]);
    },
    async isActiveDesk(agentCode) {
      const q = await store.collection(DESK.agents).where("agentCode", "==", agentCode).limit(1).get();
      return !q.empty && q.docs[0].get("status") === "active";
    },
    async listProperties(uid) {
      const q = await user(uid).collection("properties").get();
      return q.docs.map((d) => ({
        id: d.id, name: text(d.get("name")), isRestricted: d.get("isRestricted") === true,
        officeId: text(d.get("officeId")) || HO_OFFICE_ID, assignedAgentUids: Array.isArray(d.get("assignedAgentUids")) ? (d.get("assignedAgentUids") as unknown[]).map(String) : [],
      }));
    },
    async listTenants(uid) {
      const q = await user(uid).collection("tenants").get();
      return q.docs.map((d) => ({
        id: d.id, propertyId: text(d.get("propertyId")), name: text(d.get("name")), phone: text(d.get("phone")),
        isRestricted: d.get("isRestricted") === true, isActive: d.get("isActive") !== false,
        unitNumber: text(d.get("unitNumber")), email: text(d.get("email")), rentAmount: num(d.get("rentAmount")),
        standingFees: num(d.get("standingFees")), depositAmount: num(d.get("depositAmount")),
        leaseStart: text(d.get("leaseStart")), leaseEnd: text(d.get("leaseEnd")),
      }));
    },
    async listInvoices(uid) {
      const q = await user(uid).collection("invoices").get();
      return q.docs.map((d) => ({ tenantId: text(d.get("tenantId")), totalAmount: num(d.get("totalAmount")), amountPaid: num(d.get("amountPaid")) }));
    },

    /**
     * Tenants are created client-side in the app today (local SQLite, then synced to users/{uid}/tenants/{id}). This writes the
     * identical document the app's sync writes (same fields, id = the tenant's ID number) so the app's next sync downloads it.
     * Multi-user: every document is Stamped (officeId and assignedAgentUids come from its property, createdBy/updatedBy = the desk) and
     * carries origin:'desk', which the app's sync reads to claim a desk document instead of overwriting it with a local record that reused the id.
     */
    async createTenants(uid, tenants: NewTenant[], ctx: StampCtx) {
      const created: string[] = [], existing: string[] = [];
      const nowIso = new Date().toISOString();
      for (let i = 0; i < tenants.length; i += WRITE_CHUNK) {
        const chunk = tenants.slice(i, i + WRITE_CHUNK);
        const refs = chunk.map((t) => user(uid).collection("tenants").doc(String(t.id)));
        const snaps = await store.getAll(...refs);
        const batch = store.batch();
        chunk.forEach((t, k) => {
          if (snaps[k].exists) { existing.push(String(t.id)); return; }
          const home = ctx.byProperty[String(t.propertyId)] ?? { officeId: ctx.actor.officeId, assignedAgentUids: [] };
          batch.create(refs[k], {
            id: t.id, localId: t.id, userId: uid, propertyId: Number(t.propertyId) || t.propertyId, name: t.name, phone: t.phone, email: t.email,
            unitNumber: t.unitNumber, rentAmount: t.rentAmount, standingFees: t.standingFees, depositAmount: t.depositAmount,
            leaseStart: t.leaseStart, leaseEnd: t.leaseEnd, isActive: true, isRestricted: false, createdAt: nowIso,
            lastSyncTime: FieldValue.serverTimestamp(), lastModified: nowIso, origin: "desk", deskAgentCode: ctx.agentCode,
            ...stampFields({ ...ctx.actor, officeId: home.officeId }, home.officeId, home.assignedAgentUids, nowIso),
          });
          created.push(String(t.id));
        });
        await batch.commit();
      }
      return { created, existing };
    },

    async getPlan(uid): Promise<PlanState> { return planStateOf(await user(uid).get()); },
    async setPlan(uid, w: PlanWrite): Promise<PlanState> {
      // Server-only fields (rules block client writes). Non-custom tiers clear the custom-only fields so a stale fee cut can never apply.
      const custom = w.tier === "custom";
      const patch: Record<string, unknown> = {
        tier: w.tier, type: w.tier === "free" ? "free" : "paid", storage: w.tier !== "free", isTrial: false, planName: w.tier,
        customPlatformPct: custom ? w.customPlatformPct ?? null : FieldValue.delete(),
        customPlanPrice: custom ? w.customPlanPrice ?? null : FieldValue.delete(),
        entitlements: custom ? w.entitlements ?? {} : FieldValue.delete(),
      };
      if (w.expiry !== undefined) patch.subscriptionExpiry = w.expiry === null ? FieldValue.delete() : new Date(w.expiry);
      await user(uid).set(patch, { merge: true });
      return planStateOf(await user(uid).get());
    },
    async listOffices(uid): Promise<OfficeSummary[]> {
      const q = await user(uid).collection("offices").get();
      return q.docs.map((d) => ({ id: d.id, name: text(d.get("name")), code: text(d.get("code")), status: text(d.get("status")), adminUid: text(d.get("adminUid")) }));
    },
    async listMembers(uid): Promise<MemberSummary[]> {
      const out: MemberSummary[] = [];
      for (const c of ["pms_staff", "pms_officers", "pms_agents"]) {
        const q = await store.collection(c).where("rootId", "==", uid).get();
        for (const d of q.docs) out.push({ uid: d.id, role: text(d.get("role")), officeId: text(d.get("officeId")), status: text(d.get("status")), name: text(d.get("name")), phone: text(d.get("phone")) });
      }
      return out;
    },
    async findOffice(uid, officeId): Promise<OfficeRec | null> {
      const s = await user(uid).collection("offices").doc(officeId).get();
      if (!s.exists) return null;
      const pol = s.get("smsTokenPolicy");
      return { id: s.id, code: text(s.get("code")), status: text(s.get("status")), smsTokenPolicy: pol && typeof pol === "object" && Number.isFinite(pol.monthlyCap) ? { monthlyCap: Number(pol.monthlyCap) } : "shared" };
    },

    async upsertProperty(uid, p, ctx) {
      const now = new Date().toISOString();
      const syncStamp = { lastSyncTime: FieldValue.serverTimestamp(), lastModified: now };
      const clean = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
      if (p.propertyId !== undefined) {   // update: absolute values, stamped, rev+1
        const ref = user(uid).collection("properties").doc(String(p.propertyId));
        const { propertyId: _id, units: _u, ...rest } = p; void _id; void _u;
        await ref.update({ ...clean(rest), updatedAt: now, ...syncStamp, updatedBy: ctx.actor, rev: FieldValue.increment(1) });
        return { propertyId: p.propertyId, ownerId: text((await ref.get()).get("ownerId")), created: false, units: 0 };
      }
      // create: the id comes from the shared counter (never "last document + 1"), then the owner id, then the property, then its units
      const id = await store.runTransaction(async (tx) => {
        const counterRef = user(uid).collection("idCounters").doc("property");
        const c = await tx.get(counterRef);
        const cur = Number(c.get("next"));
        const next = Math.max(Number.isSafeInteger(cur) ? cur : RANGE_START.property, RANGE_START.property);
        if ((await tx.get(user(uid).collection("properties").doc(String(next)))).exists) {
          throw new DeskError("failed_precondition", "This account's id counters are not initialised yet. Ask the account owner to open Plot Yangu once online");
        }
        tx.set(counterRef, { next: next + 1 }, { merge: true });
        return next;
      });
      const ownerId = await allocateOwnerIdFor(store, uid, String(id));
      const ref = user(uid).collection("properties").doc(String(id));
      const specs = p.units ?? [];
      await ref.create({
        id, localId: id, userId: uid, agentId: ctx.agentCode, companyId: p.companyId ?? null, name: p.name, address: p.address ?? "", description: p.description ?? "", image: p.image ?? "",
        agentCommissionRate: p.agentCommissionRate ?? 0, maxUnits: specs.reduce((n, u) => n + u.count, 0), billingMode: p.billingMode ?? "full", ownerId, ownerPhone: p.ownerPhone ?? "",
        isRestricted: false, createdAt: now, origin: "desk", ...syncStamp, ...stampFields(ctx.actor, ctx.officeId, [], now),
      });
      try {
        const perSize: Record<string, number> = {}; const docs: { id: number; data: Record<string, unknown> }[] = []; let seq = 0;
        for (const spec of specs) for (let i = 0; i < spec.count; i++) {
          seq++; const size = normalizeUnitSize(spec.unitSize); perSize[size] = (perSize[size] || 0) + 1; const uidn = id * 1000 + seq;
          docs.push({ id: uidn, data: { id: uidn, localId: uidn, userId: uid, propertyId: id, ownerId, unitNumber: `${unitSizeCode(size)}-${String(perSize[size]).padStart(2, "0")}`, unitType: normalizeUnitType(spec.unitType), unitSize: size, condition: normalizeUnitCondition(spec.condition), status: "vacant", isOccupied: false, rentAmount: spec.rentAmount, depositAmount: spec.depositAmount || 0, origin: "desk", ...syncStamp, ...stampFields(ctx.actor, ctx.officeId, [], now) } });
        }
        for (let i = 0; i < docs.length; i += WRITE_CHUNK) {
          const b = store.batch(); for (const u of docs.slice(i, i + WRITE_CHUNK)) b.set(ref.collection("units").doc(String(u.id)), u.data); await b.commit();
        }
        return { propertyId: id, ownerId, created: true, units: docs.length };
      } catch (e) {   // no property without its units
        const old = await ref.collection("units").get(); const b = store.batch(); old.docs.forEach((d) => b.delete(d.ref)); b.delete(ref); await b.commit().catch(() => undefined);
        throw e;
      }
    },

    async createTenant(uid, t, ctx) {
      const propRef = user(uid).collection("properties").doc(String(t.propertyId));
      const tenantRef = user(uid).collection("tenants").doc(String(t.id));
      const unitRef = propRef.collection("units").doc(String(t.unitId));
      let ownerId = text((await propRef.get()).get("ownerId"));
      if (!ownerId) { ownerId = await allocateOwnerIdFor(store, uid, String(t.propertyId)); await propRef.update({ ownerId }); }
      const now = new Date().toISOString();
      return store.runTransaction(async (tx) => {
        if ((await tx.get(tenantRef)).exists) throw new DeskError("failed_precondition", `A tenant with ID ${t.id} already exists for this account.`);
        const unitSnap = await tx.get(unitRef); const unit = unitSnap.data();
        if (!unitSnap.exists || !unit || Number(unit.propertyId) !== t.propertyId) throw new DeskError("failed_precondition", "Unit does not belong to this property.");
        if (unit.status === "maintenance") throw new DeskError("failed_precondition", `Unit ${unit.unitNumber} is under maintenance.`);
        if (unit.status !== "vacant") throw new DeskError("failed_precondition", `Unit ${unit.unitNumber} is already occupied.`);
        tx.set(tenantRef, {
          id: t.id, localId: t.id, propertyId: t.propertyId, ownerId, userId: uid, name: t.name, phone: t.phone, email: t.email, unitId: t.unitId, unitNumber: unit.unitNumber, rentAmount: unit.rentAmount,
          standingFees: t.standingFees, depositAmount: t.depositAmount ?? unit.depositAmount ?? 0, leaseStart: t.leaseStart, leaseEnd: t.leaseEnd, isActive: true, isRestricted: false,
          createdAt: now, origin: "desk", deskAgentCode: ctx.agentCode, lastSyncTime: FieldValue.serverTimestamp(), lastModified: now, ...stampFields(ctx.actor, ctx.officeId, ctx.assignedAgentUids, now),
        });
        tx.update(unitRef, { status: "occupied", isOccupied: true, updatedAt: now, lastModified: now, lastSyncTime: FieldValue.serverTimestamp(), updatedBy: ctx.actor, rev: FieldValue.increment(1) });
        return { tenantId: t.id, unitNumber: String(unit.unitNumber) };
      });
    },

    async updateTenant(uid, tenantId, patch, ctx) {
      const now = new Date().toISOString();
      await user(uid).collection("tenants").doc(tenantId).update({ ...patch, updatedAt: now, lastModified: now, lastSyncTime: FieldValue.serverTimestamp(), updatedBy: ctx.actor, rev: FieldValue.increment(1) });
    },

    async deleteTenant(uid, tenant, ctx) {
      const tenantRef = user(uid).collection("tenants").doc(tenant.id);
      await store.runTransaction(async (tx) => {
        const t = await tx.get(tenantRef);
        const unitId = t.get("unitId");
        const unitRef = unitId != null ? user(uid).collection("properties").doc(tenant.propertyId).collection("units").doc(String(unitId)) : null;
        const unitSnap = unitRef ? await tx.get(unitRef) : null;
        tx.delete(tenantRef);
        if (unitRef && unitSnap?.exists && unitSnap.get("status") === "occupied") {
          const now = new Date().toISOString();
          tx.update(unitRef, { status: "vacant", isOccupied: false, updatedAt: now, lastModified: now, lastSyncTime: FieldValue.serverTimestamp(), updatedBy: ctx.actor, rev: FieldValue.increment(1) });
        }
      });
    },

    /** Invoice gate (contract 8.2): invoiceKeys/{sha(invoiceKey)} + the id from the shared counter, in ONE transaction. */
    async createInvoice(uid, inv, ctx) {
      const key = makeInvoiceKey(inv.propertyId, inv.tenantId, inv.billingMonth);
      const keyRef = user(uid).collection("invoiceKeys").doc(invoiceKeyDocId(key));
      const propRef = user(uid).collection("properties").doc(String(inv.propertyId));
      let ownerId = text((await propRef.get()).get("ownerId"));
      if (!ownerId) { ownerId = await allocateOwnerIdFor(store, uid, String(inv.propertyId)); await propRef.update({ ownerId }); }
      const now = new Date().toISOString();
      return store.runTransaction(async (tx) => {
        const k = await tx.get(keyRef);
        const counterRef = user(uid).collection("idCounters").doc("invoice");
        const counter = await tx.get(counterRef);
        if (k.exists) {
          const first = k.data() as { invoiceId: number; total: number; actor?: unknown };
          if (Math.round(Number(first.total) * 100) === Math.round(inv.totalAmount * 100)) return { result: "duplicate" as const, invoiceId: Number(first.invoiceId) };
          const conflictId = `ic_${invoiceKeyDocId(key).slice(0, 16)}_${now.slice(0, 10)}`;
          const cRef = user(uid).collection("syncConflicts").doc(conflictId);
          if (!(await tx.get(cRef)).exists) {
            const side = (amount: number, actor: unknown, payload: Record<string, unknown>) => ({ actor, at: now, source: "invoice", amount, payload });
            tx.set(cRef, { id: conflictId, kind: "invoice_amount", invoiceKey: key, propertyId: inv.propertyId, officeId: ctx.officeId, first: side(Number(first.total), first.actor ?? ctx.actor, { invoiceId: first.invoiceId }), second: side(inv.totalAmount, ctx.actor, { ...inv, desk: ctx.agentCode }), status: "open", createdAt: now, nag: { count: 0, lastAt: null, level: 0, escalatedAt: null } });
          }
          return { result: "conflict" as const, conflictId };
        }
        const cur = Number(counter.get("next"));
        const id = Math.max(Number.isSafeInteger(cur) ? cur : RANGE_START.invoice, RANGE_START.invoice);
        const invRef = user(uid).collection("invoices").doc(String(id));
        if ((await tx.get(invRef)).exists) throw new DeskError("failed_precondition", "This account's id counters are not initialised yet. Ask the account owner to open Plot Yangu once online");
        const number = invoiceNumber(ctx.officeCode, inv.billingMonth, id);
        tx.set(counterRef, { next: id + 1 }, { merge: true });
        tx.create(keyRef, { invoiceId: id, total: inv.totalAmount, at: now, actor: ctx.actor });
        tx.create(invRef, {
          id, localId: id, invoiceNumber: number, ownerId, userId: uid, assetId: uid, tenantId: inv.tenantId, propertyId: inv.propertyId, billingMonth: inv.billingMonth, rentAmount: inv.rentAmount,
          waterAmount: inv.waterAmount, powerAmount: inv.powerAmount, otherCharges: inv.otherCharges, otherChargesDescription: inv.otherChargesDescription, ...inv.extra,
          totalAmount: inv.totalAmount, amountPaid: 0, arrears: inv.totalAmount, isPaid: false, status: "unpaid", pdfStatus: "pending", pdfUrl: "", dueDate: inv.dueDate,
          createdAt: now, origin: "desk", deskAgentCode: ctx.agentCode, lastSyncTime: FieldValue.serverTimestamp(), lastModified: now, ...stampFields(ctx.actor, ctx.officeId, ctx.assignedAgentUids, now),
        });
        return { result: "created" as const, invoiceId: id, invoiceNumber: number };
      });
    },

    /** The receipt side of a paid invoice: a link and a reference. Never an amount, never the paid flag (PAY's money gate owns those). */
    async attachInvoicePdf(uid, invoiceId, patch, allowedPropertyIds, ctx) {
      const ref = user(uid).collection("invoices").doc(invoiceId);
      const snap = await ref.get();
      if (!snap.exists || !allowedPropertyIds.includes(text(snap.get("propertyId")))) return "not_found";
      const now = new Date().toISOString();
      await ref.update({ ...patch, updatedAt: now, lastModified: now, lastSyncTime: FieldValue.serverTimestamp(), updatedBy: ctx.actor, rev: FieldValue.increment(1) });
      return "attached";
    },

    async claimRequest(uid, requestId, fingerprint): Promise<ClaimResult> {
      const ref = user(uid).collection("deskDelegateRequests").doc(requestId);
      return store.runTransaction(async (tx) => {
        const s = await tx.get(ref);
        if (!s.exists) {
          tx.create(ref, { fingerprint, status: "processing", createdAt: Date.now(), updatedAt: Date.now() });
          return { state: "claimed" } as ClaimResult;
        }
        if (s.get("fingerprint") !== fingerprint) return { state: "conflict" } as ClaimResult;
        if (s.get("status") === "done") return { state: "replay", response: JSON.parse(String(s.get("response"))) as DelegateResponse<unknown> } as ClaimResult;
        return { state: "in_progress" } as ClaimResult;
      });
    },
    async completeRequest(uid, requestId, response) {
      await user(uid).collection("deskDelegateRequests").doc(requestId).update({ status: "done", response: JSON.stringify(response), updatedAt: Date.now() });
    },
    async releaseRequest(uid, requestId) {
      await user(uid).collection("deskDelegateRequests").doc(requestId).delete();
    },

    /** Deducts from the ROOT's pool; an office on a monthly cap (Office.smsTokenPolicy) is held to it (users/{root}/offices/{id}/smsUsage/{yyyy-mm}). */
    async reserveTokens(uid, n, officeId) {
      const ref = user(uid);
      const month = new Date().toISOString().slice(0, 7);
      const office = officeId && officeId !== HO_OFFICE_ID ? ref.collection("offices").doc(officeId) : null;
      const usage = office ? office.collection("smsUsage").doc(month) : null;
      return store.runTransaction(async (tx) => {
        const [root, o, u] = await Promise.all([tx.get(ref), office ? tx.get(office) : null, usage ? tx.get(usage) : null]);
        const available = num(root.get("tokens"));
        if (available < n) return { insufficient: available };
        const pol = o?.get("smsTokenPolicy");
        if (pol && typeof pol === "object" && Number.isFinite(pol.monthlyCap)) {
          const left = Number(pol.monthlyCap) - num(u?.get("used"));
          if (left < n) return { insufficient: Math.min(available, Math.max(0, left)) };
        }
        tx.update(ref, { tokens: FieldValue.increment(-n) });
        if (usage) tx.set(usage, { used: FieldValue.increment(n), month }, { merge: true });
        return { remaining: available - n };
      });
    },
    async refundTokens(uid, n, officeId) {
      await user(uid).update({ tokens: FieldValue.increment(n) });
      if (officeId && officeId !== HO_OFFICE_ID) await user(uid).collection("offices").doc(officeId).collection("smsUsage").doc(new Date().toISOString().slice(0, 7)).set({ used: FieldValue.increment(-n) }, { merge: true });
    },
    async recordSmsSent(uid, e) {
      await user(uid).collection("sms-sent-log").add({
        propertyId: null, recipientCount: e.recipientCount, tokensCharged: e.tokensCharged, successCount: e.successCount, failCount: e.failCount,
        sentAt: FieldValue.serverTimestamp(), via: e.via, deskAgentCode: e.agentCode ?? null, scheduleId: e.scheduleId ?? null,
      });
      if (e.successCount > 0) await user(uid).update({ smsSentTotal: FieldValue.increment(e.successCount) });
    },

    async countActiveSchedules(uid) {
      const c = await user(uid).collection("deskSmsSchedules").where("active", "==", true).count().get();
      return c.data().count;
    },
    async saveSchedule(uid, doc: ScheduleDoc) { await user(uid).collection("deskSmsSchedules").doc(doc.id).set(doc); },

    async putExport(uid, fileName, csv, ttlMs) {
      const bucket = getStorage().bucket();
      const path = `deskExports/${uid}/${fileName}`;
      const token = randomUUID();
      const expiresAt = Date.now() + ttlMs;
      await bucket.file(path).save(csv, {
        resumable: false, contentType: "text/csv; charset=utf-8",
        metadata: { metadata: { firebaseStorageDownloadTokens: token, expiresAt: String(expiresAt) } },
      });
      return { downloadUrl: `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(path)}?alt=media&token=${token}`, expiresAt };
    },

    async audit(e) {
      await writeAudit({ action: e.action, entityKey: e.entityKey, meta: { ...e.meta, agentCode: e.agentCode, requestId: e.requestId } });
    },
  };
}

/** Delete exported files past their expiry (the download link carries a token and no signature, so expiry is enforced by deletion). */
export async function purgeExpiredExports(now = Date.now()): Promise<number> {
  const [files] = await getStorage().bucket().getFiles({ prefix: "deskExports/" });
  let removed = 0;
  for (const f of files) {
    const exp = Number((f.metadata.metadata as Record<string, string> | undefined)?.expiresAt ?? 0);
    if (exp > 0 && exp < now) { await f.delete({ ignoreNotFound: true }); removed += 1; }
  }
  return removed;
}
