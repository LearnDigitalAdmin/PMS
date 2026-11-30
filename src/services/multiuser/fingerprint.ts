// Contract 8.1 — payment fingerprints. MUST stay byte-identical with PAY functions/src/pmsMultiUser/fingerprint.ts.
import { sha256Hex } from './sha256.ts';
import { toMinor } from '../../types/multiuser.ts';

export interface FingerprintInput {
  rootId: string;
  invoiceKey: string;
  amount: number; // KES, 2dp
  paymentDate: string; // YYYY-MM-DD
  method: string;
  reference?: string | null;
}

/** Exact fingerprint: same invoice, amount, date, method and reference. */
export function payFingerprint(i: FingerprintInput): string {
  return sha256Hex(`${i.rootId}|${i.invoiceKey}|${toMinor(i.amount)}|${i.paymentDate}|${i.method}|${i.reference ?? ''}`);
}

/** Near fingerprint: same invoice, same day. Two different `fp` under one `nfp` is a suspected mismatch. */
export function nearFingerprint(i: Pick<FingerprintInput, 'rootId' | 'invoiceKey' | 'paymentDate'>): string {
  return sha256Hex(`${i.rootId}|${i.invoiceKey}|${i.paymentDate}`);
}

export function invoiceKeyHash(invoiceKey: string): string {
  return sha256Hex(invoiceKey);
}
