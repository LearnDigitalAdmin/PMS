// creditCore.ts - pure helpers for signed credit reports (canonical form, HMAC signature, code). MIRROR of PAY/functions/src/credit/reportCore.ts: change both or neither.
import * as crypto from "crypto";

export type ReportType = "screening" | "tenant";
export interface ReportFacts {
  v: 1; type: ReportType; orderId: string; subjectRef: string; score: number; grade: string; risk: string; health: number; months: number;
  asOf: string; issuedAt: string; validUntil: string; model: string; basis: string; nameMasked: string; idLast: string;
}
export const canonical = (f: ReportFacts): string =>
  JSON.stringify([f.v, f.type, f.orderId, f.subjectRef, f.score, f.grade, f.risk, f.health, f.months, f.asOf, f.issuedAt, f.validUntil, f.model, f.basis, f.nameMasked, f.idLast]);
export const signReport = (key: string, f: ReportFacts): string => crypto.createHmac("sha256", key).update("csig|" + canonical(f)).digest("hex");

const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";   // no 0/O/1/I/L, same as receipts
export const PREFIX: Record<ReportType, string> = { tenant: "PYC", screening: "PYS" };
export function reportCode(key: string, f: ReportFacts): string {
  const d = crypto.createHmac("sha256", key).update("ccode|" + canonical(f)).digest();
  let s = ""; for (let i = 0; i < 12; i++) s += ALPHABET[d[i] % ALPHABET.length];
  return `${PREFIX[f.type]}-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}`;
}
/** Any case, with or without dashes/spaces. Returns PYC-/PYS-/PYR-XXXX-XXXX-XXXX or null. A bare 12-character code returns kind "bare". */
export function parseAnyCode(raw: unknown): { kind: "PYR" | "PYC" | "PYS" | "bare"; code: string } | null {
  let s = String(raw ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  let kind: "PYR" | "PYC" | "PYS" | "bare" = "bare";
  if (s.length === 15 && /^(PYR|PYC|PYS)/.test(s)) { kind = s.slice(0, 3) as "PYR" | "PYC" | "PYS"; s = s.slice(3); }
  if (!/^[2-9A-HJKMNP-Z]{12}$/.test(s)) return null;
  const body = `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
  return { kind, code: kind === "bare" ? body : `${kind}-${body}` };
}
export const maskName = (n: string): string => { const p = n.trim().split(/\s+/).filter(Boolean); return p.length === 0 ? "Tenant" : p.length < 2 ? p[0] : [p[0], ...p.slice(1).map((x) => x[0].toUpperCase() + ".")].join(" "); };
export const idLast = (id: string): string => id.slice(-3);
export const esc = (s: unknown): string => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
export const sha256 = (b: Buffer | string): string => crypto.createHash("sha256").update(b).digest("hex");
export function safeEqual(a: string, b: string): boolean { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); }
