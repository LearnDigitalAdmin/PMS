import React, { useState } from 'react';
import { CheckCircle2, Loader2, ShieldAlert } from 'lucide-react';
import { verifyReceiptCode, type VerifyResult } from '../../services/receipts/verifyReceipt';

const Row: React.FC<{ k: string; v: string }> = ({ k, v }) => (
  <div className="flex justify-between gap-3 border-b border-black/5 py-2 text-sm"><span className="text-ink-muted">{k}</span><b className="text-right">{v}</b></div>
);

/** Paste or type a receipt code (or the verify link) and check it against the issuer's signed registry. */
const VerifyReceiptPanel: React.FC = () => {
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<VerifyResult | null>(null);
  const run = async () => { setBusy(true); setRes(null); setRes(await verifyReceiptCode(input)); setBusy(false); };
  return (
    <div className="mx-auto max-w-md space-y-3 p-4">
      <h2 className="text-lg font-bold">Verify a receipt</h2>
      <p className="text-sm text-ink-muted">Enter the code printed on the receipt (PYR-XXXX-XXXX-XXXX). Compare every line with the document in front of you.</p>
      <input value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && input.trim() && !busy) void run(); }}
        placeholder="PYR-XXXX-XXXX-XXXX" autoComplete="off" autoCapitalize="characters" className="w-full rounded-lg border px-3 py-2 text-base" />
      <button onClick={() => void run()} disabled={busy || !input.trim()} className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#7A3E8E] px-4 py-2.5 font-semibold text-white disabled:opacity-50">
        {busy ? <><Loader2 className="h-4 w-4 animate-spin" /> Checking…</> : 'Verify'}
      </button>
      {res && !res.ok && <div role="alert" className="flex gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-700"><ShieldAlert className="h-5 w-5 shrink-0" />{res.message}</div>}
      {res?.ok && (
        <div className="rounded-lg bg-green-50 p-3">
          <div className="mb-1 flex items-center gap-2 font-bold text-green-700"><CheckCircle2 className="h-5 w-5" /> Genuine receipt</div>
          <Row k="Code" v={res.code} /><Row k="Amount" v={`${res.currency} ${res.amount.toLocaleString('en-KE', { minimumFractionDigits: 2 })}`} />
          <Row k="Paid on" v={new Date(res.paidAt).toLocaleDateString('en-KE')} /><Row k="Received from" v={res.payer} /><Row k="Property" v={res.property} />
          <Row k="Invoice" v={res.invoice} /><Row k="Method" v={res.method || '-'} /><Row k="Issued by" v={res.issuedBy} />
          {res.downloadUrl && <a className="mt-3 inline-block text-sm font-semibold text-[#7A3E8E] underline" href={res.downloadUrl} target="_blank" rel="noreferrer">Download PDF</a>}
        </div>
      )}
    </div>
  );
};
export default VerifyReceiptPanel;
