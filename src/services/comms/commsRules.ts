// Communications module: pure rules shared by the PMS app and the sendCommsSms function.
// IDENTICAL COPY lives at src/services/comms/commsRules.ts (client) and whatsapp/src/comms.ts (server). Edit both together.
export const COMMS_SENDER_ID = "SAMUHIA";
export const COMMS_CHARS_PER_CREDIT = 150;   // same rule as sendPmsSms: ceil(final message length / 150)
export const COMMS_MAX_COMPOSED = 400;       // HostPinnacle limit for one message (SMS_CONFIG.MAX_LENGTH)254101716473
export const COMMS_MAX_RECIPIENTS = 200;
export const COMMS_BOT_LINK = "https://wa.me/254101716473"; // Plot Yangu WhatsApp bot (appended to tenant reminders)
export const COMMS_CONTACT_LINK = "https://wa.me/254791286165"; // "contact us" for a custom sender ID

export type CommsType = "reminder" | "notice" | "info" | "alert";
export type CommsKind = "tenant" | "landlord" | "caretaker" | "agent" | "staff" | "other";
export const COMMS_TYPES: CommsType[] = ["reminder", "notice", "info", "alert"];
export const COMMS_KINDS: CommsKind[] = ["tenant", "landlord", "caretaker", "agent", "staff", "other"];
export const COMMS_TYPE_LABEL: Record<CommsType, string> = { reminder: "REMINDER", notice: "NOTICE", info: "INFO", alert: "ALERT" };
const KIND_FALLBACK: Record<CommsKind, string> = { tenant: "Tenant", landlord: "Landlord", caretaker: "Caretaker", agent: "Agent", staff: "Colleague", other: "Customer" };

const ALLOWED_BODY = /^[A-Za-z0-9 .,'\-!?():\/]*$/;
const LINK = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|co|ke|net|org|io|ly|me)\b)/i;

/** Why a typed body is refused, or null. The bot link is added by the system AFTER this check, never typed. */
export function commsBodyIssue(body: string): string | null {
  if (LINK.test(body)) return "Links are not allowed in the message.";
  if (!ALLOWED_BODY.test(body)) return "No emojis, symbols or special characters (letters, numbers and . , ' - ! ? ( ) : / only).";
  return null;
}

export function greetName(full: unknown, kind: CommsKind): string {
  const first = (typeof full === "string" ? full.trim() : "").split(/\s+/)[0] ?? "";
  const clean = first.replace(/[^\p{L}'’-]/gu, "");
  return clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : KIND_FALLBACK[kind];
}

/** Tenants get the WhatsApp bot link on reminders only. */
export const wantsBotLink = (type: CommsType, kind: CommsKind): boolean => type === "reminder" && kind === "tenant";

/** core = everything the person typed + greeting + signature (whitelist-checked); text = what is actually sent (core + bot link). */
export function composeComms(i: { name?: string; kind: CommsKind; type: CommsType; body: string; signature: string }): { core: string; text: string } {
  const core = `Dear ${greetName(i.name, i.kind)}, ${COMMS_TYPE_LABEL[i.type]}: ${i.body.trim()} - ${i.signature}`;
  return { core, text: wantsBotLink(i.type, i.kind) ? `${core} Chat us on WhatsApp ${COMMS_BOT_LINK}` : core };
}

export const commsCredits = (text: string): number => Math.max(1, Math.ceil(text.length / COMMS_CHARS_PER_CREDIT));
