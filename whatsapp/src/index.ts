// functions/src/index.ts - TypeScript Version with South Africa Region
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { onTaskDispatched } from 'firebase-functions/v2/tasks';
import { getFunctions } from 'firebase-admin/functions';
import { JOB_QUEUE } from './jobQueue';
import { CallableRequest, HttpsError, onCall, onRequest } from 'firebase-functions/v2/https';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import * as admin from 'firebase-admin';
import axios from 'axios';
import { Readable } from "stream";
import crypto from 'crypto';
import { checkSafaricomPhone, toMsisdn } from './phone/safaricom';
import { renewedExpiry } from './subscriptionExpiry';
import { allocateOwnerIdFor } from './ownerId';
import {
  attachShortLink, buildShortUrl, isAllowedRedirectTarget, newShortCode, parseShortCode,
} from './shortLink';
import {
  createDeskdelegate, createDeskScheduleRunner, resolveSubscriptionAttribution, firestoreAttributionDeps,
  type DeskSmsWiring,
} from './desk';
import { firstName } from './dear';
import { issueInvoiceReceipt } from './receipts/invoiceReceipt';
import { COMMS_SENDER_ID, COMMS_MAX_COMPOSED, COMMS_MAX_RECIPIENTS, COMMS_TYPES, COMMS_KINDS, composeComms, commsCredits, type CommsType, type CommsKind } from './comms';
import { BUNDLE_SECRETS, bundleSecret } from './secretsBundle';

// Initialize Firebase Admin SDK
if (getApps().length === 0) {
    initializeApp();
}
const db = getFirestore();

const PAYSTACK_SECRET_KEY = bundleSecret('PAYSTACK_SECRET_KEY');
const PAYSTACK_API_BASE = "https://api.paystack.co";

// Configuration - Replace with your actual values
// Meta credentials come from the secret bundle (keys ACCESS_TOKEN and PHONE_NUMBER_ID), read at call time: the bundle
// has no value while the module loads, and there is no .env. Any function that reaches WhatsApp must bind BUNDLE_SECRETS.
const WHATSAPP_ACCESS_TOKEN = bundleSecret('ACCESS_TOKEN');
const WHATSAPP_PHONE_NUMBER_ID = bundleSecret('PHONE_NUMBER_ID');
const WHATSAPP_CONFIG = {
    get ACCESS_TOKEN() { return WHATSAPP_ACCESS_TOKEN.value(); },
    get PHONE_NUMBER_ID() { return WHATSAPP_PHONE_NUMBER_ID.value(); },
    VERSION: 'v23.0',
    BASE_URL: 'https://graph.facebook.com'
};

// Template names from your Meta account
const TEMPLATES = {
    NEW_INVOICE: 'invoice',
    OVERDUE: 'payment_overdue_1',
    PAYMENT_SUCCESS: 'payment_confirmation_2',
    SUBSCRIPTION: 'subscription',
    APP_CONSENT: 'app_consent', // New template for consent
};

// Rate limiting configuration
const RATE_LIMITS = {
    MESSAGES_PER_MINUTE: 50,
    MESSAGES_PER_HOUR: 1000,
    RETRY_DELAY_MS: 5000,
    MAX_RETRIES: 3
};

// User tier limits and permissions
const TIER_PERMISSIONS: Record<string, string[]> = {
    free: ['invoice'],
    low: ['invoice'],
    solo: ['invoice', 'overdue'],
    business: ['invoice', 'overdue'],
    pro: ['invoice', 'overdue', 'payment'],
    enterprise: ['invoice', 'overdue', 'payment']
};

// Rate limiting store (in production, use Redis or Firestore)
const rateLimitStore = new Map<string, { count: number; resetTime: number }>();

// Cleanup rate limit store every hour
// setInterval(() => {
//     const now = Date.now();
//     for (const [key, value] of rateLimitStore.entries()) {
//         if (now > value.resetTime) {
//             rateLimitStore.delete(key);
//         }
//     }
// }, 60 * 60 * 1000);
interface ProcessWebSubscriptionRequest {
  userId: string;
  userName: string;
  email: string;
  phone: string;
  planId: string;
  planName: string;
  billingCycle: 'monthly' | 'annual';
  /** Ignored for charging — the price is looked up server-side (plans/{planId}_{billingCycle}). Rejected if it disagrees. */
  amount?: number;
  /** Ignored — 30 (monthly) or 365 (annual), decided server-side. */
  daysToAdd?: number;
  // NOTE: no client-supplied agent. Commission attribution is resolved on the server (see ./desk/attribution.ts).
}



// ============================================================
// SMS LAYER — HostPinnacle Bulk SMS
// Drop-in additions/replacements for your existing functions file.
// ============================================================
// WHAT CHANGED:
//   - Added SMS_CONFIG and SMS_TEMPLATES (add your .env vars)
//   - Added sanitizeSmsText() utility
//   - Added buildSmsMessage() — builds the 3 transactional templates
//   - Added sendHostPinnacleSms() — core low-level sender
//   - Added sendSmsWithWhatsAppFallback() — SMS first, WhatsApp if SMS fails
//     (checks user.tokens before attempting SMS)
//   - Added exported `sendSMS` onCall Cloud Function — universal,
//     callable from UI for custom messages / bulk numbers
//   - REPLACED: sendNewInvoiceNotification()
//   - REPLACED: sendPaymentSuccessNotification()
//   - REPLACED: sendOverdueNotification()
//   All other functions in your file are UNCHANGED.
// ============================================================

// HostPinnacle credentials now come from Secret Manager instead of a committed
// .env file. sendPmsSms and sendSMS below (the only two exported functions that
// reach sendHostPinnacleSms) each list these four in their `secrets: [...]` array.
const HP_SMS_USERID   = bundleSecret("HP_SMS_USERID");
const HP_SMS_PASSWORD = bundleSecret("HP_SMS_PASSWORD");
const HP_SMS_APIKEY   = bundleSecret("HP_SMS_APIKEY");
const HP_SMS_SENDERID = bundleSecret("HP_SMS_SENDERID");

const SMS_CONFIG = {
    API_URL:   "https://smsportal.hostpinnacle.co.ke/SMSApi/send",
    MAX_LENGTH: 400,
};

// Human-readable message type labels used inside SMS text bodies.
// No template IDs needed — HostPinnacle transactional sends are free-form text.
const SMS_TEMPLATES = {
    NEW_INVOICE:     "new_invoice",
    OVERDUE:         "overdue",
    PAYMENT_SUCCESS: "payment_success",
} as const;

type SmsTemplateKey = typeof SMS_TEMPLATES[keyof typeof SMS_TEMPLATES];

// ─── UTILITIES ───────────────────────────────────────────────────────────────

/**
 * Strip emoji / non-GSM characters and trim to max 300 chars.
 * GSM-7 safe: printable ASCII + common punctuation only.
 */
function sanitizeSmsText(text: string): string {
    // Remove emoji and non-Latin extended characters (outside GSM-7 basic charset)
    const stripped = text
        .replace(/[\u{1F000}-\u{1FFFF}]/gu, "")   // emoji blocks
        .replace(/[\u{2600}-\u{27BF}]/gu, "")      // misc symbols / dingbats
        .replace(/[^\x20-\x7E\xA0-\xFF]/gu, "")   // keep printable Latin-1 only
        .replace(/\s+/g, " ")                       // collapse whitespace
        .trim();

    return stripped.length > SMS_CONFIG.MAX_LENGTH
        ? stripped.substring(0, SMS_CONFIG.MAX_LENGTH - 3) + "..."
        : stripped;
}

/**
 * Normalise a Kenyan phone number to 254XXXXXXXXX (no +, no spaces).
 * Identical logic to what you already use for WhatsApp.
 */
function normalizeSmsPhone(raw: string | number): string {
    // Accepts numbers too: a phone stored as a number (701234567, leading 0 lost) used to throw here.
    return toMsisdn(raw);
}





// ============================================================================
// sendPnsSms — property-management tenant messaging (rename to sendPmsSms if
// "pns" here was meant as PMS; the code is identical either way).
//
// Distinct from the generic sendSMS above: this one enforces a strict
// whitelist (rejects, never silently strips), composes a mandatory
// "Dear {name}, ... - {signature}" wrapper server-side, and prices tokens
// on the FINAL composed message (greeting + body + signature), not the raw
// typed text — the sender ID is global, so every message must be
// traceable back to whoever sent it. Reuses normalizeSmsPhone and
// sendHostPinnacleSms already defined above.
// ============================================================================

const SMS_CHARS_PER_TOKEN = 150;

// Printable, GSM-safe basic Latin text only: letters, digits, spaces, and a
// small set of everyday punctuation. No emoji, no symbols, no line breaks.
const ALLOWED_SMS_BODY_REGEX = /^[A-Za-z0-9 .,'\-!?():\/]*$/;

// Catches http(s)://, www., and bare domain-looking strings (e.g. "bit.ly").
const LINK_PATTERN = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|co|ke|net|org|io|ly|me)\b)/i;

function validateStrictSmsBody(raw: string): { valid: boolean; reason?: string } {
  if (!raw || !raw.trim()) {
    return { valid: false, reason: "Message cannot be empty." };
  }
  if (LINK_PATTERN.test(raw)) {
    return { valid: false, reason: "Links are not allowed in SMS messages." };
  }
  if (!ALLOWED_SMS_BODY_REGEX.test(raw)) {
    return {
      valid: false,
      reason: "Message contains characters that are not allowed (no emojis, symbols, or special characters).",
    };
  }
  return { valid: true };
}

function tokensForMessage(fullMessage: string): number {
  return Math.max(1, Math.ceil(fullMessage.length / SMS_CHARS_PER_TOKEN));
}

interface SendPmsSmsRecipient {
  name: string;  // recipient name — used for the "Dear {name}," greeting
  phone: string; // any raw format — normalised server-side
}

interface SendPmsSmsRequest {
  recipients: SendPmsSmsRecipient[]; // one tenant, or every tenant in a property
  message: string;                   // body ONLY — greeting + signature are added here, not by the client
  propertyId?: string;               // optional, for the audit log
}

export const sendPmsSms = onCall({
  timeoutSeconds: 60,
  memory: "256MiB",
  region: "africa-south1",
  cors: true,
  secrets: BUNDLE_SECRETS,
}, async (request: CallableRequest<SendPmsSmsRequest>) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "You must be logged in to send SMS.");
  }

  const userId = request.auth.uid;
  const { recipients, message, propertyId } = request.data;

  if (!Array.isArray(recipients) || recipients.length === 0) {
    throw new HttpsError("invalid-argument", "At least one recipient is required.");
  }
  if (recipients.length > 200) {
    throw new HttpsError("invalid-argument", "Maximum 200 recipients per send.");
  }
  for (const r of recipients) {
    if (!r?.phone || !r?.name) {
      throw new HttpsError("invalid-argument", "Each recipient needs a name and a phone number.");
    }
  }

  const bodyCheck = validateStrictSmsBody(message);
  if (!bodyCheck.valid) {
    throw new HttpsError("invalid-argument", bodyCheck.reason || "Invalid message.");
  }

  // ── Sender signature: company name if set, else the account name — plus their phone.
  // The sender ID with HostPinnacle is a single shared/global ID, so this signature
  // is the only way a recipient can tell who actually sent the message.
  const userSnap = await db.collection("users").doc(userId).get();
  if (!userSnap.exists) {
    throw new HttpsError("not-found", "User not found.");
  }
  const userData = userSnap.data() || {};
  const senderName = String(userData.company?.name || userData.name || "Property Manager");
  const senderPhone = String(userData.phone || "");
  const signature = senderPhone ? `${senderName}, ${senderPhone}` : senderName;

  // ── Compose the final per-recipient message and validate the WHOLE thing —
  // greeting + body + signature — since a tenant name with a stray character
  // would otherwise slip through a body-only check.
  const composed: Array<{ recipient: SendPmsSmsRecipient; mobile: string; fullMessage: string; tokensNeeded: number }> = [];

  for (const r of recipients) {
    const nameCheck = validateStrictSmsBody(r.name);
    if (!nameCheck.valid) {
      throw new HttpsError("invalid-argument", `Recipient name "${r.name}" contains disallowed characters.`);
    }
    const fullMessage = `Dear ${firstName(r.name)}, ${message.trim()} - ${signature}`;
    const finalCheck = validateStrictSmsBody(fullMessage);
    if (!finalCheck.valid) {
      throw new HttpsError("invalid-argument", finalCheck.reason || "Composed message is invalid.");
    }
    composed.push({
      recipient: r,
      mobile: normalizeSmsPhone(r.phone),
      fullMessage,
      tokensNeeded: tokensForMessage(fullMessage),
    });
  }

  const totalTokensNeeded = composed.reduce((sum, c) => sum + c.tokensNeeded, 0);

  // ── Reserve credits atomically up front, same pattern as sendSMS above ──
  const userRef = db.collection("users").doc(userId);
  const tokensAvailable: number = userData.tokens ?? 0;

  if (tokensAvailable < totalTokensNeeded) {
    throw new HttpsError(
      "resource-exhausted",
      `Insufficient SMS credits. Required: ${totalTokensNeeded}, available: ${tokensAvailable}.`
    );
  }

  await userRef.update({
    tokens: admin.firestore.FieldValue.increment(-totalTokensNeeded),
  });

  // ── Send to each recipient, refunding credits for any that fail ──
  const results: Array<{ name: string; number: string; success: boolean; tokensUsed: number; error?: string }> = [];
  let tokensToRefund = 0;

  for (const c of composed) {
    const result = await sendHostPinnacleSms({ mobile: c.mobile, message: c.fullMessage });
    results.push({
      name: c.recipient.name,
      number: c.mobile,
      success: result.success,
      tokensUsed: result.success ? c.tokensNeeded : 0,
      error: result.error,
    });
    if (!result.success) {
      tokensToRefund += c.tokensNeeded;
    }
  }

  if (tokensToRefund > 0) {
    await userRef.update({
      tokens: admin.firestore.FieldValue.increment(tokensToRefund),
    });
  }

  const successCount = results.filter((r) => r.success).length;

  // ── Audit log — purely Firestore, never touches the local SQLite database ──
  await db.collection("users").doc(userId).collection("sms-sent-log").add({
    propertyId: propertyId || null,
    recipientCount: recipients.length,
    tokensCharged: totalTokensNeeded - tokensToRefund,
    successCount,
    failCount: results.length - successCount,
    sentAt: admin.firestore.FieldValue.serverTimestamp(),
  });

  // ── Lifetime counter for the trial-stats banner (users/{uid}.smsSentTotal).
  // Cumulative across all time — never decremented, never touches SQLite.
  if (successCount > 0) {
    await userRef.update({
      smsSentTotal: admin.firestore.FieldValue.increment(successCount),
    });
  }

  return {
    success: successCount > 0,
    sent: successCount,
    failed: results.length - successCount,
    tokensCharged: totalTokensNeeded - tokensToRefund,
    results,
  };
});

























// ============================================================================
// sendCommsSms — Communications module (one-way SMS, sender ID SAMUHIA).
// Any team member with comms rights messages tenants, landlords, caretakers, agents or any
// number, one or many. Credits ALWAYS come from the HO (root account) pool; an office on a
// monthly cap (offices/{id}.smsTokenPolicy) is held to it. dryRun:true prices the batch
// live (nothing charged, nothing sent); a real send re-prices and reserves atomically, so
// it either has the credits for EVERY message or sends nothing.
// ============================================================================
interface CommsRecipient { name?: string; phone: string; kind: CommsKind }
interface CommsRequest { recipients: CommsRecipient[]; message: string; type: CommsType; dryRun?: boolean; requestId?: string }
const COMMS_ROLES = new Set(["owner", "manager", "office_admin", "agent"]);

