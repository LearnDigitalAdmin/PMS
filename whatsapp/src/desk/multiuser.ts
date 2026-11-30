/**
 * Multi-user (contract v1.0.0) helpers for the desk delegate: the SAME fingerprint, id counters and stamping the PMS app and PAY use.
 * PAY re-implements these in functions/src/pmsMultiUser/*; both pass the contract's test vector (section 14).
 */
import { createHash } from "node:crypto";

export const HO_OFFICE_ID = "HO";
export type IdKind = "property" | "unit" | "tenant" | "invoice";
/** Where the legacy per-device ranges began. A counter is never initialised below these (pmsInitCounters, PAY). */
export const RANGE_START: Record<IdKind, number> = { property: 111, unit: 111001, tenant: 11111, invoice: 1111111 };

export interface DeskActor { uid: string; role: "desk"; officeId: string }
export const deskActor = (agentCode: string, officeId: string): DeskActor => ({ uid: agentCode, role: "desk", officeId });

export const sha256Hex = (s: string): string => createHash("sha256").update(s, "utf8").digest("hex");
export const makeInvoiceKey = (propertyId: number | string, tenantId: number | string, billingMonth: string): string => `${propertyId}:${tenantId}:${billingMonth}`;
export const invoiceKeyDocId = (invoiceKey: string): string => sha256Hex(invoiceKey);
export const fingerprint = (i: { rootId: string; invoiceKey: string; amount: number; paymentDate: string; method: string; reference?: string | null }): string =>
  sha256Hex(`${i.rootId}|${i.invoiceKey}|${Math.round(i.amount * 100)}|${i.paymentDate}|${i.method}|${i.reference ?? ""}`);
export const nearFingerprint = (i: { rootId: string; invoiceKey: string; paymentDate: string }): string => sha256Hex(`${i.rootId}|${i.invoiceKey}|${i.paymentDate}`);

/** Contract 7: `INV-{office.code}-{yyyymm}-{seq}` on accounts with offices; accounts without offices keep a plain number. */
export const invoiceNumber = (officeCode: string | null | undefined, billingMonth: string, seq: number): string =>
  officeCode ? `INV-${officeCode}-${billingMonth.replace("-", "")}-${seq}` : `INV-${billingMonth.replace("-", "")}-${seq}`;

/** The `Stamped` block every desk-written business document carries (contract section 2). */
export function stampFields(actor: DeskActor, officeId: string, assignedAgentUids: string[], nowIso: string, rev = 1) {
  return { officeId, assignedAgentUids, createdBy: actor, updatedBy: actor, rev, updatedAt: nowIso };
}
