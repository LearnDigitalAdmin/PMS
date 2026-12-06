// Hand a tenant to another organisation (code handshake) and accept one. The backend (pmsTenantTransfer) enforces who may do what:
// nothing is deleted, unpaid invoices stay with the old landlord, and the old landlord ends the lease with the normal move-out flow.
import React, { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { fn } from '../../services/multiuser/cloud';
import { btnGhost, btnPrimary, inputCls } from '../../components/ui/states';

const REASONS: Record<string, string> = {
  'code-not-found': 'That code was not found.',
  'code-expired': 'That code has expired. Ask for a new one.',
  'code-cancelled': 'That code was cancelled.',
  'code-accepted': 'That code was already used.',
  'same-organisation': 'This tenant is in your own organisation. Move the property, or add the unit to the tenant, instead.',
  'forbidden-role': 'Only an owner or office admin can do this.',
};
const msg = (e: unknown): string => { const m = String((e as { message?: string })?.message ?? ''); const k = Object.keys(REASONS).find((x) => m.includes(x)); return k ? REASONS[k] : 'Could not complete this. Try again.'; };

/** On a tenant: create a one-time code to give to the receiving organisation. */
export const TransferOut: React.FC<{ tenantId: number }> = ({ tenantId }) => {
  const [busy, setBusy] = useState(false); const [code, setCode] = useState<string | null>(null); const [err, setErr] = useState<string | null>(null);
  const go = async () => { setBusy(true); setErr(null); try { const r = await fn.tenantTransfer({ op: 'create', tenantLocalId: tenantId }); setCode(String(r.code)); } catch (e) { setErr(msg(e)); } finally { setBusy(false); } };
  return (
    <div className="space-y-2 text-sm">
      <p className="text-ink-muted">Moving to another organisation? Create a code and give it to them. Nothing changes here until you end the lease with Move-out; unpaid invoices stay owed to you.</p>
      {code ? <p className="rounded-xl border border-line p-3 font-mono text-lg tracking-widest text-ink" aria-live="polite">{code}<span className="ml-3 text-xs font-sans text-ink-subtle">valid 14 days</span></p>
        : <button type="button" className={btnGhost} disabled={busy} onClick={go}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}Create transfer code</button>}
      {err && <p role="alert" className="text-red-600">{err}</p>}
    </div>
  );
};

/** On the tenants page: accept a code from another organisation; shows the details to use in Add tenant. */
export const AcceptTransfer: React.FC = () => {
  const [open, setOpen] = useState(false); const [code, setCode] = useState(''); const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null); const [t, setT] = useState<Record<string, string> | null>(null);
  const go = async () => { setBusy(true); setErr(null); try { const r = await fn.tenantTransfer({ op: 'accept', code: code.trim() }); setT(r.tenant as Record<string, string>); } catch (e) { setErr(msg(e)); } finally { setBusy(false); } };
  if (!open) return <button type="button" className={btnGhost} onClick={() => setOpen(true)}>Accept a transferred tenant</button>;
  return (
    <div className="space-y-2 rounded-2xl border border-line p-3 text-sm">
      {t ? (
        <div aria-live="polite"><p className="font-semibold text-ink">Accepted. Add this tenant with Add tenant:</p>
          <p>{t.name} · ID {t.localId}</p><p>{t.phone}{t.email ? ` · ${t.email}` : ''}</p></div>
      ) : (<>
        <input className={inputCls} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="Transfer code" aria-label="Transfer code" maxLength={20} />
        <div className="flex gap-2"><button type="button" className={btnPrimary} disabled={busy || code.trim().length < 6} onClick={go}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}Accept</button>
          <button type="button" className={btnGhost} onClick={() => setOpen(false)}>Cancel</button></div>
        {err && <p role="alert" className="text-red-600">{err}</p>}
      </>)}
    </div>
  );
};