export const sendCommsSms = onCall({
  timeoutSeconds: 120,
  memory: "256MiB",
  region: "africa-south1",
  cors: true,
  secrets: BUNDLE_SECRETS,
}, async (request: CallableRequest<CommsRequest>) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "You must be logged in to send SMS.");
  const uid = request.auth.uid;
  const tok = request.auth.token as Record<string, unknown>;
  const rootId = String(tok.agentId || uid);
  let role = String(tok.pmsRole || "owner");
  let officeId = String(tok.officeId || "HO");
  if (tok.role === "member") {   // team member: must be ACTIVE on this root; the member doc (not the token) decides role + office
    let found = false;
    for (const c of ["pms_staff", "pms_officers", "pms_agents"]) {
      const m = (await db.collection(c).doc(uid).get()).data();
      if (m && m.rootId === rootId && m.status === "active") { role = String(m.role || role); officeId = String(m.officeId || officeId); found = true; break; }
    }
    if (!found) throw new HttpsError("permission-denied", "You are not an active member of this account.");
  }
  if (!COMMS_ROLES.has(role)) throw new HttpsError("permission-denied", "Your role cannot send messages.");

  const { recipients, message, type, dryRun, requestId } = request.data || ({} as CommsRequest);
  if (!COMMS_TYPES.includes(type)) throw new HttpsError("invalid-argument", "Unknown message type.");
  if (!Array.isArray(recipients) || recipients.length === 0) throw new HttpsError("invalid-argument", "At least one recipient is required.");
  if (recipients.length > COMMS_MAX_RECIPIENTS) throw new HttpsError("invalid-argument", `Maximum ${COMMS_MAX_RECIPIENTS} recipients per send.`);
  const bodyCheck = validateStrictSmsBody(message);
  if (!bodyCheck.valid) throw new HttpsError("invalid-argument", bodyCheck.reason || "Invalid message.");
  if (!dryRun && !/^[\w-]{8,64}$/.test(String(requestId || ""))) throw new HttpsError("invalid-argument", "requestId is required.");

  const rootRef = db.collection("users").doc(rootId);
  const rootSnap = await rootRef.get();
  if (!rootSnap.exists) throw new HttpsError("not-found", "Account not found.");
  const rd = rootSnap.data() || {};
  const senderPhone = String(rd.phone || "");
  const senderName = String(rd.company?.name || rd.name || "Property Manager");
  const signature = senderPhone ? `${senderName}, ${senderPhone}` : senderName;

  // Compose + validate every message (whole text, size-capped), dedupe numbers, skip bad numbers.
  const composed: Array<{ r: CommsRecipient; mobile: string; text: string; credits: number }> = [];
  const skipped: Array<{ name: string; reason: string }> = [];
  const seen = new Set<string>();
  for (const r of recipients) {
    const kind: CommsKind = COMMS_KINDS.includes(r?.kind) ? r.kind : "other";
    let mobile = "";
    try { mobile = normalizeSmsPhone(r?.phone); } catch { mobile = ""; }
    if (!/^254\d{9}$/.test(mobile)) { skipped.push({ name: String(r?.name || r?.phone || "?"), reason: "Invalid phone number" }); continue; }
    if (seen.has(mobile)) { skipped.push({ name: String(r?.name || mobile), reason: "Duplicate number" }); continue; }
    const { core, text } = composeComms({ name: r.name, kind, type, body: message, signature });
    const check = validateStrictSmsBody(core);
    if (!check.valid) throw new HttpsError("invalid-argument", check.reason || "Composed message is invalid.");
    if (text.length > COMMS_MAX_COMPOSED) throw new HttpsError("invalid-argument", `Message too long: ${text.length} characters, maximum is ${COMMS_MAX_COMPOSED} including greeting, signature and links.`);
    seen.add(mobile);
    composed.push({ r: { ...r, kind }, mobile, text, credits: commsCredits(text) });
  }
  if (composed.length === 0) throw new HttpsError("invalid-argument", "No valid phone numbers among the recipients.");
  const need = composed.reduce((s, c) => s + c.credits, 0);

  const month = new Date().toISOString().slice(0, 7);
  const officeRef = officeId !== "HO" ? rootRef.collection("offices").doc(officeId) : null;
  const usageRef = officeRef ? officeRef.collection("smsUsage").doc(month) : null;
  const capLeftOf = (o: FirebaseFirestore.DocumentSnapshot | null, u: FirebaseFirestore.DocumentSnapshot | null): number | null => {
    const pol = o?.get("smsTokenPolicy");
    return pol && typeof pol === "object" && Number.isFinite(pol.monthlyCap) ? Number(pol.monthlyCap) - Number(u?.get("used") || 0) : null;
  };

  if (dryRun) {
    const [o, u] = await Promise.all([officeRef ? officeRef.get() : null, usageRef ? usageRef.get() : null]);
    const available = Number(rd.tokens || 0);
    const capLeft = capLeftOf(o, u);
    return {
      dryRun: true, ok: available >= need && (capLeft === null || capLeft >= need),
      recipients: composed.length, skipped, tokensNeeded: need, available, capLeft,
      longest: composed.reduce((m, c) => Math.max(m, c.text.length), 0), senderId: COMMS_SENDER_ID, signature,
    };
  }

  const batchRef = rootRef.collection("commsBatches").doc(String(requestId));
  await db.runTransaction(async (tx) => {
    const [root, o, u, b] = await Promise.all([tx.get(rootRef), officeRef ? tx.get(officeRef) : null, usageRef ? tx.get(usageRef) : null, tx.get(batchRef)]);
    if (b.exists) throw new HttpsError("already-exists", "This batch was already submitted.");
    const available = Number(root.get("tokens") || 0);
    if (available < need) throw new HttpsError("resource-exhausted", `Insufficient SMS credits. Required: ${need}, available: ${available}. Nothing was sent.`);
    const capLeft = capLeftOf(o, u);
    if (capLeft !== null && capLeft < need) throw new HttpsError("resource-exhausted", `Your office monthly SMS cap allows ${Math.max(0, capLeft)} more credits; this send needs ${need}. Nothing was sent.`);
    tx.update(rootRef, { tokens: admin.firestore.FieldValue.increment(-need) });
    if (usageRef) tx.set(usageRef, { used: admin.firestore.FieldValue.increment(need), month }, { merge: true });
    tx.set(batchRef, { type, officeId, sentBy: uid, role, recipientCount: composed.length, tokensReserved: need, status: "sending", createdAt: admin.firestore.FieldValue.serverTimestamp() });
  });

  const results: Array<{ name: string; kind: CommsKind; success: boolean; error?: string }> = [];
  let refund = 0;
  for (let i = 0; i < composed.length; i += 10) {
    const chunk = composed.slice(i, i + 10);
    const out = await Promise.all(chunk.map((c) => sendHostPinnacleSms({ mobile: c.mobile, message: c.text, senderId: COMMS_SENDER_ID })));
    out.forEach((res, j) => {
      const c = chunk[j];
      results.push({ name: String(c.r.name || c.mobile), kind: c.r.kind, success: res.success, error: res.error });
      if (!res.success) refund += c.credits;
    });
  }
  if (refund > 0) {
    await rootRef.update({ tokens: admin.firestore.FieldValue.increment(refund) });
    if (usageRef) await usageRef.set({ used: admin.firestore.FieldValue.increment(-refund), month }, { merge: true });
  }
  const sent = results.filter((r) => r.success).length;
  await batchRef.update({ status: "done", sent, failed: results.length - sent, tokensCharged: need - refund, finishedAt: admin.firestore.FieldValue.serverTimestamp() });
  await rootRef.collection("sms-sent-log").add({
    propertyId: null, recipientCount: composed.length, tokensCharged: need - refund, successCount: sent, failCount: results.length - sent,
    sentAt: admin.firestore.FieldValue.serverTimestamp(), via: "comms", commsType: type, sentBy: uid, officeId,
  });
  if (sent > 0) await rootRef.update({ smsSentTotal: admin.firestore.FieldValue.increment(sent) });
  return { success: sent > 0, sent, failed: results.length - sent, skipped, tokensCharged: need - refund, results };
});

// ============================================================================
// syncMemberPlans — team members (office admins, agents, ...) INHERIT the head office plan.
// Their own users/{nationalId} stub always carries the HO's tier, type, storage, trial flag and
// subscriptionExpiry. Fires on (a) a ROOT account whose plan fields changed (payment, renewal,
// expiry downgrade, admin edit) -> restamps every active member; (b) a member stub that is
// created or edited -> restamps it from its root. Idempotent: it only writes when something
// differs, so the stub write it causes ends the chain.
// ============================================================================
const PLAN_FIELDS = ["tier", "type", "storage", "isTrial", "subscriptionExpiry", "subscriptionExpiredAt", "planName", "isPremium"] as const;
const MEMBER_COLLECTIONS = ["pms_staff", "pms_officers", "pms_agents"];
const planVal = (v: unknown): string => {
  const t = v as { toMillis?: () => number } | null | undefined;
  return v === undefined || v === null ? "" : typeof t?.toMillis === "function" ? `t${t.toMillis()}` : JSON.stringify(v);
};
const isMemberStub = (d: FirebaseFirestore.DocumentData | undefined): boolean => !!d && (!!d.memberOf || d.creationType === "member");

async function stampPlanFromRoot(ref: FirebaseFirestore.DocumentReference, stub: FirebaseFirestore.DocumentData, rootId: string, root: FirebaseFirestore.DocumentData): Promise<void> {
  const patch: Record<string, unknown> = {};
  for (const f of PLAN_FIELDS) {
    if (planVal(root[f]) === planVal(stub[f])) continue;
    patch[f] = root[f] === undefined || root[f] === null ? admin.firestore.FieldValue.delete() : root[f];
  }
  if (Object.keys(patch).length === 0) return;
  patch.planInheritedFrom = rootId;
  await ref.set(patch, { merge: true });
}

export const syncMemberPlans = onDocumentWritten({
  document: "users/{uid}",
  region: "africa-south1",
}, async (event) => {
  const after = event.data?.after;
  if (!after?.exists) return;
  const uid = event.params.uid as string;
  const d = after.data() || {};

  if (isMemberStub(d)) {   // a member stub: pull the plan from its root
    let rootId = typeof d.memberOf === "string" || typeof d.memberOf === "number" ? String(d.memberOf) : "";
    if (!rootId || rootId === uid || rootId === "true") {
      rootId = "";
      for (const c of MEMBER_COLLECTIONS) {
        const q = await db.collection(c).where("nationalId", "==", uid).limit(5).get();
        const m = q.docs.map((x) => x.data()).find((x) => x.status !== "removed" && x.rootId);
        if (m) { rootId = String(m.rootId); break; }
      }
    }
    if (!rootId || rootId === uid) return;
    const root = (await db.collection("users").doc(rootId).get()).data();
    if (root && !isMemberStub(root)) await stampPlanFromRoot(after.ref, d, rootId, root);
    return;
  }

  // A root account: act only when a plan field changed.
  const before = event.data?.before?.data() || {};
  if (!PLAN_FIELDS.some((f) => planVal(before[f]) !== planVal(d[f]))) return;
  const ids = new Set<string>();
  for (const c of MEMBER_COLLECTIONS) {
    const q = await db.collection(c).where("rootId", "==", uid).get();
    q.docs.forEach((x) => { const m = x.data(); if (m.status !== "removed") { ids.add(x.id); if (m.nationalId) ids.add(String(m.nationalId)); } });
  }
  ids.delete(uid);
  for (const id of ids) {
    const ref = db.collection("users").doc(id);
    const snap = await ref.get();
    if (snap.exists && isMemberStub(snap.data())) await stampPlanFromRoot(ref, snap.data() || {}, uid, d);
  }
});

// ─── TRANSACTIONAL SMS TEMPLATES ─────────────────────────────────────────────
// Plain-text, max 300 chars, no emoji.
// These mirror the 3 WhatsApp templates but adapted for SMS constraints.

function buildSmsMessage(
    type: SmsTemplateKey,
    params: Record<string, string>
): string {
    const SIGN = " PLOT YANGU";
    let msg = "";        // normal wording (without the signature)
    let compact = "";    // shorter wording, only used when a short link has to fit
    let label = "Invoice:";

    switch (type) {
        case SMS_TEMPLATES.NEW_INVOICE:
            // params: tenantName, billingMonth, propertyName, agentName, agentPhone, agentEmail
            msg = `Dear ${firstName(params.tenantName, "Tenant")}, your invoice for ${params.billingMonth} at ${params.propertyName} is ready. TOTAL AMOUNT: ${params.totalAmount}` +
                  ` Contact ${params.agentName} on ${params.agentPhone} for queries.`;
            compact = `Dear ${firstName(params.tenantName, "Tenant")}, invoice for ${params.billingMonth} at ${params.propertyName}: ${params.totalAmount}.` +
                      ` Queries: ${params.agentPhone}.`;
            break;

        case SMS_TEMPLATES.OVERDUE:
            // params: tenantName, outstandingAmount, daysOverdue, propertyName
            msg = `Dear ${firstName(params.tenantName, "Tenant")}, your rent at ${params.propertyName} is overdue by ${params.daysOverdue} day(s). ` +
                  ` Outstanding: ${params.outstandingAmount}. Please pay to avoid late fees.`;
            compact = `Dear ${firstName(params.tenantName, "Tenant")}, rent at ${params.propertyName} is ${params.daysOverdue} day(s) overdue.` +
                      ` Outstanding: ${params.outstandingAmount}. Pay to avoid late fees.`;
            break;

        case SMS_TEMPLATES.PAYMENT_SUCCESS:
            // params: tenantName, amountPaid, propertyUnit, balance (only for a part-payment)
            msg = `Dear ${firstName(params.tenantName, "Tenant")}, ${params.agentName} has received your payment of ${params.amountPaid} for ${params.propertyUnit}.` +
                  (params.balance ? ` Balance due: ${params.balance}.` : '') + ` Thank you!`;
            compact = `Dear ${firstName(params.tenantName, "Tenant")}, payment of ${params.amountPaid} for ${params.propertyUnit} received.` +
                  (params.balance ? ` Balance: ${params.balance}.` : '') + ` Thank you!`;
            label = "Receipt:";
            break;

        default:
            msg = `Dear User, you have a new notification from your property manager.`;
            compact = msg;
    }

    const base = sanitizeSmsText(msg + SIGN);

    // Optional short link (params.link). Added only if it fits the credit budget:
    // params.maxExtraTokens "0" = never costs more than the same SMS without the link.
    if (!params.link) return base;
    return attachShortLink({
        base,
        fullBody: msg,
        compactBody: compact,
        sign: SIGN,
        label,
        link: params.link,
        maxExtraTokens: params.maxExtraTokens !== undefined ? Number(params.maxExtraTokens) : undefined,
        sanitize: sanitizeSmsText,
    });
}

// --- SHORT INVOICE LINKS ------------------------------------------------------
// Returns https://plot.samuhia.co.ke/i/<code> for an invoice (created once, then reused),
// or null when there is no PDF yet / anything fails - the SMS is then sent without a link.
// Firestore: shortLinks/{code} = { userId, invoiceId, url, clicks, createdAt }
//            shortLinkIndex/{sha256(userId/invoiceId)} = { code }   (so we never mint twice)
// The redirect (invoiceLink, below) reads the invoice's *current* pdfUrl, so the same
// link keeps working when the PDF is regenerated (e.g. after the invoice is paid).
async function getInvoiceShortLink(invoice: any, invoiceLocalId: string): Promise<string | null> {
    try {
        const userId = invoice?.userId ? String(invoice.userId) : "";
        if (!userId || !invoiceLocalId || invoiceLocalId === "unknown") return null;
        if (invoice?.isPaid === true || invoice?.pdfStatus === "paid" || invoice?.status === "paid") return null;   // a paid invoice is never linked: the receipt is
        if (!isAllowedRedirectTarget(invoice?.pdfUrl)) return null;

        const idxRef = db.collection("shortLinkIndex")
            .doc(crypto.createHash("sha256").update(`${userId}/${invoiceLocalId}`).digest("hex"));
        const idx = await idxRef.get();
        const existing = idx.exists ? idx.data()?.code : null;
        if (typeof existing === "string" && existing) return buildShortUrl(existing);

        for (let attempt = 0; attempt < 5; attempt++) {
            const code = newShortCode();
            try {
                await db.collection("shortLinks").doc(code).create({
                    userId,
                    invoiceId: String(invoiceLocalId),
                    url: invoice.pdfUrl,
                    clicks: 0,
                    createdAt: FieldValue.serverTimestamp(),
                });
                await idxRef.set({ code });
                return buildShortUrl(code);
            } catch (e: any) {
                if (e?.code === 6 || /already exists/i.test(String(e?.message))) continue; // code taken, retry
                throw e;
            }
        }
        return null;
    } catch (error) {
        console.error("Short link creation failed, sending SMS without a link:", error);
        return null;
    }
}

// ─── CORE SENDER ─────────────────────────────────────────────────────────────

interface SmsSendOptions {
    /** Single number OR comma-separated list e.g. "254700000001,254700000002" */
    mobile: string;
    message: string;
    /** Optional: override default sender ID */
    senderId?: string;
    /** Skip duplicate suppression — useful for OTPs. Default: true (suppress) */
    duplicateCheck?: boolean;
}

interface SmsSendResult {
    success: boolean;
    /** Raw response from HostPinnacle */
    raw?: any;
    error?: string;
}

/**
 * Low-level HostPinnacle sender.
 * Returns { success: true } on HTTP 200 + non-error response code.
 * Never throws — callers decide what to do on failure.
 */
async function sendHostPinnacleSms(opts: SmsSendOptions): Promise<SmsSendResult> {
    try {
        const userid   = HP_SMS_USERID.value();
        const password = HP_SMS_PASSWORD.value();
        const apikey   = HP_SMS_APIKEY.value();
        const senderId = opts.senderId || HP_SMS_SENDERID.value();

        if (!userid || !apikey) {
            console.warn("HostPinnacle SMS credentials not configured — skipping SMS.");
            return { success: false, error: "SMS credentials not configured" };
        }

        const params = new URLSearchParams({
            userid,
            password,
            sendMethod:     "quick",
            mobile:         opts.mobile,
            msg:            opts.message,
            senderid:       senderId,
            msgType:        "text",
            duplicatecheck: opts.duplicateCheck === false ? "false" : "true",
            output:         "json",
        });

        const response = await axios.post(
            SMS_CONFIG.API_URL,
            params.toString(),
            {
                headers: {
                    "apikey":       apikey,
                    "Content-Type": "application/x-www-form-urlencoded",
                },
                timeout: 10_000,
            }
        );

        const data = response.data;
        console.log(`HostPinnacle SMS response for ${opts.mobile}:`, JSON.stringify(data));

        // HostPinnacle returns a top-level status field.
        // Treat anything other than explicit error codes as success.
        const isError =
            data?.status === "error" ||
            data?.ErrorCode !== undefined ||
            (typeof data?.status === "string" && data.status.toLowerCase().includes("fail"));

        if (isError) {
            return { success: false, raw: data, error: data?.message || "API error" };
        }

        return { success: true, raw: data };
    } catch (err: any) {
        const msg = err?.response?.data
            ? JSON.stringify(err.response.data)
            : err.message;
        console.error(`HostPinnacle SMS send error for ${opts.mobile}:`, msg);
        return { success: false, error: msg };
    }
}

