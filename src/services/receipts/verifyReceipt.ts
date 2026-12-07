// Client for the public receipt verifier (receipts.ts verifyReceipt, ?format=json). Same HMAC check as the QR page.
export const VERIFY_BASE = 'https://plot-check.samuhia.co.ke';
export interface VerifiedReceipt {
  ok: true; kind?: 'receipt'; code: string; amount: number; currency: string; paidAt: string; payer: string; property: string; invoice: string;
  method: string; issuedBy: string; issuedAt: string; downloadUrl: string | null;
}
/** A signed credit report: PYC- (tenant's own) or PYS- (landlord screening). */
export interface VerifiedCredit {
  ok: true; kind: 'credit'; type: 'tenant' | 'screening'; typeLabel: string; code: string; score: number | null; grade: string | null; risk: string | null; health: number; months: number;
  asOf: string; issuedAt: string; validUntil: string; status: 'current' | 'expired'; subject: string; idLast: string; model: string; basis: string; issuedBy: string; downloadUrl: string | null;
}
export type VerifyResult = VerifiedReceipt | VerifiedCredit | { ok: false; message: string };

/** Accepts PYR- (receipt), PYC- or PYS- (credit report) codes in any case/spacing, or a pasted verify link. */
export function extractCode(raw: string): string {
  const m = String(raw).toUpperCase().match(/(PYR|PYC|PYS)[-\s]?([A-Z0-9]{4})[-\s]?([A-Z0-9]{4})[-\s]?([A-Z0-9]{4})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}-${m[4]}` : '';
}

export async function verifyReceiptCode(raw: string, fetchImpl: typeof fetch = fetch): Promise<VerifyResult> {
  const code = extractCode(raw);
  if (!code) return { ok: false, message: 'That does not look like a receipt or report code. It starts with PYR-, PYC- or PYS- and has 12 letters and numbers.' };
  try {
    const res = await fetchImpl(`${VERIFY_BASE}?c=${encodeURIComponent(code)}&format=json`, { cache: 'no-store' });
    const data = await res.json();
    return data?.ok === true ? (data as VerifiedReceipt | VerifiedCredit) : { ok: false, message: String(data?.message || 'Not verified') };
  } catch {
    return { ok: false, message: 'Could not reach the verifier. Check your connection and try again.' };
  }
}
