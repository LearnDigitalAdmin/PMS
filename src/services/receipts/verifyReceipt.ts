// Client for the public receipt verifier (receipts.ts verifyReceipt, ?format=json). Same HMAC check as the QR page.
export const VERIFY_BASE = 'https://plot-check.samuhia.co.ke';
export interface VerifiedReceipt {
  ok: true; code: string; amount: number; currency: string; paidAt: string; payer: string; property: string; invoice: string;
  method: string; issuedBy: string; issuedAt: string; downloadUrl: string | null;
}
export type VerifyResult = VerifiedReceipt | { ok: false; message: string };

/** Accepts PYR-XXXX-XXXX-XXXX in any case/spacing, or a pasted verify link. */
export function extractCode(raw: string): string {
  const m = String(raw).toUpperCase().match(/PYR[-\s]?([A-Z0-9]{4})[-\s]?([A-Z0-9]{4})[-\s]?([A-Z0-9]{4})/);
  return m ? `PYR-${m[1]}-${m[2]}-${m[3]}` : '';
}

export async function verifyReceiptCode(raw: string, fetchImpl: typeof fetch = fetch): Promise<VerifyResult> {
  const code = extractCode(raw);
  if (!code) return { ok: false, message: 'That does not look like a receipt code. It starts with PYR- and has 12 letters and numbers.' };
  try {
    const res = await fetchImpl(`${VERIFY_BASE}?c=${encodeURIComponent(code)}&format=json`, { cache: 'no-store' });
    const data = await res.json();
    return data?.ok === true ? (data as VerifiedReceipt) : { ok: false, message: String(data?.message || 'Not verified') };
  } catch {
    return { ok: false, message: 'Could not reach the verifier. Check your connection and try again.' };
  }
}