// ─── SMS-FIRST, WHATSAPP-FALLBACK ─────────────────────────────────────────────

/**
 * Shared logic used by all 3 notification functions.
 *
 * Strategy:
 *   1. If user.tokens > 0  → try SMS via HostPinnacle and deduct 1 token on success.
 *   2. If SMS fails OR no tokens → fall through to WhatsApp (existing sendWhatsAppMessage call).
 *
 * `user.tokens` is an integer field you maintain on the user document.
 * Decrement is done with a Firestore transaction so concurrent calls are safe.
 */


async function sendSmsWithWhatsAppFallback(opts: {
    phone:        string;
    smsMessage:   string;
    userId:       string;
    sendWhatsApp: () => Promise<boolean>;
}): Promise<boolean> {
    const { phone, smsMessage, userId, sendWhatsApp } = opts;
    const mobile    = normalizeSmsPhone(phone);
    const sanitized = sanitizeSmsText(smsMessage);

    // Calculate tokens required: 1 token per 144 chars (ceiling division).
    // e.g. 144 chars = 1 token, 145 chars = 2 tokens, 288 = 2, 289 = 3 ...
    const tokensRequired = Math.ceil(sanitized.length / 144);

    let smsAttempted = false;
    let smsSent      = false;

    try {
        const userRef = db.collection("users").doc(userId);

        const tokenResult = await db.runTransaction(async (tx) => {
            const snap = await tx.get(userRef);
            if (!snap.exists) return { hadTokens: false, tokensRequired: 0 };

            const available: number = snap.data()?.tokens ?? 0;
            if (available < tokensRequired) {
                console.log(
                    `User ${userId} has ${available} token(s) but needs ${tokensRequired} — skipping SMS.`
                );
                return { hadTokens: false, tokensRequired };
            }

            // Reserve all required tokens atomically
            tx.update(userRef, {
                tokens: admin.firestore.FieldValue.increment(-tokensRequired),
            });
            return { hadTokens: true, tokensRequired };
        });

        if (tokenResult.hadTokens) {
            smsAttempted = true;
            const result = await sendHostPinnacleSms({ mobile, message: sanitized });

            if (result.success) {
                smsSent = true;
                console.log(
                    `SMS sent to ${mobile} for user ${userId} — deducted ${tokensRequired} token(s) ` +
                    `(${sanitized.length} chars).`
                );
                return true; // no WhatsApp needed
            }

            // SMS failed — refund all reserved tokens
            console.warn(
                `SMS failed for ${mobile}, refunding ${tokensRequired} token(s) and falling back to WhatsApp.`
            );
            await db.collection("users").doc(userId).update({
                tokens: admin.firestore.FieldValue.increment(tokensRequired),
            });
        } else {
            console.log(`User ${userId} has insufficient tokens — going straight to WhatsApp.`);
        }
    } catch (tokenErr) {
        console.error("Token transaction error, falling back to WhatsApp:", tokenErr);
        if (smsAttempted && !smsSent) {
            // Best-effort refund — fire-and-forget
            db.collection("users").doc(userId).update({
                tokens: admin.firestore.FieldValue.increment(tokensRequired),
            }).catch(() => {});
        }
    }

    console.log(`Sending WhatsApp fallback to ${phone} for user ${userId}`);
    return sendWhatsAppWithCredits(userId, sendWhatsApp);
}

// ─── WHATSAPP CREDIT BILLING ──────────────────────────────────────────────────
// WhatsApp messages were previously sent for free as an SMS fallback. They are
// now metered the same way SMS tokens are: reserved before sending, refunded
// if the send fails. Pro/Enterprise tiers pay 2 credits per WhatsApp message;
// every other tier pays 3. SMS pricing (tokensRequired above) is unchanged.
function creditsPerWhatsAppMessage(tier: string): number {
    return (tier === "pro" || tier === "enterprise") ? 2 : 3;
}

async function sendWhatsAppWithCredits(
    userId: string,
    sendWhatsApp: () => Promise<boolean>
): Promise<boolean> {
    const userRef = db.collection("users").doc(userId);
    let creditsReserved = 0;

    try {
        const reservation = await db.runTransaction(async (tx) => {
            const snap = await tx.get(userRef);
            if (!snap.exists) {
                return { ok: false, credits: 0 };
            }

            const data = snap.data() || {};
            const tier: string = data.tier || "free";
            const available: number = data.tokens ?? 0;
            const credits = creditsPerWhatsAppMessage(tier);

            if (available < credits) {
                console.log(
                    `User ${userId} has ${available} credit(s) but WhatsApp needs ${credits} ` +
                    `(tier=${tier}) — skipping WhatsApp send.`
                );
                return { ok: false, credits: 0 };
            }

            tx.update(userRef, { tokens: admin.firestore.FieldValue.increment(-credits) });
            return { ok: true, credits };
        });

        if (!reservation.ok) {
            return false;
        }
        creditsReserved = reservation.credits;

        const success = await sendWhatsApp();

        if (success) {
            console.log(`WhatsApp message sent for user ${userId} — deducted ${creditsReserved} credit(s).`);
        } else if (creditsReserved > 0) {
            console.warn(`WhatsApp send failed for user ${userId}, refunding ${creditsReserved} credit(s).`);
            await userRef.update({ tokens: admin.firestore.FieldValue.increment(creditsReserved) });
        }

        return success;
    } catch (err) {
        console.error("WhatsApp credit transaction error:", err);
        if (creditsReserved > 0) {
            userRef.update({ tokens: admin.firestore.FieldValue.increment(creditsReserved) }).catch(() => {});
        }
        return false;
    }
}
// async function sendSmsWithWhatsAppFallback(opts: {
//     phone:          string;
//     smsMessage:     string;
//     userId:         string;         // for token deduction
//     /** Async function that sends the WhatsApp message — caller provides it */
//     sendWhatsApp:   () => Promise<boolean>;
// }): Promise<boolean> {
//     const { phone, smsMessage, userId, sendWhatsApp } = opts;
//     const mobile = normalizeSmsPhone(phone);

//     // ── Attempt SMS if user has tokens ───────────────────────────────────────
//     let smsAttempted = false;
//     let smsSent      = false;

//     try {
//         const userRef = db.collection("users").doc(userId);

//         // Read token count inside a transaction so we never go negative
//         const tokenResult = await db.runTransaction(async (tx) => {
//             const snap = await tx.get(userRef);
//             if (!snap.exists) return { hadTokens: false };
//             const tokens: number = snap.data()?.tokens ?? 0;
//             if (tokens <= 0) return { hadTokens: false };
//             // Reserve the token immediately — we'll release it if SMS fails
//             tx.update(userRef, { tokens: admin.firestore.FieldValue.increment(-1) });
//             return { hadTokens: true };
//         });

//         if (tokenResult.hadTokens) {
//             smsAttempted = true;
//             const sanitized = sanitizeSmsText(smsMessage);
//             const result = await sendHostPinnacleSms({ mobile, message: sanitized });

//             if (result.success) {
//                 smsSent = true;
//                 console.log(`SMS sent to ${mobile} for user ${userId}`);
//                 return true; // done — no WhatsApp needed
//             }

//             // SMS failed — give the token back
//             console.warn(`SMS failed for ${mobile}, refunding token and falling back to WhatsApp.`);
//             await db.collection("users").doc(userId).update({
//                 tokens: admin.firestore.FieldValue.increment(1),
//             });
//         } else {
//             console.log(`User ${userId} has no SMS tokens — going straight to WhatsApp.`);
//         }
//     } catch (tokenErr) {
//         // Don't let token logic break the notification path
//         console.error("Token transaction error, falling back to WhatsApp:", tokenErr);
//         if (smsAttempted && !smsSent) {
//             // Attempt refund best-effort (fire-and-forget)
//             db.collection("users").doc(userId).update({
//                 tokens: admin.firestore.FieldValue.increment(1),
//             }).catch(() => {});
//         }
//     }

//     // ── WhatsApp fallback ────────────────────────────────────────────────────
//     console.log(`Sending WhatsApp fallback to ${phone} for user ${userId}`);
//     return sendWhatsApp();
// }

// ─── UPDATED NOTIFICATION FUNCTIONS ──────────────────────────────────────────
// These are drop-in replacements.  The consent check, template sends, and
// flag updates are identical to your original code — the only new part is the
// SMS-first / WhatsApp-fallback wrapper.

async function sendNewInvoiceNotification(
    invoice: any,
    fallbackInvoiceId: string | null = null
): Promise<boolean> {
    try {
        // The Firestore DOCUMENT ID is the authority for every write-back and link. `invoice.localId` is only
        // equal to it for invoices created in the app; other platforms may store a different localId.
        const invoiceLocalId = fallbackInvoiceId || invoice.localId || "unknown";
        console.log(`Sending new invoice notification for invoice ${invoiceLocalId}`);
        const { tenant, property, user, company } = await getInvoiceContext(invoice, fallbackInvoiceId);

        if (!canSendNotification(user, "invoice")) {
            console.log(`User ${user.localId} cannot receive invoice notifications`);
            return false;
        }

        // Consent check — only relevant for WhatsApp path
        const consentCheck = await checkTenantConsent(tenant.phone);
        if (!consentCheck.hasConsent) {
            // For SMS we skip consent; for WhatsApp we request it.
            // We still try SMS first (no consent needed), then request consent for WA.
            const shortLink = await getInvoiceShortLink(invoice, invoiceLocalId);
            const smsMsg = buildSmsMessage(SMS_TEMPLATES.NEW_INVOICE, {
                tenantName:   tenant.name,
                billingMonth: invoice.billingMonth,
                totalAmount:  formatCurrency(invoice.totalAmount),
                propertyName: property.name,
                agentName:    company?.name  || user.name,
                agentPhone:   company?.phone || user.phone || "",
                agentEmail:   company?.email || user.email,
                ...(shortLink ? { link: shortLink, maxExtraTokens: "0" } : {}),
            });

            const smsSent = await trySmsOnly(tenant.phone, smsMsg, invoice.userId);
            if (!smsSent) {
                // Fallback: send consent request via WhatsApp as before
                console.log(`No consent for ${tenant.phone} and SMS failed — sending consent request`);
                return await sendConsentRequest(tenant, property, company, user);
            }
            // The tenant has now been told about this invoice. Without clearing isNew, every later write to the
            // invoice (an app re-upload, a payment edit...) would send the same SMS again.
            await updateInvoiceFlags(invoice.userId, invoiceLocalId, { isNew: false });
            return smsSent;
        }

        if (!invoice.hasOwnProperty("isNew") || invoice.isNew === true) {
            // nothing — proceed below
        } else {
            console.log(`Invoice ${invoiceLocalId} already processed (isNew=false)`);
            return false;
        }

        if (invoice.pdfStatus === "paid" || invoice.status === "paid") {
            console.log(`Invoice ${invoiceLocalId} already paid, skipping`);
            return false;
        }

        if (!tenant.phone) {
            console.error(`No phone for tenant ${tenant.name}`);
            return false;
        }

        const shortLink = await getInvoiceShortLink(invoice, invoiceLocalId);
        const smsMsg = buildSmsMessage(SMS_TEMPLATES.NEW_INVOICE, {
            tenantName:   tenant.name,
            billingMonth: invoice.billingMonth,
            totalAmount:  formatCurrency(invoice.totalAmount),
            propertyName: property.name,
            agentName:    company?.name  || user.name,
            agentPhone:   company?.phone || user.phone || "",
            agentEmail:   company?.email || user.email,
            ...(shortLink ? { link: shortLink } : {}),
        });

        const processedUrl = processFirebaseUrlForWhatsApp(invoice.pdfUrl);
        const templateParams = [
            tenant.name,
            invoice.billingMonth,
            property.name,
            company?.name  || user.name,
            company?.phone || user.phone || "",
            company?.email || user.email,
        ];

        const success = await sendSmsWithWhatsAppFallback({
            phone:       tenant.phone,
            smsMessage:  smsMsg,
            userId:      invoice.userId,
            sendWhatsApp: () =>
                sendWhatsAppMessage(tenant.phone, TEMPLATES.NEW_INVOICE, templateParams, processedUrl),
        });

        if (success) {
            await updateInvoiceFlags(invoice.userId, invoiceLocalId, { isNew: false });
        }
        return success;
    } catch (error) {
        console.error("Error in sendNewInvoiceNotification:", error);
        return false;
    }
}

/**
 * What part of `amountPaid` the tenant has already been told about. `paidNotifiedAmount` is written by whoever announced
 * a payment (this job, or PAY's webhook for Paystack payments); older invoices only have the boolean `hasPaid`.
 */
function notifiedPaidAmount(invoice: any): number {
    if (typeof invoice.paidNotifiedAmount === 'number') return invoice.paidNotifiedAmount;
    return invoice.hasPaid === true ? Number(invoice.amountPaid) || 0 : 0;
}

/** Short link that opens ONE receipt PDF (kind "receipt" - the redirect serves exactly this file, never the invoice). */
async function getReceiptShortLink(userId: string, invoiceId: string, url: string): Promise<string | null> {
    try {
        if (!isAllowedRedirectTarget(url)) return null;
        for (let attempt = 0; attempt < 5; attempt++) {
            const code = newShortCode();
            try {
                await db.collection("shortLinks").doc(code).create({ userId: String(userId), invoiceId: String(invoiceId), url, kind: "receipt", clicks: 0, createdAt: FieldValue.serverTimestamp() });
                return buildShortUrl(code);
            } catch (e: any) {
                if (e?.code === 6 || /already exists/i.test(String(e?.message))) continue;
                throw e;
            }
        }
        return null;
    } catch (error) {
        console.error("Receipt short link creation failed:", error);
        return null;
    }
}

/**
 * A payment was recorded on the invoice (app, desk, Paystack rent, or a Lipa Mos Mos payout settlement): issue a SIGNED receipt
 * and send THAT to the tenant. The invoice PDF is never sent as proof of payment. Lipa Mos Mos instalments never touch the
 * invoice, so they get no receipt; the payout settlement that credits the invoice does.
 * Exactly once per cumulative amount: receipts/{cents} is a create-once claim, released on failure so the next write retries.
 */
async function sendPaymentReceiptNotification(invoice: any, invoiceDocId: string, paidNow: number, cumulative: number): Promise<boolean> {
    const userId = String(invoice.userId);
    const claim = db.collection("users").doc(userId).collection("invoices").doc(invoiceDocId).collection("receipts").doc(String(Math.round(cumulative * 100)));
    try {
        await claim.create({ status: "issuing", amount: paidNow, cumulative, createdAt: FieldValue.serverTimestamp() });
    } catch (e: any) {
        if (e?.code === 6 || /already exists/i.test(String(e?.message))) { console.log(`Invoice ${invoiceDocId}: receipt for ${cumulative} already claimed, skipping`); return false; }
        throw e;
    }
    try {
        const { tenant, property, user, company } = await getInvoiceContext(invoice, invoiceDocId);
        const isFullyPaid = invoice.isPaid === true || invoice.pdfStatus === "paid" || invoice.status === "paid";
        const balanceDue = isFullyPaid ? 0 : Math.max(0, (Number(invoice.totalAmount) || 0) - cumulative);

        // 1) the receipt is ALWAYS issued (the landlord can open it from the app); delivery below is best-effort.
        const receipt = await issueInvoiceReceipt({ uid: userId, invoiceId: invoiceDocId, invoice, tenant, property, user, company, paidNowKes: paidNow, cumulativeKes: cumulative });
        await claim.update({ status: "issued", code: receipt.code, url: receipt.url, issuedAt: FieldValue.serverTimestamp() });
        await updateInvoiceFlags(userId, invoiceDocId, { lastReceiptCode: receipt.code, lastReceiptUrl: receipt.url, lastReceiptAt: new Date().toISOString(), hasPaid: isFullyPaid, paidNotifiedAmount: cumulative });

        if (!canSendNotification(user, "payment")) { console.log(`User ${user.localId} cannot receive payment notifications; receipt ${receipt.code} issued only`); return false; }
        if (!tenant.phone) { console.error(`No phone for tenant ${tenant.name}; receipt ${receipt.code} issued only`); return false; }

        const unit = `${property.name} ${tenant.unitNumber || ""}`.trim();
        const link = await getReceiptShortLink(userId, invoiceDocId, receipt.url);
        const smsParams = {
            tenantName: tenant.name, amountPaid: formatCurrency(paidNow), ...(balanceDue > 0 ? { balance: formatCurrency(balanceDue) } : {}),
            propertyUnit: unit, agentName: company?.name || user.name,
        };
        const consent = await checkTenantConsent(tenant.phone);
        if (!consent.hasConsent) {
            const smsMsg = buildSmsMessage(SMS_TEMPLATES.PAYMENT_SUCCESS, { ...smsParams, ...(link ? { link, maxExtraTokens: "0" } : {}) });
            const sent = await trySmsOnly(tenant.phone, smsMsg, invoice.userId);
            if (!sent) return await sendConsentRequest(tenant, property, company, user);
            return sent;
        }
        const smsMsg = buildSmsMessage(SMS_TEMPLATES.PAYMENT_SUCCESS, { ...smsParams, ...(link ? { link } : {}) });
        return await sendSmsWithWhatsAppFallback({
            phone: tenant.phone, smsMessage: smsMsg, userId: invoice.userId,
            sendWhatsApp: () => sendWhatsAppMessage(tenant.phone, TEMPLATES.PAYMENT_SUCCESS, [tenant.name, formatCurrency(paidNow), unit], processFirebaseUrlForWhatsApp(receipt.url)),
        });
    } catch (error) {
        console.error("Error in sendPaymentReceiptNotification:", error);
        // Release the claim only if no receipt was issued, so the next write retries; an issued receipt is never re-minted.
        const cur = await claim.get().catch(() => null);
        if (!cur?.exists || cur.data()?.status !== "issued") await claim.delete().catch(() => undefined);
        return false;
    }
}

