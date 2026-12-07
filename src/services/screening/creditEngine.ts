// creditEngine.ts - MIRROR of PAY/functions/src/credit/engine.ts (scoring model PYS-2.0). Change both or neither; tests live with the PAY copy.
// PURE: no I/O, no clock. Used here for the local tenant list and the indicative (manual-only) screening.
// Unit of account: one OBLIGATION = one invoice (rent + utilities for a billing month) with its dated payment events.
// Everything is judged by Nairobi calendar days: a payment made any time on the due day is on time.
export const MODEL_VERSION = "PYS-2.0";
const DAY = 86_400_000, EAT = 3 * 3_600_000, SETTLE_TOLERANCE_KES = 1;

export const dayNo = (ms: number): number => Math.floor((ms + EAT) / DAY);
export const dayIso = (n: number): string => new Date(n * DAY).toISOString().slice(0, 10);

export interface Pay { at: number; amount: number }
export interface Obligation { id: string; month: string; dueAt: number; billed: number; pays: Pay[]; verified: boolean }
export type Status = "early" | "on_time" | "late" | "partial" | "unpaid" | "pending";

export interface Rated {
  id: string; month: string; due: string; billed: number; paid: number; outstanding: number; status: Status;
  /** Days past due: when settled, the day it was settled minus the due day; when still open, today minus the due day. */
  dpd: number; daysEarly: number; settled: string | null; paidRatioAtDue: number; verified: boolean; weight: number; points: number;
}

export interface Reason { code: string; text: string; impact: "negative" | "positive" }
export type Grade = "A" | "B" | "C" | "D" | "E";
export type Risk = "low" | "medium" | "high";
export type Recommendation = "approve" | "conditional" | "review" | "decline";
export type Trend = "improving" | "stable" | "declining";

export interface Health { score: number; band: "healthy" | "fair" | "weak"; freshnessPts: number; historyPts: number; ageDays: number | null; months: number }
export interface Metrics {
  onTimeRate: number; graceRate: number; earlyRate: number; lateRate: number; partialRate: number;
  avgDpd: number; maxDpd: number; avgDaysEarly: number; collectionRate: number; avgPaidRatioAtDue: number;
  openCount: number; openAmount: number; maxOpenDpd: number; longestMissStreak: number; consistency: number; trend: Trend; avgMonthlyBilled: number;
  buckets: { d1_7: number; d8_30: number; d31_60: number; d61_90: number; d90p: number };
}
export interface CreditResult {
  modelVersion: string; asOf: number; score: number | null; score100: number | null; grade: Grade | null; risk: Risk | null; recommendation: Recommendation | null;
  months: number; verifiedShare: number; basis: "platform" | "mixed" | "manual" | "none"; capped: string | null;
  metrics: Metrics; components: Record<"history" | "standing" | "capacity" | "depth" | "behavior" | "severity", number>;
  reasons: Reason[]; rows: Rated[];
}

const sum = (a: number[]) => a.reduce((s, x) => s + x, 0);
const r2 = (n: number) => Math.round(n * 100) / 100;
const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

/** Points for one obligation (0..1). On time or early = 1; each late band costs more; an open partial keeps credit for what was paid. */
function pointsFor(status: Status, dpd: number, ratio: number): number {
  if (status === "early" || status === "on_time") return 1;
  const base = dpd <= 3 ? 0.92 : dpd <= 7 ? 0.75 : dpd <= 14 ? 0.5 : dpd <= 30 ? 0.3 : dpd <= 60 ? 0.12 : dpd <= 90 ? 0.04 : 0;
  return status === "partial" ? base * (0.6 + 0.4 * ratio) : base;
}

