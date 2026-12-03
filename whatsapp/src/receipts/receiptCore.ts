// receiptCore.ts - pure helpers: canonical form, HMAC signature, verification code. No I/O, unit-testable.
import crypto from 'crypto';

export interface ReceiptFacts {
  v: 1;
  issuerUid: string;
  paymentId: string;
  invoiceNumber: string;
  amount: string;        // fixed 2dp
  currency: string;
  paidAt: string;        // ISO
  payerName: string;
  propertyName: string;
  method: string;
  reference: string;
}

/** Fixed field order -> identical bytes every time. Any edit to a signed field changes the signature. */
export const canonical = (f: ReceiptFacts): string =>
  JSON.stringify([f.v, f.issuerUid, f.paymentId, f.invoiceNumber, f.amount, f.currency, f.paidAt, f.payerName, f.propertyName, f.method, f.reference]);

export const sign = (key: string, f: ReceiptFacts): string =>
  crypto.createHmac('sha256', key).update('sig|' + canonical(f)).digest('hex');

const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // no 0/O/1/I/L
/** Deterministic: the same payment always maps to the same code, so re-downloading never mints a new receipt. */
export function codeFor(key: string, f: ReceiptFacts): string {
  const d = crypto.createHmac('sha256', key).update('code|' + canonical(f)).digest();
  let s = ''; for (let i = 0; i < 12; i++) s += ALPHABET[d[i] % ALPHABET.length];
  return `PYR-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}`;
}
/**
 * Forgiving input: any case, with/without the PYR prefix, with/without dashes, spaces or other separators.
 * Returns the canonical PYR-XXXX-XXXX-XXXX or null. (Codes never contain 0, O, 1, I or L.)
 */
export function normalizeCode(raw: unknown): string | null {
  let s = String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (s.length === 15 && s.startsWith('PYR')) s = s.slice(3);
  if (!/^[2-9A-HJKMNP-Z]{12}$/.test(s)) return null;
  return `PYR-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
}
export const isCode = (c: string): boolean => /^PYR-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/.test(c);

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
export const sha256 = (b: Buffer | string): string => crypto.createHash('sha256').update(b).digest('hex');

/** "John Kamau Mwangi" -> "John K. M." for the public verify page. */
export const maskName = (n: string): string => {
  const p = n.trim().split(/\s+/); return p.length < 2 ? p[0] : [p[0], ...p.slice(1).map((x) => x[0].toUpperCase() + '.')].join(' ');
};
export const esc = (s: unknown): string =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