async function sendOverdueNotification(
    invoice: any,
    fallbackInvoiceId: string | null = null
): Promise<boolean> {
    try {
        // The Firestore DOCUMENT ID is the authority for every write-back and link. `invoice.localId` is only
        // equal to it for invoices created in the app; other platforms may store a different localId.
        const invoiceLocalId = fallbackInvoiceId || invoice.localId || "unknown";
        console.log(`Checking overdue notification for invoice ${invoiceLocalId}`);
        const { tenant, user, property, company } = await getInvoiceContext(invoice, fallbackInvoiceId);

        if (!shouldSendOverdueMessage(invoice, user)) {
            console.log(`Should not send overdue for invoice ${invoiceLocalId}`);
            return false;
        }

        const consentCheck = await checkTenantConsent(tenant.phone);
        if (!consentCheck.hasConsent) {
            const daysOverdue      = getDaysOverdue(invoice.dueDate);
            const outstandingAmount = invoice.totalAmount - invoice.amountPaid;
            const shortLink = await getInvoiceShortLink(invoice, invoiceLocalId);
            const smsMsg = buildSmsMessage(SMS_TEMPLATES.OVERDUE, {
                tenantName:        tenant.name,
                outstandingAmount: formatCurrency(outstandingAmount),
                daysOverdue:       daysOverdue.toString(),
                propertyName:      property.name,
                ...(shortLink ? { link: shortLink, maxExtraTokens: "0" } : {}),
            });
            const smsSent = await trySmsOnly(tenant.phone, smsMsg, invoice.userId);
            if (!smsSent) {
                return await sendConsentRequest(tenant, property, company, user);
            }
            return smsSent;
        }

        if (!tenant.phone) {
            console.error(`No phone for tenant ${tenant.name}`);
            return false;
        }

        const daysOverdue       = getDaysOverdue(invoice.dueDate);
        const outstandingAmount = invoice.totalAmount - invoice.amountPaid;

        const shortLink = await getInvoiceShortLink(invoice, invoiceLocalId);
        const smsMsg = buildSmsMessage(SMS_TEMPLATES.OVERDUE, {
            tenantName:        tenant.name,
            outstandingAmount: formatCurrency(outstandingAmount),
            daysOverdue:       daysOverdue.toString(),
            propertyName:      property.name,
            ...(shortLink ? { link: shortLink } : {}),
        });

        const processedUrl  = processFirebaseUrlForWhatsApp(invoice.pdfUrl);
        const templateParams = [
            "Reminder: Pay your current and bills",
            formatCurrency(outstandingAmount),
            daysOverdue.toString(),
            "late fees",
        ];

        const success = await sendSmsWithWhatsAppFallback({
            phone:       tenant.phone,
            smsMessage:  smsMsg,
            userId:      invoice.userId,
            sendWhatsApp: () =>
                sendWhatsAppMessage(tenant.phone, TEMPLATES.OVERDUE, templateParams, processedUrl),
        });

        if (success) {
            await updateInvoiceFlags(invoice.userId, invoiceLocalId, { isDue: true });
        }
        return success;
    } catch (error) {
        console.error("Error in sendOverdueNotification:", error);
        return false;
    }
}

// ─── INTERNAL HELPER: SMS-only (no WhatsApp fallback) ────────────────────────
// Used when there's no WhatsApp consent AND we still want to try SMS.

async function trySmsOnly(
    phone: string,
    message: string,
    userId: string
): Promise<boolean> {
    const mobile = normalizeSmsPhone(phone);
    try {
        const userSnap = await db.collection("users").doc(userId).get();
        const tokens: number = userSnap.data()?.tokens ?? 0;
        if (tokens <= 0) {
            console.log(`No tokens for user ${userId}, cannot send SMS-only.`);
            return false;
        }

        await db.collection("users").doc(userId).update({
            tokens: admin.firestore.FieldValue.increment(-1),
        });

        const result = await sendHostPinnacleSms({ mobile, message: sanitizeSmsText(message) });
        if (!result.success) {
            // Refund
            await db.collection("users").doc(userId).update({
                tokens: admin.firestore.FieldValue.increment(1),
            });
        }
        return result.success;
    } catch (err) {
        console.error("trySmsOnly error:", err);
        return false;
    }
}

// ─── UNIVERSAL sendSMS CLOUD FUNCTION ────────────────────────────────────────
// Callable from the UI. Supports:
//   - Single or multiple recipients (array of numbers)
//   - Custom message text (no template needed)
//   - Same sanitisation + token rules apply
//   - Returns per-number results

interface SendSmsRequest {
    /** One number or an array of numbers — any format, normalised internally */
    numbers: string | string[];
    message: string;
    /** Optional sender ID override (must be pre-approved in your HP account) */
    senderId?: string;
}

export const sendSMS = onCall({
    timeoutSeconds: 30,
    memory: "256MiB",
    region: "africa-south1",
    cors: true,
    secrets: BUNDLE_SECRETS,
}, async (request: CallableRequest<SendSmsRequest>) => {
    // Auth required
    if (!request.auth) {
        throw new HttpsError("unauthenticated", "You must be logged in to send SMS.");
    }

    const { numbers, message, senderId } = request.data;

    if (!numbers || !message) {
        throw new HttpsError("invalid-argument", "numbers and message are required.");
    }

    const rawNumbers = Array.isArray(numbers) ? numbers : [numbers];
    if (rawNumbers.length === 0) {
        throw new HttpsError("invalid-argument", "At least one number is required.");
    }
    if (rawNumbers.length > 100) {
        throw new HttpsError("invalid-argument", "Maximum 100 numbers per call.");
    }

    const sanitizedMessage = sanitizeSmsText(message);
    if (!sanitizedMessage) {
        throw new HttpsError("invalid-argument", "Message is empty after sanitisation.");
    }

    const userId = request.auth.uid;

    // Token check — deduct one token per unique number
    const userRef = db.collection("users").doc(userId);
    let tokensAvailable = 0;

    try {
        const userSnap = await userRef.get();
        tokensAvailable = userSnap.data()?.tokens ?? 0;
    } catch (err) {
        throw new HttpsError("internal", "Could not read user token balance.");
    }

    if (tokensAvailable < rawNumbers.length) {
        throw new HttpsError(
            "resource-exhausted",
            `Insufficient SMS tokens. Required: ${rawNumbers.length}, available: ${tokensAvailable}.`
        );
    }

    // Deduct upfront; we'll refund for individual failures below
    await userRef.update({
        tokens: admin.firestore.FieldValue.increment(-rawNumbers.length),
    });

    // Send to each number and collect results
    const results: Array<{ number: string; success: boolean; error?: string }> = [];
    let failCount = 0;

    for (const raw of rawNumbers) {
        const mobile = normalizeSmsPhone(raw);
        const result = await sendHostPinnacleSms({
            mobile,
            message: sanitizedMessage,
            ...(senderId ? { senderId } : {}),
        });

        results.push({ number: mobile, success: result.success, error: result.error });
        if (!result.success) failCount++;
    }

    // Refund tokens for failed sends
    if (failCount > 0) {
        await userRef.update({
            tokens: admin.firestore.FieldValue.increment(failCount),
        });
    }

    const successCount = rawNumbers.length - failCount;
    console.log(`sendSMS: ${successCount}/${rawNumbers.length} sent for user ${userId}`);

    return {
        success:      successCount > 0,
        sent:         successCount,
        failed:       failCount,
        totalNumbers: rawNumbers.length,
        results,
    };
});

// ─── ENV VARS TO ADD ──────────────────────────────────────────────────────────
// Add to functions/.env (Firebase Gen 2) or via `firebase functions:config:set`:
//
//   HP_SMS_USERID=your_hostpinnacle_username
//   HP_SMS_PASSWORD=your_hostpinnacle_password
//   HP_SMS_APIKEY=your_hostpinnacle_apikey
//   HP_SMS_SENDERID=YOURID
//
// Also add `tokens` (integer, default 0) to your user documents.
// Top up tokens from your admin panel or a separate purchase flow.



























async function sendWhatsAppReminder(phone: string, daysLeft: number, planName: string) {
  try {
    const formattedPhone = normalizeSmsPhone(phone);
    
    const url = `${WHATSAPP_CONFIG.BASE_URL}/${WHATSAPP_CONFIG.VERSION}/${WHATSAPP_CONFIG.PHONE_NUMBER_ID}/messages`;
    
    const payload = {
      messaging_product: "whatsapp",
      to: formattedPhone,
      type: "template",
      template: {
        name: TEMPLATES.SUBSCRIPTION,
        language: {
          code: "en"
        },
        components: [
          {
            type: "body",
            parameters: [
             {
                type: "text",
                text: planName
              },    
              {
                type: "text",
                text: daysLeft.toString()
              }
            ]
          }
        ]
      }
    };

    await axios.post(url, payload, {
      headers: {
        'Authorization': `Bearer ${WHATSAPP_CONFIG.ACCESS_TOKEN}`,
        'Content-Type': 'application/json'
      }
    });

    console.log(`WhatsApp reminder sent to ${phone}: ${daysLeft} days left`);
  } catch (error: any) {
    console.error('Failed to send WhatsApp reminder:', error.response?.data || error.message);
  }
}

async function getOrCreateSplitCode(
  subaccountCode: string,
  commissionRate: number,
  agentId: string
): Promise<string> {
  //const paystackHeaders = getPaystackHeaders(secretValue);
  
  // Check if split code exists in Firestore cache
  const splitDoc = await db.collection("splitCodes").doc(agentId).get();
  
  if (splitDoc.exists) {
    const data = splitDoc.data();
    // Verify the split matches current commission rate
    if (data?.commissionRate === commissionRate) {
      console.log(`Using cached split code for agent ${agentId}: ${data.splitCode}`);
      return data.splitCode;
    }
  }
  
  // Create new split code
  try {
    const splitPayload = {
      name: `Agent ${agentId} Split`,
      type: "percentage",
      currency: "KES",
      subaccounts: [
        {
          subaccount: subaccountCode,
          share: 100 - commissionRate,
        },
      ],
      bearer_type: "all-proportional",
    };
    
    console.log('Creating split code:', JSON.stringify(splitPayload, null, 2));
    
    const response = await axios.post(
      `${PAYSTACK_API_BASE}/split`,
      splitPayload,
      { headers: {
        'Authorization': `Bearer ${PAYSTACK_SECRET_KEY.value()}`,
        'Content-Type': 'application/json'
      } }
    );
    
    if (!response.data.status) {
      throw new Error(`Failed to create split: ${response.data.message}`);
    }
    
    const splitCode = response.data.data.split_code;
    
    // Cache the split code
    await db.collection("splitCodes").doc(agentId).set({
      splitCode: splitCode,
      subaccountCode: subaccountCode,
      commissionRate: commissionRate,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    
    console.log(`Created new split code for agent ${agentId}: ${splitCode}`);
    return splitCode;
    
  } catch (error: any) {
    console.error('Error creating split code:', error.response?.data || error.message);
    throw error;
  }
}

/**
 * Legacy agent attribution, behaviour unchanged: 45% to the agent through splitCodes/{agentId}. Resolves to undefined (payment goes
 * ahead without a split) when the agent is missing or has no payment account, or the split cannot be created.
 */
async function legacyAgentSplitCode(agentId: string): Promise<string | undefined> {
  const agentDoc = await db.collection("agents").doc(agentId).get();
  if (!agentDoc.exists) {
    console.warn(`Agent ${agentId} not found - processing payment without split`);
    return undefined;
  }
  const subaccountCode = agentDoc.data()?.paymentInfo?.accountId;
  if (!subaccountCode) {
    console.warn(`Agent ${agentId} has not set up payment account - processing payment without split`);
    return undefined;
  }
  return getOrCreateSplitCode(subaccountCode, 55, agentId);
}

/** Plans that can be bought on the web, and the days each billing cycle buys. The PRICE is never taken from the request. */
const PURCHASABLE_PLANS: Record<string, string> = { starter: 'Starter', solo: 'Solo', business: 'Business', pro: 'Professional', enterprise: 'Enterprise', custom: 'Custom' };
const DAYS_BY_CYCLE: Record<'monthly' | 'annual', number> = { monthly: 30, annual: 365 };

/** The official price, in minor units, from plans/{planId}_{billingCycle} (the same documents the pricing page shows). */
async function lookupPlanPriceMinor(planId: string, billingCycle: string, userId?: string): Promise<number> {
  if (!Object.prototype.hasOwnProperty.call(PURCHASABLE_PLANS, planId) || !(billingCycle in DAYS_BY_CYCLE)) {
    throw new HttpsError('invalid-argument', 'Unknown plan or billing cycle');
  }
  // Custom plan: the negotiated price is server-written on the account (set by the top desk), never taken from the client.
  let snap: FirebaseFirestore.DocumentSnapshot;
  let price: number;
  if (planId === 'custom') {
    if (!userId) throw new HttpsError('invalid-argument', 'Unknown plan or billing cycle');
    snap = await db.collection('users').doc(userId).get();
    if ((snap.data()?.tier ?? '') !== 'custom') throw new HttpsError('failed-precondition', 'This account is not on a custom plan.');
    price = Number(snap.data()?.customPlanPrice?.[billingCycle]);
  } else {
    snap = await db.collection('plans').doc(`${planId}_${billingCycle}`).get();
    price = Number(snap.data()?.price);
  }
  if (!snap.exists || !Number.isFinite(price) || price <= 0) {
    throw new HttpsError('failed-precondition', 'This plan is not available right now. Please try again later.');
  }
  const minor = Math.round(price * 100);
  if (!Number.isSafeInteger(minor) || minor <= 0) throw new HttpsError('failed-precondition', 'This plan is not available right now.');
  return minor;
}

/**
 * Allocates the PYP-NNNN owner id for a property. Called by PMS (landlord) and CYBER (operator) when a property first
 * reaches Firestore. A single transactional counter makes every id unique; the per-property index document makes the call
 * idempotent, so a retry or a second device gets the same id back instead of burning a new number.
 */
export const allocatePropertyOwnerId = onCall({
  timeoutSeconds: 30,
  memory: "256MiB",
  maxInstances: 10,
  region: "africa-south1",
  cors: true,
}, async (request: CallableRequest<{ userId?: string | number; propertyId?: string | number }>) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Please sign in");
  const userId = String(request.data?.userId ?? "").trim();
  const propertyId = String(request.data?.propertyId ?? "").trim();
  if (!/^\d+$/.test(userId) || !/^[\w-]+$/.test(propertyId)) {
    throw new HttpsError("invalid-argument", "userId and propertyId are required");
  }

  // The caller must be the landlord, or the CYBER operator who manages this landlord (same rule as firestore.rules).
  const uid = request.auth.uid;
  const ownerSnap = await db.collection("users").doc(userId).get();
  const owner = ownerSnap.data();
  let allowed = uid === userId
    || (!!owner && owner.firebaseAuthUid === uid)
    || (request.auth.token.role === "landlord" && request.auth.token.agentId === userId);
  if (!allowed) {   // multi-user: an ACTIVE team member of this account (manager, caretaker, office admin, agent, accountant) may allocate too
    for (const c of ["pms_staff", "pms_officers", "pms_agents"]) {
      const m = (await db.collection(c).doc(uid).get()).data();
      if (m && m.rootId === userId && m.status === "active") { allowed = true; break; }
    }
  }
  if (!allowed && owner?.cyberId) {
    const agentSnap = await db.collection("agents").doc(uid).get();
    allowed = agentSnap.exists && agentSnap.data()?.pId === owner.cyberId;
  }
  if (!allowed) throw new HttpsError("permission-denied", "You cannot manage this account");

  const ownerId = await allocateOwnerIdFor(db, userId, propertyId);

  return { ownerId };
});

/**
 * Records what the owner chose at sign-up (agency | landlord) and the company details that drive white-label invoices,
 * receipts and leases. It deliberately does NOT set accountType / multiUser: the real conversion is PAY's
 * pmsConvertToAgency (plan-gated, sets hoAdminUid and member counts). PMS calls that once the plan allows it.
 * Writes signupAccountType + companyProfile (an object; the legacy `company` field may hold a plain string after a
 * conversion). Owner only; an already-converted agency cannot be switched back.
 */
export const pmsRecordSignupProfile = onCall({
  timeoutSeconds: 30,
  memory: "256MiB",
  maxInstances: 10,
  region: "africa-south1",
  cors: true,
}, async (request: CallableRequest<{ accountType?: string; company?: { name?: string; address?: string; phone?: string; email?: string } }>) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Please sign in");
  if (request.auth.token.role === "member") throw new HttpsError("permission-denied", "Only the account owner can do this");
  const type = request.data?.accountType;
  if (type !== "agency" && type !== "landlord") throw new HttpsError("invalid-argument", "Choose Agency or Landlord");
  const clip = (v: unknown, n = 200) => String(v ?? "").trim().slice(0, n);
  const c = request.data?.company ?? {};
  const company = { name: clip(c.name), address: clip(c.address, 300), phone: clip(c.phone, 30), email: clip(c.email, 120).toLowerCase() };
  if (type === "agency" && (company.name.length < 2 || !company.address || !company.phone || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(company.email))) {
    throw new HttpsError("invalid-argument", "Agencies must provide company name, address, phone and a valid email");
  }
  const uid = request.auth.uid;
  const rootId = String(request.auth.token.agentId || uid);
  const ref = db.collection("users").doc(rootId);
  const d = (await ref.get()).data();
  if (!d || !(rootId === uid || d.firebaseAuthUid === uid)) throw new HttpsError("permission-denied", "You cannot manage this account");
  if (d.accountType === "agency" && type !== "agency") throw new HttpsError("failed-precondition", "This account is already an agency");
  const patch: Record<string, unknown> = { signupAccountType: type, signupProfileAt: FieldValue.serverTimestamp() };
  if (company.name) patch.companyProfile = company;
  await ref.set(patch, { merge: true });
  return { ok: true };
});