/** Judge one obligation as at `now`. */
export function evaluate(o: Obligation, now: number): Rated {
  const dueDay = dayNo(o.dueAt), today = dayNo(now);
  const pays = o.pays.filter((p) => p.amount > 0 && p.at <= now).sort((a, b) => a.at - b.at);
  const paid = r2(sum(pays.map((p) => p.amount)));
  const billed = r2(o.billed);
  const target = Math.max(0, billed - SETTLE_TOLERANCE_KES);
  const paidByDue = sum(pays.filter((p) => dayNo(p.at) <= dueDay).map((p) => p.amount));
  const ratio = billed > 0 ? clamp01(paidByDue / billed) : 0;
  let cum = 0, settledAt: number | null = null;
  if (billed > 0) for (const p of pays) { cum += p.amount; if (cum >= target) { settledAt = p.at; break; } }
  else if (pays.length) settledAt = pays[0].at;

  let status: Status, dpd = 0, daysEarly = 0;
  const settledDay = settledAt === null ? null : dayNo(settledAt);
  if (settledDay !== null) {
    dpd = Math.max(0, settledDay - dueDay); daysEarly = Math.max(0, dueDay - settledDay);
    status = settledDay < dueDay ? "early" : settledDay === dueDay ? "on_time" : "late";
  } else if (dueDay >= today) {
    status = "pending";
  } else {
    dpd = today - dueDay; status = paid > 0 ? "partial" : "unpaid";
  }
  const ageMonths = Math.max(0, (today - dueDay) / 30.4);
  const recency = ageMonths <= 6 ? 1 : ageMonths <= 12 ? 0.8 : ageMonths <= 24 ? 0.6 : 0.4;
  return {
    id: o.id, month: o.month, due: dayIso(dueDay), billed, paid, outstanding: r2(Math.max(0, billed - paid)), status, dpd, daysEarly,
    settled: settledDay === null ? null : dayIso(settledDay), paidRatioAtDue: r2(ratio), verified: o.verified,
    weight: recency * (o.verified ? 1 : 0.5), points: status === "pending" ? 0 : pointsFor(status, dpd, billed > 0 ? clamp01(paid / billed) : 0),
  };
}

/**
 * Data health 0..100 = freshness (50) + history length (50). Rent is monthly, so "fresh" means activity within about a month.
 * `lastActivityAt`: newest payment, due date already passed, or record update. `lastSyncAt`: newest cloud sync of the source
 * landlord; a source that has not synced for over 14 days cannot be fresher than its sync.
 */
export function dataHealth(p: { months: number; lastActivityAt: number | null; lastSyncAt?: number | null }, now: number): Health {
  let age: number | null = p.lastActivityAt === null ? null : Math.max(0, Math.floor((now - p.lastActivityAt) / DAY));
  if (age !== null && p.lastSyncAt) { const s = Math.max(0, Math.floor((now - p.lastSyncAt) / DAY)); if (s > 14) age = Math.max(age, s); }
  const freshnessPts = age === null ? 0 : age <= 35 ? 50 : age <= 65 ? 38 : age <= 95 ? 24 : age <= 185 ? 10 : 0;
  const historyPts = Math.round(50 * Math.min(1, Math.max(0, p.months) / 12));
  const score = freshnessPts + historyPts;
  return { score, band: score >= 70 ? "healthy" : score >= 40 ? "fair" : "weak", freshnessPts, historyPts, ageDays: age, months: p.months };
}

export const gradeOf = (s: number): Grade => (s >= 750 ? "A" : s >= 680 ? "B" : s >= 600 ? "C" : s >= 520 ? "D" : "E");
export const riskOf = (s: number): Risk => (s >= 680 ? "low" : s >= 560 ? "medium" : "high");
export const recommendationOf = (s: number): Recommendation => (s >= 720 ? "approve" : s >= 640 ? "conditional" : s >= 560 ? "review" : "decline");
export const GRADE_TEXT: Record<Grade, string> = { A: "Excellent", B: "Good", C: "Fair", D: "Weak", E: "High risk" };

const EMPTY_METRICS: Metrics = {
  onTimeRate: 0, graceRate: 0, earlyRate: 0, lateRate: 0, partialRate: 0, avgDpd: 0, maxDpd: 0, avgDaysEarly: 0, collectionRate: 0, avgPaidRatioAtDue: 0,
  openCount: 0, openAmount: 0, maxOpenDpd: 0, longestMissStreak: 0, consistency: 0, trend: "stable", avgMonthlyBilled: 0,
  buckets: { d1_7: 0, d8_30: 0, d31_60: 0, d61_90: 0, d90p: 0 },
};