export const processWebSubscription = onCall({
  timeoutSeconds: 60,
  memory: "512MiB",
  maxInstances: 10,
  region: "africa-south1",
  cors: true,
  secrets: BUNDLE_SECRETS
}, async (request: CallableRequest<ProcessWebSubscriptionRequest>) => {
  try {
    const { userId, userName, email, phone, planId, billingCycle } = request.data;

    if (!userId || !userName || !email || !phone || !planId || !billingCycle) {
      throw new HttpsError(
        "invalid-argument",
        "All fields are required"
      );
    }

    // The caller must be signed in and must be paying for their own account.
    if (!request.auth) throw new HttpsError("unauthenticated", "Please sign in to buy a plan");
    const ownerSnap = await db.collection("users").doc(String(userId)).get();
    if (request.auth.uid !== String(userId) && ownerSnap.data()?.firebaseAuthUid !== request.auth.uid) {
      throw new HttpsError("permission-denied", "You can only buy a plan for your own account");
    }

    // The price and the length come from the server, never from the request. A client that sends a different amount is refused.
    const expectedAmountMinor = await lookupPlanPriceMinor(String(planId), String(billingCycle), String(userId));
    const amount = expectedAmountMinor / 100;
    const daysToAdd = DAYS_BY_CYCLE[billingCycle as 'monthly' | 'annual'];
    if (request.data.amount !== undefined && Math.round(Number(request.data.amount) * 100) !== expectedAmountMinor) {
      throw new HttpsError("failed-precondition", "The plan price has changed. Please reload the page and try again.");
    }

    // Who earns commission on this subscription is decided HERE, from our own records, never from the request:
    // (a) the desk that owns this landlord, (b) the legacy agent on the landlord (users/{uid}.cyberId, unchanged 45% split),
    // (c) nobody. A desk lookup failure never blocks the subscription.
    const attribution = await resolveSubscriptionAttribution(
      firestoreAttributionDeps(db, PAYSTACK_SECRET_KEY.value(), (agentId) => legacyAgentSplitCode(agentId)),
      String(userId),
    );
    const splitCode: string | undefined = attribution.kind === "none" ? undefined : attribution.splitCode;

console.log(`Processing web subscription for user ${userId}, plan ${planId}, amount ${amount}${splitCode ? ' with agent split' : ' without agent split'}`);

    console.log(`Processing web subscription for user ${userId}, plan ${planId}, amount ${amount}`);

    // M-Pesa = Safaricom only. Accepts 0701234567, 701234567, 254..., +254..., or a number.
    const phoneCheck = checkSafaricomPhone(phone);
    if (!phoneCheck.ok) throw new HttpsError("invalid-argument", phoneCheck.message);
    const formattedPhone = phoneCheck.e164;
    
    console.log(`Formatted phone for M-Pesa: ${phone} -> ${formattedPhone}`);

    const amountInCents = expectedAmountMinor;

    // Build charge payload
    const chargePayload: any = {
      email: email,
      amount: amountInCents,
      currency: "KES",
      mobile_money: {
        phone: formattedPhone,
        provider: "mpesa",
      },
      reference: `SUB_${userId}_${planId}_${Date.now()}`,
      metadata: {
        userId: userId,
        userName: userName,
        planId: planId,
        planName: PURCHASABLE_PLANS[String(planId)],
        billingCycle: billingCycle,
        daysToAdd: daysToAdd,
        originalAmount: amount,
        subscriptionType: 'web'
      },
    };

    // Add split_code only if cyber agent is involved
    if (splitCode) {
      chargePayload.split_code = splitCode;
      if (attribution.kind === "legacy") {
        chargePayload.metadata.agentId = attribution.agentId;
      } else if (attribution.kind === "desk") {
        chargePayload.metadata.deskAgentId = attribution.commission.agentId;
        chargePayload.metadata.deskAgentCode = attribution.commission.agentCode;
        chargePayload.metadata.deskSharePct = attribution.commission.sharePct;
      }
      console.log(`Including split code in charge: ${splitCode}`);
    }

    console.log('Paystack charge request:', JSON.stringify(chargePayload, null, 2));

    const paystackResponse = await axios.post(
      `${PAYSTACK_API_BASE}/charge`,
      chargePayload,
      { 
        headers: {
          Authorization: `Bearer ${PAYSTACK_SECRET_KEY.value()}`,
          "Content-Type": "application/json"
        }
      }
    );

    console.log('Paystack response:', JSON.stringify(paystackResponse.data, null, 2));

    if (!paystackResponse.data.status) {
      throw new HttpsError(
        "internal",
        `Paystack API error: ${paystackResponse.data.message}`
      );
    }

    const transactionData = paystackResponse.data.data;

    console.log(`Subscription payment initiated: ${transactionData.reference}, status: ${transactionData.status}`);

    const subscriptionRecord = {
      userId: userId,
      userName: userName,
      email: email,
      phone: formattedPhone,
      planId: planId,
      planName: PURCHASABLE_PLANS[String(planId)],
      billingCycle: billingCycle,
      amount: amount,
      expectedAmountMinor: expectedAmountMinor,   // what the webhook must see paid before it activates anything
      daysToAdd: daysToAdd,
      reference: transactionData.reference,
      status: "pending",
      displayText: transactionData.display_text,
      accountReference: transactionData.account_reference,
      initiatedAt: admin.firestore.FieldValue.serverTimestamp(),
      expiryDate: null,
      agentId: null,
      remindersSent: {
        day0: false,
        day2: false,
        day5: false
      }
    };

    // Add cyber agent info if applicable
    // if (cyber) {
    //   subscriptionRecord.agentId = cyber.uid;
    // }

    await db.collection("subscriptions").doc(transactionData.reference).set({
        ...subscriptionRecord,
        // Legacy agent keeps the old field; a desk-owned landlord records the desk commission instead (agentId stays null so
        // the legacy agent flow never treats a desk subscription as its own).
        agentId: attribution.kind === "legacy" ? attribution.agentId : null,
        ...(attribution.kind === "desk" ? { deskCommission: attribution.commission } : {}),
    });

    //await db.collection("subscriptions").doc(transactionData.reference).set(subscriptionRecord);

    await db.collection("users").doc(userId).set({
      lastSubscriptionAttempt: admin.firestore.FieldValue.serverTimestamp(),
      lastSubscriptionReference: transactionData.reference
    }, { merge: true });

    return {
      success: true,
      message: "Payment initialized successfully",
      data: {
        reference: transactionData.reference,
        status: transactionData.status,
        displayText: transactionData.display_text || "Check your phone for the M-Pesa prompt",
        accountReference: transactionData.account_reference,
      },
    };
  } catch (error: any) {
    console.error("Error in processWebSubscription:", error);
    
    if (error.response) {
      console.error("Paystack error response:", {
        status: error.response.status,
        data: JSON.stringify(error.response.data, null, 2),
      });
    }

    if (error instanceof HttpsError) {
      throw error;
    }

    const errorMessage = error.response?.data?.message || error.message;
    throw new HttpsError(
      "internal",
      `Failed to process subscription: ${errorMessage}`
    );
  }
});

export const paystackWebhook = onCall({
  timeoutSeconds: 60,
  memory: "512MiB",
  cors: false,
  maxInstances: 10,
  region: "africa-south1",
  secrets: BUNDLE_SECRETS
}, async (request: any) => {
  console.log(`Webhook request received`);
  
  try {
    const hash = request.headers?.["x-paystack-signature"]?.toString();
    const body = JSON.stringify(request.data);

    const expectedHash = crypto
      .createHmac("sha512", PAYSTACK_SECRET_KEY.value())
      .update(body)
      .digest("hex");
      
    if (hash !== expectedHash) {
      console.error("Invalid signature");
      throw new HttpsError("permission-denied", "Invalid signature");
    }

    const event = request.data;

    console.log(`Received webhook event: ${event.event}`);

    if (event.event === "charge.success") {
      const data = event.data;
      const reference = data.reference;
      const metadata = data.metadata;

      console.log(`Processing successful subscription payment: ${reference}`);

      const subscriptionRef = db.collection("subscriptions").doc(reference);
      const subscriptionDoc = await subscriptionRef.get();

      if (!subscriptionDoc.exists) {
        console.error(`Subscription not found: ${reference}`);
        throw new HttpsError("not-found", "Subscription not found");
      }

      const subscriptionData = subscriptionDoc.data();

      // A repeated webhook must not grant the plan (and its days) twice.
      if (subscriptionData?.status === "success") {
        console.log(`Subscription ${reference} already activated — ignoring repeat webhook`);
        return { received: true, processed: false, eventType: event.event, reason: "already_processed" };
      }

      // The amount actually paid must equal the plan's price, fixed server-side when the charge started. Legacy pending
      // records (made before expectedAmountMinor existed) are checked against the plan document instead.
      const storedPlanId = String(subscriptionData?.planId ?? "");
      const storedCycle = String(subscriptionData?.billingCycle ?? "");
      let expectedMinor = Number(subscriptionData?.expectedAmountMinor);
      if (!Number.isSafeInteger(expectedMinor) || expectedMinor <= 0) {
        try { expectedMinor = await lookupPlanPriceMinor(storedPlanId, storedCycle, String(subscriptionData?.userId ?? "")); } catch { expectedMinor = NaN; }
      }
      const paidMinor = Number(data.amount);
      if (!Number.isSafeInteger(expectedMinor) || paidMinor !== expectedMinor || (data.currency && data.currency !== "KES")) {
        console.error(`Subscription ${reference}: paid ${paidMinor} ${data.currency ?? ""}, expected ${expectedMinor} KES — NOT activating`);
        await subscriptionRef.update({
          status: "amount_mismatch",
          mismatchAt: admin.firestore.FieldValue.serverTimestamp(),
          paidAmountMinor: Number.isFinite(paidMinor) ? paidMinor : null,
          expectedAmountMinor: Number.isFinite(expectedMinor) ? expectedMinor : null,
          paystackResponse: data,
        });
        return { received: true, processed: false, eventType: event.event, reason: "amount_mismatch" };
      }

      // Everything that is granted comes from our own record, not from the webhook body.
      const userId = subscriptionData?.userId || metadata.userId;
      const planId = storedPlanId;
      const planName = subscriptionData?.planName || PURCHASABLE_PLANS[storedPlanId];
      const daysToAdd = DAYS_BY_CYCLE[storedCycle as 'monthly' | 'annual'] ?? (Number(subscriptionData?.daysToAdd) || 30);

      // Activate in one transaction so a retried webhook can never grant the days twice, and so the new expiry is
      // computed from the user's CURRENT expiry: paying before the plan ends adds to the days left instead of resetting them.
      const userRef = db.collection("users").doc(userId);
      const expiryDate = await db.runTransaction(async (tx) => {
        const [subSnap, userSnap] = await Promise.all([tx.get(subscriptionRef), tx.get(userRef)]);
        if (subSnap.data()?.status === "success") return null; // already activated by a concurrent delivery
        const newExpiry = renewedExpiry(userSnap.data(), daysToAdd);

        tx.update(subscriptionRef, {
          status: "success",
          completedAt: admin.firestore.FieldValue.serverTimestamp(),
          expiryDate: admin.firestore.Timestamp.fromDate(newExpiry),
          paystackResponse: data,
        });
        tx.set(userRef, {
          type: "paid",
          tier: planId,
          storage: true,
          isTrial: false, // paying ends any trial
          subscriptionExpiry: admin.firestore.Timestamp.fromDate(newExpiry),
          lastPaymentDate: admin.firestore.FieldValue.serverTimestamp(),
          lastPaymentReference: reference,
          lastPaymentAmount: data.amount / 100,
          planName: planName
        }, { merge: true });
        return newExpiry;
      });
      if (!expiryDate) {
        console.log(`Subscription ${reference} already activated — ignoring repeat webhook`);
        return { received: true, processed: false, eventType: event.event, reason: "already_processed" };
      }

      console.log(`Successfully activated subscription for user ${userId}, expires: ${expiryDate.toISOString()}`);
    }

    if (event.event === "charge.failed") {
      const data = event.data;
      const reference = data.reference;

      console.warn(`Subscription payment failed: ${reference}`);

      await db.collection("subscriptions").doc(reference).update({
        status: "failed",
        failedAt: admin.firestore.FieldValue.serverTimestamp(),
        failureReason: data.gateway_response,
      });
    }

    return { 
      received: true,
      processed: true,
      eventType: event.event 
    };
  } catch (error: any) {
    console.error("Error in paystackWebhook:", error);
    throw new HttpsError("internal", error.message);
  }
});

// Runs Mondays 08:00 Nairobi (when: PAY functions/src/scheduler/registry.ts, triggered by PAY's schedulerHub).
export const jobCheckExpiredSubscriptions = onTaskDispatched(
  {
    ...JOB_QUEUE,
    //memory: "512MiB",
  },
  async (event) => {
    console.log("Running weekly subscription expiry check...");

    try {
      const now = admin.firestore.Timestamp.now();
      
      const usersSnapshot = await db.collection("users")
        .where("type", "==", "paid")
        .where("subscriptionExpiry", "<=", now)
        .get();

      console.log(`Found ${usersSnapshot.size} expired subscriptions`);

      const batch = db.batch();
      
      usersSnapshot.forEach((doc) => {
        const userRef = db.collection("users").doc(doc.id);
        batch.update(userRef, {
          type: "free",
          tier: "free",
          storage: false,
          subscriptionExpiredAt: admin.firestore.FieldValue.serverTimestamp()
        });
      });

      await batch.commit();

      console.log(`Successfully reset ${usersSnapshot.size} expired subscriptions`);

      // Do not return an object, just return void
      return;
    } catch (error: any) {
      console.error("Error in checkExpiredSubscriptions:", error);
      throw error;
    }
  }
);

// Runs daily 09:00 Nairobi (when: PAY functions/src/scheduler/registry.ts, triggered by PAY's schedulerHub).
export const jobSendSubscriptionReminders = onTaskDispatched(
  {
    ...JOB_QUEUE,
    secrets: BUNDLE_SECRETS,   // sends WhatsApp reminders (Meta token lives in the bundle)
    //memory: "512MiB",
  },
  async (event) => {
    console.log("Running daily subscription reminder check...");

    try {
      const now = new Date();
      
      const check0Days = new Date(now);
      check0Days.setDate(check0Days.getDate());
      //const check0DaysTimestamp = admin.firestore.Timestamp.fromDate(check0Days);
      
      const check2Days = new Date(now);
      check2Days.setDate(check2Days.getDate() + 2);
      //const check2DaysTimestamp = admin.firestore.Timestamp.fromDate(check2Days);
      
      const check5Days = new Date(now);
      check5Days.setDate(check5Days.getDate() + 5);
      //const check5DaysTimestamp = admin.firestore.Timestamp.fromDate(check5Days);

      const usersSnapshot = await db.collection("users")
        .where("type", "==", "paid")
        .get();

      console.log(`Checking ${usersSnapshot.size} paid users for reminders`);

      let remindersSent = 0;

      for (const userDoc of usersSnapshot.docs) {
        const userData = userDoc.data();
        if (userData.memberOf || userData.creationType === "member") continue; // team members mirror the HO plan; only the HO account is reminded
        const expiryDate = userData.subscriptionExpiry;
        
        if (!expiryDate) continue;

        const userId = userDoc.id;
        const phone = userData.phone;
        const planName = userData.name || userData.planName || userData.tier || 'Client';

        if (!phone) {
          console.log(`User ${userId} has no phone number, skipping`);
          continue;
        }

        const subscriptionRef = db.collection("subscriptions")
          .where("userId", "==", userId)
          .where("status", "==", "success")
          .orderBy("completedAt", "desc")
          .limit(1);
        
        const subscriptionSnapshot = await subscriptionRef.get();
        
        if (subscriptionSnapshot.empty) continue;

        const subscriptionDoc = subscriptionSnapshot.docs[0];
        const subscriptionData = subscriptionDoc.data();
        let remindersSentFlags = subscriptionData.remindersSent || { day0: false, day2: false, day5: false };

        const expiryTimestamp = expiryDate.toDate();
        const daysUntilExpiry = Math.ceil((expiryTimestamp.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));

        if (daysUntilExpiry <= 0 && !remindersSentFlags.day0) {
          await sendWhatsAppReminder(phone, 0, planName);
          await db.collection("subscriptions").doc(subscriptionDoc.id).update({
            "remindersSent.day0": true
          });
          remindersSent++;
        }
        else if (daysUntilExpiry <= 2 && !remindersSentFlags.day2) {
          await sendWhatsAppReminder(phone, 2, planName);
          await db.collection("subscriptions").doc(subscriptionDoc.id).update({
            "remindersSent.day2": true
          });
          remindersSent++;
        }
        else if (daysUntilExpiry <= 5 && !remindersSentFlags.day5) {
          await sendWhatsAppReminder(phone, 5, planName);
          await db.collection("subscriptions").doc(subscriptionDoc.id).update({
            "remindersSent.day5": true
          });
          remindersSent++;
        }
      }

      console.log(`Successfully sent ${remindersSent} reminders`);

      // Do not return an object, just return void
      return;
    } catch (error: any) {
      console.error("Error in sendSubscriptionReminders:", error);
      throw error;
    }
  }
);

// Rate limiting function
function checkRateLimit(identifier: string): boolean {
    const now = Date.now();
    const key = `${identifier}_${Math.floor(now / 60000)}`;
    const current = rateLimitStore.get(key) || { count: 0, resetTime: now + 60000 };
    
    if (current.count >= RATE_LIMITS.MESSAGES_PER_MINUTE) {
        return false;
    }
    
    current.count++;
    rateLimitStore.set(key, current);
    return true;
}

// NEW: Function to check tenant consent
async function checkTenantConsent(tenantPhone: string): Promise<{ hasConsent: boolean; status?: string }> {
    try {
        const normalizedPhone = tenantPhone.replace(/\D/g, '');
        const consentDoc = await db.collection('allowed').doc(normalizedPhone).get();
        
        if (!consentDoc.exists) {
            console.log(`No consent document found for phone: ${normalizedPhone}`);
            return { hasConsent: false };
        }
        
        const consentData = consentDoc.data();
        const status = consentData?.status;
        
        console.log(`Consent status for phone ${normalizedPhone}: ${status}`);
        
        if (status === 'allowed') {
            return { hasConsent: true, status: 'allowed' };
        } else {
            return { hasConsent: false, status: status || 'unknown' };
        }
    } catch (error) {
        console.error('Error checking tenant consent:', error);
        return { hasConsent: false };
    }
}

// NEW: Function to send consent request
// CORRECTED: Function to send consent request with dynamic button URLs
async function sendConsentRequest(tenant: any, property: any, company: any, user: any): Promise<boolean> {
    try {
        const normalizedPhone = tenant.phone.replace(/\D/g, '');
        const tenantName = tenant.name || 'Tenant';
        const agentName = company?.name || user.name || 'Property Manager';
        const propertyDetails = `${property.name}${tenant.unitNumber ? ' / ' + tenant.unitNumber : ''}`;
        
        const templateParams = [
            tenantName,
            agentName,
            propertyDetails
        ];
        
        // Create ONLY the query parameters (base URL is in template)
        const allowParams = `handleConsent?phone=${encodeURIComponent(normalizedPhone)}&name=${encodeURIComponent(tenantName)}&agent=${encodeURIComponent(agentName)}&property=${encodeURIComponent(propertyDetails)}&status=allow&date=${encodeURIComponent(new Date().toISOString())}`;
        const stopParams = `handleConsent?phone=${encodeURIComponent(normalizedPhone)}&name=${encodeURIComponent(tenantName)}&agent=${encodeURIComponent(agentName)}&property=${encodeURIComponent(propertyDetails)}&status=stop&date=${encodeURIComponent(new Date().toISOString())}`;
        
        console.log(`Sending consent request to: ${tenant.phone}`);
        console.log(`Template params:`, templateParams);
        console.log(`Allow button parameter: ${allowParams}`);
        console.log(`Stop button parameter: ${stopParams}`);
        
        // Send consent message with dynamic button parameters
        const success = await sendWhatsAppMessageWithButtons(
            tenant.phone, 
            TEMPLATES.APP_CONSENT, 
            templateParams,
            [
                { type: 'url', text: 'Allow Invoices', url: allowParams },
                { type: 'url', text: 'Stop', url: stopParams }
            ]
        );
        
        if (success) {
            console.log(`Consent request sent successfully to ${tenant.phone}`);
        } else {
            console.log(`Failed to send consent request to ${tenant.phone}`);
        }
        
        return success;
    } catch (error) {
        console.error('Error sending consent request:', error);
        return false;
    }
}

// CORRECTED: WhatsApp message with buttons for consent
async function sendWhatsAppMessageWithButtons(
    to: string,
    templateName: string,
    templateParams: string[],
    buttons: Array<{ type: string; text: string; url: string }>,
    retryCount: number = 0
): Promise<boolean> {
    try {
        if (!checkRateLimit('whatsapp_api')) {
            console.log('Rate limit exceeded, queuing message');
            if (retryCount < RATE_LIMITS.MAX_RETRIES) {
                await new Promise(resolve => setTimeout(resolve, RATE_LIMITS.RETRY_DELAY_MS));
                return sendWhatsAppMessageWithButtons(to, templateName, templateParams, buttons, retryCount + 1);
            }
            throw new Error('Rate limit exceeded after retries');
        }

        const cleanPhone = to.replace(/\D/g, '');
        const formattedPhone = cleanPhone.startsWith('254') ? cleanPhone :
            cleanPhone.startsWith('0') ? '254' + cleanPhone.substring(1) :
            cleanPhone.startsWith('7') ? '254' + cleanPhone : cleanPhone;

        console.log(`Attempting to send WhatsApp consent message to: ${formattedPhone}`);

        const messagePayload: any = {
            messaging_product: 'whatsapp',
            to: formattedPhone,
            type: 'template',
            template: {
                name: templateName,
                language: { code: 'en' },
                components: [
                    {
                        type: 'body',
                        parameters: templateParams.map(param => ({
                            type: 'text',
                            text: param
                        }))
                    }
                ]
            }
        };

        // FIXED: Add buttons as parameters to button components
        // Each button in your template needs its own component with the correct index
        buttons.forEach((button, index) => {
            messagePayload.template.components.push({
                type: 'button',
                sub_type: 'url',
                index: index.toString(),
                parameters: [{
                    type: 'text',
                    text: button.url  // This should be the full URL
                }]
            });
        });

        console.log('WhatsApp consent payload:', JSON.stringify(messagePayload, null, 2));

        const response = await axios.post(
            `${WHATSAPP_CONFIG.BASE_URL}/${WHATSAPP_CONFIG.VERSION}/${WHATSAPP_CONFIG.PHONE_NUMBER_ID}/messages`,
            messagePayload,
            {
                headers: {
                    'Authorization': `Bearer ${WHATSAPP_CONFIG.ACCESS_TOKEN}`,
                    'Content-Type': 'application/json'
                },
                timeout: 10000
            }
        );

        if (response.status === 200) {
            console.log(`WhatsApp consent message sent successfully to ${formattedPhone}`);
            return true;
        } else {
            throw new Error(`WhatsApp API returned status ${response.status}`);
        }
    } catch (error: any) {
        console.error(`Error sending WhatsApp consent message (attempt ${retryCount + 1}):`, error.message);
        
        if (retryCount < RATE_LIMITS.MAX_RETRIES) {
            console.log(`Retrying in ${RATE_LIMITS.RETRY_DELAY_MS}ms...`);
            await new Promise(resolve => setTimeout(resolve, RATE_LIMITS.RETRY_DELAY_MS));
            return sendWhatsAppMessageWithButtons(to, templateName, templateParams, buttons, retryCount + 1);
        }
        
        console.error('All retry attempts exhausted');
        return false;
    }
}

// NEW: Function to process Firebase URL for WhatsApp template
function processFirebaseUrlForWhatsApp(pdfUrl: string): string {
    if (!pdfUrl) {
        console.warn('No PDF URL provided');
        return '';
    }

    const firebaseBaseUrl = 'https://firebasestorage.googleapis.com/';
    
    // Check if URL starts with Firebase Storage URL
    if (pdfUrl.startsWith(firebaseBaseUrl)) {
        // Extract everything after the base URL
        const urlPath = pdfUrl.substring(firebaseBaseUrl.length);
        console.log(`Processed Firebase URL: ${firebaseBaseUrl} + ${urlPath}`);
        return urlPath;
    }
    
    // If it's not a Firebase URL, return as is (for other URLs)
    console.log(`Non-Firebase URL passed through: ${pdfUrl}`);
    return pdfUrl;
}

// RevenueCat helper functions
const verifyWebhookSignature = (body: Buffer, signature: string, secret: string): boolean => {
    if (!secret || !signature) {
        return true;
    }
    const expectedSignature = crypto
        .createHmac('sha256', secret)
        .update(body)
        .digest('hex');
    return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expectedSignature));
};

const getTierFromProductId = (productId: string): string => {
    console.log(`Determining tier for product: ${productId}`);
    if (productId.startsWith('low_')) return 'low';
    if (productId.startsWith('business_')) return 'business';
    if (productId.startsWith('pro_')) return 'pro';
    if (productId.startsWith('enterprise_')) return 'enterprise';
    if (productId.startsWith('solo_')) return 'solo';
    return 'free';
};

interface UserData {
    userId: string;
    tier: string;
    type: string;
    storage: boolean;
    name: string;
    email: string;
    createdAt: Date;
    updatedAt: Date;
    lastSyncTime: string;
    subscriptionExpiry?: Date;
    storageType?: string;
}

const createDefaultUser = (userId: string): UserData => {
    const now = new Date();
    return {
        userId: userId,
        tier: 'free',
        type: 'free',
        storage: false,
        name: '',
        email: '',
        createdAt: now,
        updatedAt: now,
        lastSyncTime: now.toISOString()
    };
};

const findOrCreateUserDocument = async (userId: string): Promise<{ docId: string; data: any }> => {
    console.log(`Looking for user: ${userId}`);
    try {
        const userDoc = await db.collection('users').doc(userId).get();
        if (userDoc.exists) {
            console.log(`Found existing user: ${userId}`);
            return { docId: userId, data: userDoc.data() };
        }
        
        const newUserData = createDefaultUser(userId);
        await db.collection('users').doc(userId).set(newUserData);
        console.log(`Successfully created new user document with ID: ${userId}`);
        return { docId: userId, data: newUserData };
    } catch (error) {
        console.error(`Error in findOrCreateUserDocument for user ${userId}:`, error);
        throw error;
    }
};

const updateUserSubscription = async (
    docId: string, 
    tier: string, 
    type: string, 
    storage: boolean, 
    expirationDate?: Date
): Promise<void> => {
    console.log(`Updating user ${docId}: tier=${tier}, type=${type}, storage=${storage}`);
    try {
        const updateData: any = {
            tier: tier,
            type: type,
            storage,
            updatedAt: new Date(),
            lastSyncTime: new Date().toISOString()
        };
        
        if (expirationDate) {
            updateData.subscriptionExpiry = expirationDate;
        }
        
        await db.collection('users').doc(docId).update(updateData);
        console.log(`Successfully updated user ${docId} subscription`);
    } catch (error) {
        console.error(`Error updating user ${docId} subscription:`, error);
        throw error;
    }
};

interface RevenueCatEvent {
    type: string;
    app_user_id: string;
    product_id: string;
    expiration_at_ms?: number;
    environment: string;
}

const handleSubscriptionEvent = async (event: RevenueCatEvent): Promise<void> => {
    const userId = event.app_user_id;
    console.log(`Processing event ${event.type} for user: ${userId}`);
    
    try {
        const { docId } = await findOrCreateUserDocument(userId);
        
        switch (event.type) {
            case 'INITIAL_PURCHASE':
            case 'RENEWAL':
            case 'PRODUCT_CHANGE':
                if (event.product_id === 'storage_onetime') {
                    await updateUserSubscription(docId, 'free', 'free', true);
                } else {
                    const tier = getTierFromProductId(event.product_id);
                    const expirationDate = event.expiration_at_ms 
                        ? new Date(event.expiration_at_ms) 
                        : undefined;
                    const storageAccess = tier === 'low' ? false : true;
                    await updateUserSubscription(docId, tier, 'paid', storageAccess, expirationDate);
                }
                break;
                
            case 'CANCELLATION':
            case 'EXPIRATION':
            case 'BILLING_ISSUE':
                const { data: currentUser } = await findOrCreateUserDocument(userId);
                const keepStorage = currentUser?.storage && 
                    (currentUser?.storageType === 'onetime' || event.product_id !== 'storage_onetime');
                await updateUserSubscription(docId, 'free', 'free', keepStorage || false);
                break;
                
            case 'NON_RENEWING_PURCHASE':
                if (event.product_id === 'storage_onetime') {
                    await db.collection('users').doc(docId).update({
                        storage: true,
                        storageType: 'onetime',
                        updatedAt: new Date(),
                        lastSyncTime: new Date().toISOString()
                    });
                }
                break;
                
            default:
                console.log(`Unhandled event type: ${event.type}`);
        }
        
        console.log(`Successfully processed ${event.type} for user ${userId}`);
    } catch (error) {
        console.error(`Failed to process event for user ${userId}:`, error);
        throw error;
    }
};

// UPDATED: New invoice notification function with consent check
// async function sendNewInvoiceNotification(invoice: any, fallbackInvoiceId: string | null = null): Promise<boolean> {
//     try {
//         const invoiceLocalId = invoice.localId || fallbackInvoiceId || 'unknown';
//         console.log(`Sending new invoice notification for invoice ${invoiceLocalId}`);
//         const { tenant, property, user, company } = await getInvoiceContext(invoice, fallbackInvoiceId);
        
//         if (!canSendNotification(user, 'invoice')) {
//             console.log(`User ${user.localId} cannot receive invoice notifications`);
//             return false;
//         }

//         // CHECK CONSENT FIRST
//         const consentCheck = await checkTenantConsent(tenant.phone);
//         if (!consentCheck.hasConsent) {
//             console.log(`No consent for tenant ${tenant.name} (${tenant.phone}), sending consent request`);
//             return await sendConsentRequest(tenant, property, company, user);
//         }

//         const shouldSendNewNotification = !invoice.hasOwnProperty('isNew') || invoice.isNew === true;
        
//         if (!shouldSendNewNotification) {
//             console.log(`Invoice ${invoiceLocalId} already processed for new invoice (isNew=false)`);
//             return false;
//         }

//         if (invoice.pdfStatus === 'paid' || invoice.status === 'paid') {
//             console.log(`Invoice ${invoiceLocalId} is already paid, skipping new invoice notification`);
//             return false;
//         }

//         if (!tenant.phone) {
//             console.error(`No phone number found for tenant ${tenant.name}`);
//             return false;
//         }

//         const templateParams = [
//             tenant.name,
//             invoice.billingMonth,
//             property.name,
//             company?.name || user.name,
//             company?.phone || user.phone || '',
//             company?.email || user.email
//         ];

//         // Process the PDF URL for WhatsApp template
//         const processedUrl = processFirebaseUrlForWhatsApp(invoice.pdfUrl);

//         console.log(`Sending NEW INVOICE to phone: ${tenant.phone}, template: ${TEMPLATES.NEW_INVOICE}`);
//         console.log(`Template params:`, templateParams);
//         console.log(`Original PDF URL: ${invoice.pdfUrl}`);
//         console.log(`Processed URL parameter: ${processedUrl}`);
        
//         const success = await sendWhatsAppMessage(tenant.phone, TEMPLATES.NEW_INVOICE, templateParams, processedUrl);
        
//         if (success) {
//             await updateInvoiceFlags(invoice.userId, invoiceLocalId, { isNew: false });
//             console.log(`Successfully sent new invoice notification for invoice ${invoiceLocalId}`);
//         }
        
//         return success;
//     } catch (error) {
//         console.error('Error sending new invoice notification:', error);
//         return false;
//     }
// }

// // UPDATED: Payment success notification function with consent check
// async function sendPaymentSuccessNotification(invoice: any, fallbackInvoiceId: string | null = null): Promise<boolean> {
//     try {
//         const invoiceLocalId = invoice.localId || fallbackInvoiceId || 'unknown';
//         console.log(`Sending payment success notification for invoice ${invoiceLocalId}`);
//         const { tenant, property, user, company } = await getInvoiceContext(invoice, fallbackInvoiceId);
        
//         if (!canSendNotification(user, 'payment')) {
//             console.log(`User ${user.localId} cannot receive payment notifications`);
//             return false;
//         }

//         // CHECK CONSENT FIRST
//         const consentCheck = await checkTenantConsent(tenant.phone);
//         if (!consentCheck.hasConsent) {
//             console.log(`No consent for tenant ${tenant.name} (${tenant.phone}), sending consent request`);
//             return await sendConsentRequest(tenant, property, company, user);
//         }

//         const isInvoicePaid = invoice.pdfStatus === 'paid' || invoice.isPaid;
//         const notificationAlreadySent = invoice.hasPaid === true;
        
//         if (!isInvoicePaid) {
//             console.log(`Invoice ${invoiceLocalId} is not paid yet, skipping payment notification`);
//             return false;
//         }
        
//         if (notificationAlreadySent) {
//             console.log(`Invoice ${invoiceLocalId} payment notification already sent (isPaid=true)`);
//             return false;
//         }

//         if (!tenant.phone) {
//             console.error(`No phone number found for tenant ${tenant.name}`);
//             return false;
//         }

//         const templateParams = [
//             tenant.name,
//             formatCurrency(invoice.amountPaid),
//             `${property.name} ${tenant.unitNumber || ''}`
//         ];

//         // Process the PDF URL for WhatsApp template
//         const processedUrl = processFirebaseUrlForWhatsApp(invoice.pdfUrl);

//         console.log(`Sending PAYMENT SUCCESS to phone: ${tenant.phone}, template: ${TEMPLATES.PAYMENT_SUCCESS}`);
//         console.log(`Template params:`, templateParams);
//         console.log(`Original PDF URL: ${invoice.pdfUrl}`);
//         console.log(`Processed URL parameter: ${processedUrl}`);
        
//         const success = await sendWhatsAppMessage(tenant.phone, TEMPLATES.PAYMENT_SUCCESS, templateParams, processedUrl);
        