/** Score 300-850 from a tenant's obligations. Pending (not yet due) bills are shown nowhere in the rates and never scored. */
export function computeCredit(obligations: Obligation[], now: number): CreditResult {
  const all = obligations.filter((o) => o.billed > 0 && Number.isFinite(o.dueAt)).map((o) => evaluate(o, now)).sort((a, b) => a.due.localeCompare(b.due) || a.id.localeCompare(b.id));
  const rated = all.filter((r) => r.status !== "pending");
  const n = rated.length;
  const base = { modelVersion: MODEL_VERSION, asOf: now, rows: all.slice(-24) };
  const verifiedN = rated.filter((r) => r.verified).length;
  const basis = n === 0 ? "none" : verifiedN === n ? "platform" : verifiedN === 0 ? "manual" : "mixed";
  if (n === 0) {
    return { ...base, score: null, score100: null, grade: null, risk: null, recommendation: null, months: 0, verifiedShare: 0, basis, capped: null, metrics: EMPTY_METRICS,
      components: { history: 0, standing: 0, capacity: 0, depth: 0, behavior: 0, severity: 0 }, reasons: [{ code: "N01", text: "There is no billed and due rent history to score yet.", impact: "negative" }] };
  }

  const wsum = sum(rated.map((r) => r.weight));
  const wavg = (f: (r: Rated) => number) => (wsum > 0 ? sum(rated.map((r) => r.weight * f(r))) / wsum : 0);
  const settled = rated.filter((r) => r.settled !== null);
  const open = rated.filter((r) => r.status === "partial" || r.status === "unpaid");
  const late = rated.filter((r) => r.dpd >= 1);
  const totalBilled = sum(rated.map((r) => r.billed));
  const collectionRate = totalBilled > 0 ? sum(rated.map((r) => Math.min(r.paid, r.billed))) / totalBilled : 0;
  const avgPaidRatioAtDue = wavg((r) => r.paidRatioAtDue);
  const openAmount = r2(sum(open.map((r) => r.outstanding)));
  const maxOpenDpd = open.reduce((m, r) => Math.max(m, r.dpd), 0);
  const avgMonthlyBilled = totalBilled / n;
  const offsets = settled.map((r) => (r.status === "early" ? -r.daysEarly : r.dpd));
  const mean = offsets.length ? sum(offsets) / offsets.length : 0;
  const std = offsets.length > 1 ? Math.sqrt(sum(offsets.map((x) => (x - mean) ** 2)) / offsets.length) : 0;
  // predictability only earns credit when the tenant is also prompt: paying 12 days late every month is steady, not good
  const consistency = settled.length >= 3 ? clamp01(1 - std / 10) * clamp01(1 - Math.max(0, mean) / 15) : 0.5;
  const earlyRate = rated.filter((r) => r.status === "early").length / n;
  const partialRate = rated.filter((r) => r.paidRatioAtDue > 0 && r.paidRatioAtDue < 0.995 && r.dpd >= 1).length / n;

  let streak = 0, longestMissStreak = 0;
  for (const r of rated) { if (r.dpd > 30) { streak++; longestMissStreak = Math.max(longestMissStreak, streak); } else streak = 0; }

  const avgPts = (rs: Rated[]) => (rs.length ? sum(rs.map((r) => r.points)) / rs.length : 0);
  const recent = rated.slice(-6), previous = rated.slice(-12, -6);
  const trend: Trend = n >= 9 && previous.length >= 3 ? (avgPts(recent) - avgPts(previous) > 0.1 ? "improving" : avgPts(recent) - avgPts(previous) < -0.1 ? "declining" : "stable") : "stable";

  const buckets = { d1_7: 0, d8_30: 0, d31_60: 0, d61_90: 0, d90p: 0 };
  for (const r of late) { if (r.dpd <= 7) buckets.d1_7++; else if (r.dpd <= 30) buckets.d8_30++; else if (r.dpd <= 60) buckets.d31_60++; else if (r.dpd <= 90) buckets.d61_90++; else buckets.d90p++; }

  const history = wavg((r) => r.points);
  const ageFactor = Math.min(1, maxOpenDpd / 14), ratio = avgMonthlyBilled > 0 ? Math.min(1, openAmount / avgMonthlyBilled) : 0;
  const standing = open.length === 0 ? 1 : Math.max(0, 1 - 0.55 * ratio * ageFactor - 0.45 * Math.min(1, maxOpenDpd / 90));
  const capacity = 0.5 * collectionRate + 0.5 * avgPaidRatioAtDue;
  const depth = Math.min(1, n / 24);
  const trendPts = trend === "improving" ? 1 : trend === "stable" ? 0.6 : 0.1;
  const behavior = 0.4 * consistency + 0.3 * Math.min(1, earlyRate / 0.5) + 0.3 * trendPts;
  const severity = 1 - Math.min(1, rated.filter((r) => r.dpd > 60).length / 2);

  const composite = 0.4 * history + 0.25 * standing + 0.1 * capacity + 0.1 * depth + 0.1 * behavior + 0.05 * severity;
  let score = Math.round(300 + 550 * clamp01(composite));
  let capped: string | null = null;
  const cap = (limit: number, why: string) => { if (score > limit) { score = limit; capped = why; } };
  if (n < 3) cap(600, "Fewer than 3 months of history"); else if (n < 6) cap(680, "Fewer than 6 months of history"); else if (n < 12) cap(760, "Fewer than 12 months of history");
  if (maxOpenDpd > 90) cap(520, "Rent over 90 days overdue"); else if (maxOpenDpd > 60) cap(580, "Rent over 60 days overdue"); else if (maxOpenDpd > 30) cap(640, "Rent over 30 days overdue");
  const graceShare = rated.filter((r) => r.dpd <= 3 && r.status !== "unpaid" && r.status !== "partial").length / n;
  if (n >= 6 && graceShare < 0.5) cap(679, "Fewer than half of payments were made within 3 days of the due date");
  if (basis === "manual") cap(640, "History supplied manually and not verified by the platform");

  const metrics: Metrics = {
    onTimeRate: r2(rated.filter((r) => r.status === "early" || r.status === "on_time").length / n), graceRate: r2(rated.filter((r) => r.dpd <= 3 && r.status !== "unpaid" && r.status !== "partial").length / n),
    earlyRate: r2(earlyRate), lateRate: r2(late.length / n), partialRate: r2(partialRate), avgDpd: r2(late.length ? sum(late.map((r) => r.dpd)) / late.length : 0), maxDpd: late.reduce((m, r) => Math.max(m, r.dpd), 0),
    avgDaysEarly: r2(rated.filter((r) => r.status === "early").length ? sum(rated.filter((r) => r.status === "early").map((r) => r.daysEarly)) / rated.filter((r) => r.status === "early").length : 0),
    collectionRate: r2(collectionRate), avgPaidRatioAtDue: r2(avgPaidRatioAtDue), openCount: open.length, openAmount, maxOpenDpd, longestMissStreak, consistency: r2(consistency), trend,
    avgMonthlyBilled: r2(avgMonthlyBilled), buckets,
  };

  const reasons: Reason[] = [];
  const neg = (code: string, text: string) => reasons.push({ code, text, impact: "negative" });
  const pos = (code: string, text: string) => reasons.push({ code, text, impact: "positive" });
  if (open.length) neg("R02", `${open.length} bill${open.length === 1 ? " is" : "s are"} overdue, KES ${openAmount.toLocaleString("en-KE")} outstanding, the oldest ${maxOpenDpd} days past due.`);
  if (buckets.d31_60 + buckets.d61_90 + buckets.d90p > 0) neg("R08", `${buckets.d31_60 + buckets.d61_90 + buckets.d90p} payment${buckets.d31_60 + buckets.d61_90 + buckets.d90p === 1 ? " was" : "s were"} more than 30 days late.`);
  if (buckets.d1_7 + buckets.d8_30 >= 2) neg("R01", `${buckets.d1_7 + buckets.d8_30} payments were made 1 to 30 days late.`);
  if (partialRate >= 0.15) neg("R03", `Rent was only partly paid by the due date in ${Math.round(partialRate * 100)}% of months.`);
  if (n < 12) neg("R04", `Short history: ${n} month${n === 1 ? "" : "s"} of rated rent.`);
  if (trend === "declining") neg("R07", "Payment behaviour has worsened over the last 6 months.");
  if (collectionRate < 0.9) neg("R06", `Only ${Math.round(collectionRate * 100)}% of the rent billed has been paid.`);
  if (basis !== "platform") neg("R09", basis === "manual" ? "All history was typed in by the requester and is unverified." : "Part of the history was typed in by the requester and is unverified.");
  if (rated.filter((r) => r.status === "early" || r.status === "on_time").length === n && n >= 6) pos("P01", `Every one of ${n} rated bills was paid on or before the due date.`);
  else if (metrics.onTimeRate >= 0.85 && n >= 6) pos("P02", `${Math.round(metrics.onTimeRate * 100)}% of bills were paid on or before the due date.`);
  if (earlyRate >= 0.3) pos("P03", `${Math.round(earlyRate * 100)}% of bills were paid early, on average ${metrics.avgDaysEarly} days before the due date.`);
  if (trend === "improving") pos("P04", "Payment behaviour has improved over the last 6 months.");
  if (open.length === 0 && n >= 3) pos("P05", "No rent is overdue today.");

  return {
    ...base, score, score100: Math.round((score - 300) / 5.5), grade: gradeOf(score), risk: riskOf(score), recommendation: recommendationOf(score), months: n,
    verifiedShare: r2(verifiedN / n), basis, capped, metrics, reasons,
    components: { history: Math.round(history * 100), standing: Math.round(standing * 100), capacity: Math.round(capacity * 100), depth: Math.round(depth * 100), behavior: Math.round(behavior * 100), severity: Math.round(severity * 100) },
  };
}