//         if (success) {
//             await updateInvoiceFlags(invoice.userId, invoiceLocalId, { hasPaid: true });
//             console.log(`Successfully sent payment success notification for invoice ${invoiceLocalId}`);
//         }
        
//         return success;
//     } catch (error) {
//         console.error('Error sending payment success notification:', error);
//         return false;
//     }
// }

// WhatsApp API helper functions
// Enhanced error handling for WhatsApp API
async function sendWhatsAppMessage(
    to: string, 
    templateName: string, 
    templateParams: string[], 
    buttonUrl?: string, 
    retryCount: number = 0
): Promise<boolean> {
    try {
        if (!checkRateLimit('whatsapp_api')) {
            console.log('Rate limit exceeded, queuing message');
            if (retryCount < RATE_LIMITS.MAX_RETRIES) {
                await new Promise(resolve => setTimeout(resolve, RATE_LIMITS.RETRY_DELAY_MS));
                return sendWhatsAppMessage(to, templateName, templateParams, buttonUrl, retryCount + 1);
            }
            throw new Error('Rate limit exceeded after retries');
        }

        const cleanPhone = to.replace(/\D/g, '');
        const formattedPhone = cleanPhone.startsWith('254') ? cleanPhone :
            cleanPhone.startsWith('0') ? '254' + cleanPhone.substring(1) :
            cleanPhone.startsWith('7') ? '254' + cleanPhone : cleanPhone;

        console.log(`Attempting to send WhatsApp message to: ${formattedPhone}, template: ${templateName}`);

        const messagePayload: any = {
            messaging_product: 'whatsapp',
            to: formattedPhone,
            type: 'template',
            template: {
                name: templateName,
                language: { code: 'en' },
                components: [
                    {
                        type: 'body',
                        parameters: templateParams.map(param => ({
                            type: 'text',
                            text: param
                        }))
                    }
                ]
            }
        };

        // Use processed URL directly (already cut from Firebase base)
        if (buttonUrl && buttonUrl.trim() !== '') {
            messagePayload.template.components.push({
                type: 'button',
                sub_type: 'url',
                index: '1',
                parameters: [{ 
                    type: 'text', 
                    text: buttonUrl // This is now the processed URL path
                }]
            });
            console.log(`Added button URL parameter: ${buttonUrl}`);
        }

        console.log('WhatsApp payload:', JSON.stringify(messagePayload, null, 2));

        const response = await axios.post(
            `${WHATSAPP_CONFIG.BASE_URL}/${WHATSAPP_CONFIG.VERSION}/${WHATSAPP_CONFIG.PHONE_NUMBER_ID}/messages`,
            messagePayload,
            {
                headers: {
                    'Authorization': `Bearer ${WHATSAPP_CONFIG.ACCESS_TOKEN}`,
                    'Content-Type': 'application/json'
                },
                timeout: 10000
            }
        );

        if (response.status === 200) {
            console.log(`WhatsApp message sent successfully to ${formattedPhone}`);
            return true;
        } else {
            throw new Error(`WhatsApp API returned status ${response.status}`);
        }
    } catch (error: any) {
        console.error(`Error sending WhatsApp message (attempt ${retryCount + 1}):`, error.message);
        
        if (axios.isAxiosError(error)) {
            const status = error.response?.status;
            const errorData = error.response?.data;
            
            console.error('WhatsApp API Error Details:', {
                status,
                data: errorData,
                headers: error.response?.headers
            });

            // Handle specific error codes
            if (status === 400) {
                const errorCode = errorData?.error?.code;
                const errorMessage = errorData?.error?.message;
                
                console.error(`WhatsApp API Bad Request - Code: ${errorCode}, Message: ${errorMessage}`);
                
                // Common error codes and their meanings
                switch (errorCode) {
                    case 131032:
                        console.error('SOLUTION: Phone number not registered as test recipient. Add it in Meta Developer Console.');
                        break;
                    case 131026:
                        console.error('SOLUTION: Template not found or not approved. Check template name and approval status.');
                        break;
                    case 131047:
                        console.error('SOLUTION: Re-engagement message required. User needs to initiate conversation first.');
                        break;
                    case 131051:
                        console.error('SOLUTION: Template parameter count mismatch. Check template parameters.');
                        break;
                    default:
                        console.error('SOLUTION: Check WhatsApp Business API documentation for error code:', errorCode);
                }
                
                // Log to Firestore for tracking
                try {
                    await db.collection('whatsapp_errors').add({
                        phone: to,
                        template: templateName,
                        errorCode,
                        errorMessage,
                        status,
                        timestamp: FieldValue.serverTimestamp(),
                        retryCount
                    });
                } catch (logError) {
                    console.error('Failed to log WhatsApp error:', logError);
                }
                
                return false; // Don't retry bad requests
            }
            
            if (status === 429 && retryCount < RATE_LIMITS.MAX_RETRIES) {
                console.log('Rate limited, retrying...');
                await new Promise(resolve => setTimeout(resolve, RATE_LIMITS.RETRY_DELAY_MS * (retryCount + 1)));
                return sendWhatsAppMessage(to, templateName, templateParams, buttonUrl, retryCount + 1);
            }
        }
        
        if (retryCount < RATE_LIMITS.MAX_RETRIES) {
            console.log(`Retrying in ${RATE_LIMITS.RETRY_DELAY_MS}ms...`);
            await new Promise(resolve => setTimeout(resolve, RATE_LIMITS.RETRY_DELAY_MS));
            return sendWhatsAppMessage(to, templateName, templateParams, buttonUrl, retryCount + 1);
        }
        
        console.error('All retry attempts exhausted');
        return false;
    }
}

// Helper function to check if user can receive notifications
function canSendNotification(user: any, messageType: string): boolean {
    if (user.type !== 'paid') return false;
    
    // Check lastSyncTime recency (must be less than 8 days old)
    if (user.lastSyncTime) {
        const syncTime = new Date(user.lastSyncTime);
        const daysSinceSync = (Date.now() - syncTime.getTime()) / (1000 * 60 * 60 * 24);
        if (daysSinceSync > 8) {
            console.log(`User ${user.userId} sync too old: ${daysSinceSync} days`);
            return false;
        }
    } else {
        console.log(`User ${user.userId} has no lastSyncTime`);
        return false;
    }

    const allowedTypes = TIER_PERMISSIONS[user.tier] || [];
    return allowedTypes.includes(messageType);
}

// Helper function to check overdue conditions
function shouldSendOverdueMessage(invoice: any, user: any): boolean {
    if (!canSendNotification(user, 'overdue')) return false;
    
    // Check if invoice is unpaid and overdue
    if (invoice.totalAmount <= invoice.amountPaid) return false;
    
    const dueDate = new Date(invoice.dueDate);
    const now = new Date();
    if (now <= dueDate) return false;
    
    // Check if lastSyncTime is less than 3 days old (more recent requirement for overdue)
    if (user.lastSyncTime) {
        const syncTime = new Date(user.lastSyncTime);
        const daysSinceSync = (Date.now() - syncTime.getTime()) / (1000 * 60 * 60 * 24);
        if (daysSinceSync > 3) {
            console.log(`User ${user.userId} sync too old for overdue: ${daysSinceSync} days`);
            return false;
        }
    }
    
    // Check if already sent (isDue flag)
    return invoice.isDue !== true;
}

// Helper function to get property and tenant data - FLATTENED STRUCTURE
async function getInvoiceContext(invoice: any, fallbackInvoiceId: string | null = null): Promise<any> {
    const userId = invoice.userId.toString();
    const invoiceLocalId = fallbackInvoiceId || invoice.localId || 'unknown';
    
    console.log(`Getting invoice context for invoice ${invoiceLocalId}, user ${userId}`);

    // Get tenant data from flattened structure
    const tenantDoc = await db
        .collection('users')
        .doc(userId)
        .collection('tenants')
        .doc(invoice.tenantId.toString())
        .get();

    if (!tenantDoc.exists) {
        throw new Error(`Tenant not found: ${invoice.tenantId} in flattened structure`);
    }

    const tenantData = tenantDoc.data()!;
    console.log(`Found tenant: ${tenantData.name}, phone: ${tenantData.phone}`);

    // Get property data from flattened structure
    const propertyDoc = await db
        .collection('users')
        .doc(userId)
        .collection('properties')
        .doc(invoice.propertyId.toString())
        .get();

    if (!propertyDoc.exists) {
        throw new Error(`Property not found: ${invoice.propertyId} in flattened structure`);
    }

    const propertyData = propertyDoc.data()!;
    console.log(`Found property: ${propertyData.name}`);

    // Get user data
    const userDoc = await db.collection('users').doc(userId).get();
    if (!userDoc.exists) {
        throw new Error(`User not found: ${userId}`);
    }

    const userData = userDoc.data()!;
    console.log(`Found user: ${userData.name || userData.email}`);

    return {
        tenant: tenantData,
        property: propertyData,
        user: userData,
        company: userData?.company
    };
}

// Helper function to format currency
function formatCurrency(amount: number): string {
    return `KES ${amount.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

// Helper function to calculate days overdue
function getDaysOverdue(dueDate: string): number {
    const due = new Date(dueDate);
    const now = new Date();
    const diffTime = now.getTime() - due.getTime();
    return Math.ceil(diffTime / (1000 * 60 * 60 * 24));
}

// UPDATED: Send overdue notification with consent check
// async function sendOverdueNotification(invoice: any, fallbackInvoiceId: string | null = null): Promise<boolean> {
//     try {
//         const invoiceLocalId = invoice.localId || fallbackInvoiceId || 'unknown';
//         console.log(`Checking overdue notification for invoice ${invoiceLocalId}`);
//         const { tenant, user, property, company } = await getInvoiceContext(invoice, fallbackInvoiceId);
        
//         if (!shouldSendOverdueMessage(invoice, user)) {
//             console.log(`Should not send overdue message for invoice ${invoiceLocalId}`);
//             return false;
//         }

//         // CHECK CONSENT FIRST
//         const consentCheck = await checkTenantConsent(tenant.phone);
//         if (!consentCheck.hasConsent) {
//             console.log(`No consent for tenant ${tenant.name} (${tenant.phone}), sending consent request`);
//             return await sendConsentRequest(tenant, property, company, user);
//         }

//         if (!tenant.phone) {
//             console.error(`No phone number found for tenant ${tenant.name}`);
//             return false;
//         }

//         const daysOverdue = getDaysOverdue(invoice.dueDate);
//         const outstandingAmount = invoice.totalAmount - invoice.amountPaid;

//         const templateParams = [
//             'Reminder: Pay your current and bills',
//             formatCurrency(outstandingAmount),
//             daysOverdue.toString(),
//             'late fees'
//         ];

//         // Process the PDF URL for WhatsApp template
//         const processedUrl = processFirebaseUrlForWhatsApp(invoice.pdfUrl);

//         console.log(`Sending overdue to phone: ${tenant.phone}, days overdue: ${daysOverdue}`);
//         console.log(`Original PDF URL: ${invoice.pdfUrl}`);
//         console.log(`Processed URL parameter: ${processedUrl}`);
        
//         const success = await sendWhatsAppMessage(tenant.phone, TEMPLATES.OVERDUE, templateParams, processedUrl);
        
//         if (success) {
//             await updateInvoiceFlags(invoice.userId, invoiceLocalId, { isDue: true });
//             console.log(`Successfully sent overdue notification for invoice ${invoiceLocalId}`);
//         }
        
//         return success;
//     } catch (error) {
//         console.error('Error sending overdue notification:', error);
//         return false;
//     }
// }

// Helper function to update invoice flags - FLATTENED STRUCTURE
async function updateInvoiceFlags(userId: string, invoiceLocalId: string, flags: any): Promise<void> {
    try {
        console.log(`Updating invoice ${invoiceLocalId} flags in flattened structure:`, flags);
        
        const invoiceRef = db
            .collection('users')
            .doc(userId.toString())
            .collection('invoices')
            .doc(invoiceLocalId.toString());

        await invoiceRef.update(flags);
        console.log(`Updated invoice ${invoiceLocalId} flags:`, flags);
    } catch (error) {
        console.error('Error updating invoice flags:', error);
        throw error;
    }
}

// Notification-bookkeeping fields that processInvoiceNotifications itself writes
// back to the invoice document via updateInvoiceFlags(). Each of those writes
// re-triggers onDocumentWritten, so we need to recognize and skip our own
// follow-up writes below - otherwise every notification run causes 1-2 extra
// self-triggered re-runs that can re-send notifications against a stale
// snapshot (the re-run's `before`/`after` predates the OTHER flag write that
// was still in flight) before the flags settle.
// appClaimedAt is written by the app when it adopts a Desk-created invoice; it is not a real change to the invoice.
// lastSyncTime / lastModified are stamped on EVERY invoice by every app sync (FirebaseSync.uploadInvoices), so without
// them here each sync looked like a real edit and re-ran the notification job for every invoice: each run reserved
// SMS credits (and WhatsApp credits) and refunded them when the send failed or was skipped, so users/{id}.tokens
// bounced up and down (104 -> 102 -> 100 -> 102 -> 104) and unsent notifications were retried on every sync.
const NOTIFICATION_FLAG_KEYS = ['isNew', 'hasPaid', 'isDue', 'paidNotifiedAmount', 'lastReceiptCode', 'lastReceiptUrl', 'lastReceiptAt', 'appClaimedAt', 'lastSyncTime', 'lastModified'];

// Returns true if `after` differs from `before` only in the notification
// flag fields above - i.e. this write was caused by our own updateInvoiceFlags()
// call rather than a real change to the invoice (creation, payment, edits, etc).
function isFlagsOnlySelfTrigger(before: any, after: any): boolean {
    if (!before) {
        return false; // Document creation - always process
    }

    const allKeys = new Set([...Object.keys(before), ...Object.keys(after)]);
    for (const key of allKeys) {
        if (NOTIFICATION_FLAG_KEYS.includes(key)) {
            continue; // Ignore differences in the flags themselves
        }
        if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
            return false; // Something other than a flag changed - process normally
        }
    }
    return true;
}

// NEW: Consent handler function
// Short invoice link redirect: https://plot.samuhia.co.ke/i/<code> -> the invoice PDF.
// Served through the Hosting rewrite "/i/**" (see firebase.json).
export const invoiceLink = onRequest({
    timeoutSeconds: 15,
    memory: '256MiB',
    // Hosting rewrites cannot target africa-south1, so this one function lives in a supported region
    region: 'europe-west1',
    invoker: 'public'
}, async (req, res) => {
    res.set("X-Robots-Tag", "noindex, nofollow");
    res.set("Referrer-Policy", "no-referrer");
    res.set("Cache-Control", "no-store");

    if (req.method !== "GET" && req.method !== "HEAD") {
        res.status(405).type("text/plain").send("Method not allowed");
        return;
    }
    const code = parseShortCode(req.path);
    if (!code) {
        res.status(404).type("text/plain").send("Link not found.");
        return;
    }
    try {
        const ref = db.collection("shortLinks").doc(code);
        const snap = await ref.get();
        if (!snap.exists) {
            res.status(404).type("text/plain").send("Link not found or expired.");
            return;
        }
        const data = snap.data() || {};
        let target: unknown = data.url;
        if (data.kind !== "receipt") {
            // An invoice link. Once the invoice is paid it opens the RECEIPT (signed, verifiable) - never the paid invoice PDF.
            const inv = await db.collection("users").doc(String(data.userId))
                .collection("invoices").doc(String(data.invoiceId)).get();
            const i = inv.data() || {};
            if (i.isPaid === true || i.pdfStatus === "paid" || i.status === "paid") {
                if (!isAllowedRedirectTarget(i.lastReceiptUrl)) {
                    res.status(404).type("text/plain").send("Your receipt is being prepared. Please try again in a minute.");
                    return;
                }
                target = i.lastReceiptUrl;
            } else if (isAllowedRedirectTarget(i.pdfUrl)) {
                target = i.pdfUrl;
            }
        }

        if (!isAllowedRedirectTarget(target)) {
            res.status(404).type("text/plain").send("Link not found or expired.");
            return;
        }
        if (req.method === "GET") {
            await ref.update({ clicks: FieldValue.increment(1), lastClickAt: FieldValue.serverTimestamp() })
                .catch(() => undefined);
        }
        // Invoices already download correctly through the plain redirect: leave them exactly as they were.
        if (!String(target).includes("/o/receipts%2F")) { res.redirect(302, String(target)); return; }
        // Receipts: stream the file from here instead of redirecting: the short URL stays in the address bar, and we control
        // Content-Disposition (Storage download URLs are always inline, so browsers showed a preview with no download).
        // Default = download; ?view=1 = open in the browser's PDF viewer.
        const upstream = await fetch(String(target));
        if (!upstream.ok || !upstream.body) {
            res.status(404).type("text/plain").send("Document not available. Please try again later.");
            return;
        }
        const base = decodeURIComponent(new URL(String(target)).pathname.split("/").pop() || "").split("/").pop() || "";
        const fname = (/\.pdf$/i.test(base) ? base : `${data.kind === "receipt" ? "Receipt" : "Invoice"}_${code}.pdf`).replace(/[^A-Za-z0-9._-]/g, "_");
        res.set({
            "Content-Type": "application/pdf",
            "Content-Disposition": `${req.query.view === "1" ? "inline" : "attachment"}; filename="${fname}"`,
        });
        const len = upstream.headers.get("content-length");
        if (len) res.set("Content-Length", len);
        if (req.method === "HEAD") { res.status(200).end(); return; }
        Readable.fromWeb(upstream.body as any).on("error", () => { if (!res.headersSent) res.status(500).end(); else res.end(); }).pipe(res);
    } catch (error) {
        console.error("invoiceLink error:", error);
        res.status(500).type("text/plain").send("Something went wrong. Please try again.");
    }
});

export const handleConsent = onRequest({
    timeoutSeconds: 30,
    memory: '256MiB',
    region: 'africa-south1'
}, async (req, res) => {
    try {
        const { phone, name, agent, company, property, status, date } = req.query;
        
        if (!phone || !status) {
            res.status(400).send("Missing required parameters: phone, status.");
            return;
        }
        
        const normalizedPhone = phone.toString().replace(/\D/g, ''); // digits only
        const allowedRef = db.collection("allowed").doc(normalizedPhone);
        
        if (status.toString().toLowerCase() === "allow") {
            await allowedRef.set(
                {
                    phone: normalizedPhone,
                    name: name?.toString() || null,
                    agent: agent?.toString() || null,
                    company: company?.toString() || null,
                    property: property?.toString() || null,
                    status: "allowed",
                    updatedAt: FieldValue.serverTimestamp(),
                    date: date?.toString() || null,
                },
                { merge: true }
            );
            console.log(`Consent allowed for phone: ${normalizedPhone}`);
        } else if (status.toString().toLowerCase() === "stop") {
            await allowedRef.set(
                {
                    phone: normalizedPhone,
                    status: "stopped",
                    updatedAt: FieldValue.serverTimestamp(),
                    date: date?.toString() || null,
                },
                { merge: true }
            );
            console.log(`Consent stopped for phone: ${normalizedPhone}`);
        } else {
            res.status(400).send("Invalid status. Use 'allow' or 'stop'.");
            return;
        }
        
        // Simple branded response
        res.set("Content-Type", "text/html");
        res.status(200).send(`
            <!DOCTYPE html>
            <html>
                <head>
                    <title>Consent Updated</title>
                    <style>
                        body {
                            font-family: Arial, sans-serif;
                            background: #f9f9f9;
                            padding: 40px;
                            text-align: center;
                        }
                        .box {
                            display: inline-block;
                            background: #fff;
                            border-radius: 8px;
                            padding: 30px;
                            box-shadow: 0 2px 6px rgba(0,0,0,0.1);
                        }
                        h1 { color: #4CAF50; margin-bottom: 20px; }
                        p { font-size: 16px; }
                    </style>
                </head>
                <body>
                    <div class="box">
                        <h1>✅ Success</h1>
                        <p>Consent status for <strong>${normalizedPhone}</strong> updated to <strong>${status}</strong>.</p>
                    </div>
                </body>
            </html>
        `);
    } catch (error) {
        console.error("Error handling consent:", error);
        res.status(500).send("Internal server error.");
    }
});

// RevenueCat Webhook Handler - Deployed to South Africa region
export const plotWebhook = onRequest({
    timeoutSeconds: 60,
    memory: '512MiB',
    cors: false,
    maxInstances: 10,
    region: 'africa-south1'
}, async (req, res) => {
    console.log(`Webhook request received: ${req.method}`);
    if (req.method !== 'POST') {
        res.status(405).json({ error: 'Method not allowed' });
        return;
    }
    
    try {
        const signature = req.headers['authorization']?.toString().replace('Bearer ', '') ||
            req.headers['x-revenuecat-signature']?.toString();
        const webhookSecret = process.env.REVENUECAT_WEBHOOK_SECRET;
        const rawBody = Buffer.from(req.rawBody || req.body);
        
        if (signature && webhookSecret) {
            if (!verifyWebhookSignature(rawBody, signature, webhookSecret)) {
                console.error('Invalid webhook signature');
                res.status(401).json({ error: 'Invalid signature' });
                return;
            }
        }
        
        const event = JSON.parse(rawBody.toString());
        console.log(`Received RevenueCat webhook: ${event.event.type} for user ${event.event.app_user_id}`);
        
        await handleSubscriptionEvent(event.event);
        
        const response = {
            received: true,
            processed: true,
            eventType: event.event.type,
            userId: event.event.app_user_id
        };
        
        res.status(200).json(response);
    } catch (error: any) {
        console.error('Webhook processing error:', error);
        res.status(500).json({
            error: 'Internal server error',
            message: error.message
        });
    }
});

export const plotWebhookHealth = onRequest({
    timeoutSeconds: 10,
    memory: '128MiB',
    region: 'africa-south1'
}, async (req, res) => {
    res.status(200).json({
        status: 'healthy',
        timestamp: new Date().toISOString(),
        service: 'plotWebhook',
        region: 'africa-south1'
    });
});

// Payment -> signed receipt -> tenant. The trigger is CHEAP (256MiB, many events per instance): it only spots new money and puts a
// de-duplicated task on a queue. The heavy part (Chromium) runs in receiptWorker, which the queue throttles - a burst of
// payments (month start) waits in the queue instead of spinning up dozens of 2GiB instances.
export const processPaymentReceipts = onDocumentWritten({
    document: 'users/{userId}/invoices/{invoiceId}',
    region: 'africa-south1',
}, async (event) => {
    try {
        if (!event.data?.after.exists) return;
        const invoice = event.data.after.data();
        const before = event.data.before?.exists ? event.data.before.data() : null;
        if (!invoice || invoice.deleted === true) return;
        const { invoiceId, userId } = event.params;
        const cumulative = Math.round((Number(invoice.amountPaid) || 0) * 100) / 100;
        // The money THIS write added. A new document (first sync of an invoice paid offline) counts what the tenant was not yet told about.
        const paidNow = Math.round((cumulative - (before ? Number(before.amountPaid) || 0 : notifiedPaidAmount(invoice))) * 100) / 100;
        if (paidNow <= 0) return;
        await getFunctions().taskQueue('locations/us-central1/functions/receiptWorker').enqueue(
            { userId, invoiceId, paidNow, cumulative },
            { id: `${userId}_${invoiceId}_${Math.round(cumulative * 100)}`, dispatchDeadlineSeconds: 300 },   // same payment -> same task id -> never queued twice
        );
    } catch (error: any) {
        if (error?.code === 'functions/task-already-exists' || /already exists/i.test(String(error?.message))) return;
        console.error('processPaymentReceipts error:', error);
    }
});

export const receiptWorker = onTaskDispatched({
    region: 'us-central1',
    memory: '2GiB',
    timeoutSeconds: 120,
    concurrency: 1,
    maxInstances: 5,
    retryConfig: { maxAttempts: 4, minBackoffSeconds: 30 },
    rateLimits: { maxConcurrentDispatches: 5, maxDispatchesPerSecond: 2 },
    secrets: BUNDLE_SECRETS,
}, async (req) => {
    const { userId, invoiceId, paidNow, cumulative } = req.data as { userId: string; invoiceId: string; paidNow: number; cumulative: number };
    const snap = await db.collection('users').doc(String(userId)).collection('invoices').doc(String(invoiceId)).get();
    if (!snap.exists) return;
    const invoice = snap.data()!;
    if (invoice.deleted === true) return;
    if (!invoice.localId) invoice.localId = invoiceId;
    if (invoice.userId === undefined) invoice.userId = userId;
    await sendPaymentReceiptNotification(invoice, invoiceId, Number(paidNow), Number(cumulative));
    // The claim is released only when nothing was issued: throw so the queue retries with backoff.
    const claim = await snap.ref.collection('receipts').doc(String(Math.round(Number(cumulative) * 100))).get();
    if (!claim.exists) throw new Error(`receipt for ${invoiceId}@${cumulative} not issued; retrying`);
});

// Main Cloud Function - Invoice Document Trigger - SOUTH AFRICA REGION
// Public unit listing: mirrors users/{userId}/properties/{propertyId}/units/{unitId} to the top-level /units collection
// (doc id = {ownerId}_{unitId}). Only unit facts are copied: never the landlord's id or any tenant data.
export const mirrorPublicUnit = onDocumentWritten({
    document: 'users/{userId}/properties/{propertyId}/units/{unitId}',
    region: 'africa-south1'
}, async (event) => {
    const before = event.data?.before.data();
    const after = event.data?.after.data();
    const { unitId } = event.params;

    // Deleted: remove the public copy
    if (!after) {
        if (before?.ownerId) await db.collection('units').doc(`${before.ownerId}_${unitId}`).delete();
        return;
    }
    // The owner id is allocated on the property's first sync; later writes carry it.
    if (!after.ownerId) return;

    await db.collection('units').doc(`${after.ownerId}_${unitId}`).set({
        ownerId: after.ownerId,
        unitId: Number(unitId),
        unitNumber: after.unitNumber ?? '',
        unitType: after.unitType ?? 'residential',
        unitSize: after.unitSize ?? 'other',
        condition: after.condition ?? 'maintained',
        status: after.status ?? 'vacant',
        rentAmount: after.rentAmount ?? 0,
        depositAmount: after.depositAmount ?? 0,
        updatedAt: FieldValue.serverTimestamp()
    });
});

export const processInvoiceNotifications = onDocumentWritten({
    document: 'users/{userId}/invoices/{invoiceId}',
    region: 'africa-south1',
    secrets: BUNDLE_SECRETS   // HostPinnacle credentials live in the bundle; without this every SMS failed with "Invalid credentials"
}, async (event) => {
    try {
        const { userId, invoiceId } = event.params;
        console.log(`TRIGGER FIRED! Processing invoice ${invoiceId} for user ${userId} in South Africa region`);
        
        if (!event.data?.after.exists) {
            console.log(`Invoice ${invoiceId} was deleted, skipping notifications`);
            return;
        }

        const invoice = event.data.after.data();
        const previousInvoice = event.data.before?.exists ? event.data.before.data() : null;
        
        if (!invoice) {
            console.error('No invoice data found in event');
            return;
        }

        // Add localId from document path if missing
        if (!invoice.localId) {
            console.log(`Invoice missing localId, using document ID: ${invoiceId}`);
            invoice.localId = invoiceId;
        }
        
        console.log(`Raw invoice data:`, JSON.stringify(invoice, null, 2));

        // Skip re-runs caused by our own updateInvoiceFlags() writes below.
        // Without this, a write that only sets isNew/hasPaid/isDue re-triggers
        // this function against a snapshot that predates any OTHER flag write
        // still in flight from the original run, which can re-send a
        // notification (e.g. a duplicate overdue SMS) before the flags settle.
        if (isFlagsOnlySelfTrigger(previousInvoice, invoice)) {
            console.log(`Invoice ${invoiceId} write was a flags-only update from a previous notification run - skipping`);
            return;
        }
        
        // Determine notification needs based on YOUR logic
        const isInvoicePaid = invoice.pdfStatus === 'paid' || invoice.isPaid;
        const wasPreviouslyPaid = previousInvoice ? 
            (previousInvoice.pdfStatus === 'paid' || previousInvoice.isPaid) : false;
        
        const paymentStatusChanged = wasPreviouslyPaid !== isInvoicePaid;

        console.log(`Invoice analysis:`);
        console.log(`- Current status: ${invoice.pdfStatus || invoice.status || 'pending'}`);
        console.log(`- Previous status: ${previousInvoice?.pdfStatus || previousInvoice?.status || 'none'}`);
        console.log(`- isInvoicePaid: ${isInvoicePaid}`);
        console.log(`- wasPreviouslyPaid: ${wasPreviouslyPaid}`);
        console.log(`- paymentStatusChanged: ${paymentStatusChanged}`);
        console.log(`- isNew flag: ${invoice.isNew}`);
        console.log(`- isPaid flag: ${invoice.isPaid}`);
        console.log(`- isDue flag: ${invoice.isDue}`);

        let notificationsSent = 0;

        // 1. New Invoice Notification
        // Send if: isNew flag missing OR isNew=true, AND invoice not paid
        const shouldSendNewNotification = (!invoice.hasOwnProperty('isNew') || invoice.isNew === true) && !isInvoicePaid;
        
        if (shouldSendNewNotification) {
            console.log(`Attempting new invoice notification for invoice ${invoiceId}`);
            
            const success = await sendNewInvoiceNotification(invoice, invoiceId);

            if (success) {
                notificationsSent++;
                console.log(`New invoice notification sent successfully`);
            } else {
                console.log(`New invoice notification failed`);
            }
        } else {
            console.log(`Skipping new invoice notification - conditions not met`);
        }

        // 2. Payment notifications are sent as signed RECEIPTS by processPaymentReceipts (never as the invoice PDF).

        // 3. Overdue Notification
        if (!isInvoicePaid) {
            console.log(`Attempting overdue notification for invoice ${invoiceId}`);
            const success = await sendOverdueNotification(invoice, invoiceId);
            if (success) {
                notificationsSent++;
                console.log(`Overdue notification sent successfully`);
            } else {
                console.log(`Overdue notification failed or not needed`);
            }
        }

        console.log(`PROCESSING COMPLETE: Invoice ${invoiceId} processed, ${notificationsSent} notifications sent`);

        // Log the processing result
        await db.collection('notification_logs').add({
            invoiceId: invoice.localId || invoiceId,
            userId: parseInt(userId),
            tenantId: invoice.tenantId,
            propertyId: invoice.propertyId,
            timestamp: FieldValue.serverTimestamp(),
            notificationsSent,
            isInvoicePaid,
            wasPreviouslyPaid,
            paymentStatusChanged,
            processedAt: new Date().toISOString(),
            flags: {
                isNew: invoice.isNew ?? null,
                hasPaid: invoice.hasPaid ?? null,
                isDue: invoice.isDue ?? null
            }
        });
        
    } catch (error: any) {
        console.error('ERROR in processInvoiceNotifications:', error);
        await db.collection('notification_errors').add({
            invoiceId: event.params.invoiceId,
            userId: event.params.userId,
            error: error.message,
            timestamp: FieldValue.serverTimestamp(),
            stack: error.stack
        });
    }
});

// Job: check for overdue invoices. Runs daily 09:00 Nairobi (when: PAY functions/src/scheduler/registry.ts, triggered by PAY's schedulerHub).
export const jobCheckOverdueInvoices = onTaskDispatched({
    ...JOB_QUEUE,
    secrets: BUNDLE_SECRETS   // it sends overdue SMS through the same HostPinnacle path
}, async () => {
    console.log('Starting daily overdue check with flattened structure in South Africa...');
    
    try {
        const usersSnapshot = await db
            .collection('users')
            .where('type', '==', 'paid')
            .get();

        let processedUsers = 0;
        let notificationsSent = 0;

        for (const userDoc of usersSnapshot.docs) {
            try {
                const user = userDoc.data();
                
                if (!canSendNotification(user, 'overdue')) {
                    continue;
                }

                const invoicesSnapshot = await db
                    .collection('users')
                    .doc(userDoc.id)
                    .collection('invoices')
                    .get();

                for (const invoiceDoc of invoicesSnapshot.docs) {
                    const invoice = invoiceDoc.data();
                    
                    if (invoice.totalAmount <= invoice.amountPaid) {
                        continue;
                    }

                    const dueDate = new Date(invoice.dueDate);
                    const now = new Date();
                    
                    if (now > dueDate && invoice.isDue !== true) {
                        const success = await sendOverdueNotification(invoice, invoiceDoc.id);
                        if (success) {
                            notificationsSent++;
                        }
                    }
                }

                processedUsers++;
            } catch (error) {
                console.error(`Error processing user ${userDoc.id}:`, error);
            }
        }

        console.log(`Daily overdue check completed: ${processedUsers} users processed, ${notificationsSent} notifications sent`);

        await db.collection('batch_logs').add({
            type: 'overdue_check',
            timestamp: FieldValue.serverTimestamp(),
            processedUsers,
            notificationsSent,
            completedAt: new Date().toISOString()
        });
    } catch (error) {
        console.error('Error in daily overdue check:', error);
    }
});

// Health check endpoint
export const healthCheck = onRequest({
    region: 'africa-south1',
    secrets: BUNDLE_SECRETS
}, async (req, res) => {
    try {
        const testResponse = await axios.get(
            `${WHATSAPP_CONFIG.BASE_URL}/${WHATSAPP_CONFIG.VERSION}/${WHATSAPP_CONFIG.PHONE_NUMBER_ID}`,
            {
                headers: {
                    'Authorization': `Bearer ${WHATSAPP_CONFIG.ACCESS_TOKEN}`
                }
            }
        );

        res.status(200).json({
            status: 'healthy',
            whatsapp_api: testResponse.status === 200 ? 'connected' : 'error',
            timestamp: new Date().toISOString(),
            region: 'africa-south1'
        });
    } catch (error: any) {
        console.error('Health check failed:', error);
        res.status(500).json({
            status: 'unhealthy',
            error: error.message,
            timestamp: new Date().toISOString(),
            region: 'africa-south1'
        });
    }
});

// ============================================================
// SAMUHIA DESK — Plot Yangu integration (see ./desk). Callables, the landlord-code trigger and the
// reporting of desk requests are exported from ./desk/index; the two functions below need PMS's own SMS
// machinery, so they are created here with it.
// ============================================================
const deskSmsWiring: DeskSmsWiring = {
  normalizePhone: normalizeSmsPhone,
  validateBody: validateStrictSmsBody,
  tokensFor: tokensForMessage,
  send: (mobile, message) => sendHostPinnacleSms({ mobile, message }),
  secrets: BUNDLE_SECRETS,
};
export const deskdelegate = createDeskdelegate(deskSmsWiring);
export const jobRunDeskSmsSchedules = createDeskScheduleRunner(deskSmsWiring);
export { pmsAssignLandlordCode, addSupportAgent, removeSupportAgent, listSupportAgents, createDeskRequest, listDeskRequests } from './desk';
export { generatePaymentReceipt, verifyReceipt } from "./receipts/receipts";
