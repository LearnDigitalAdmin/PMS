// One open payment conflict: side-by-side contenders and the four resolutions. It cannot be dismissed, only resolved (contract section 8.4).
import React, { useState } from 'react';
import { AlertOctagon, Loader2 } from 'lucide-react';
import { conflictService, usePermissions } from '../shared/ports';
import { KES } from '../shared/data';
import { btnPrimary, Chip, Field, Inline, inputCls } from '../../components/ui/states';
import type { Contender, SyncConflict } from '../../types/multiuser.ts';

type Kind = 'keep_first' | 'accept_second' | 'modify' | 'keep_both';
const KIND_LABEL: Record<SyncConflict['kind'], string> = { payment_amount: 'Different payment amounts', invoice_amount: 'Different invoice amounts', overpay: 'Overpayment', paystack_vs_manual: 'Paystack vs manual entry' };
const ACTIONS: Array<[Kind, string, string]> = [
  ['keep_first', 'Keep first', 'The payment already applied stands. The second is dropped.'],
  ['accept_second', 'Accept second', 'The first is reversed and the second is applied instead.'],
  ['modify', 'Modify amount', 'The first is reversed and one corrected payment is recorded.'],
  ['keep_both', 'Keep both', 'Both count, as two part payments.'],
];
const ago = (iso: string) => { const h = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 3_600_000)); return h < 48 ? `${h}h open` : `${Math.floor(h / 24)} days open`; };
const when = (iso: string) => { const d = new Date(iso); return Number.isNaN(+d) ? iso : d.toLocaleString('en-KE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };

const Side: React.FC<{ title: string; note: string; c: Contender; amountTone?: boolean }> = ({ title, note, c }) => (
  <div className="min-w-0 rounded-xl border border-line bg-surface p-3">
    <div className="flex items-center justify-between gap-2"><p className="text-xs font-bold uppercase tracking-wide text-ink-subtle">{title}</p><span className="text-[11px] text-ink-subtle">{note}</span></div>
    <p className="mt-1 text-xl font-bold tabular-nums text-ink">{KES(c.amount)}</p>
    <dl className="mt-2 grid grid-cols-[auto,1fr] gap-x-3 gap-y-0.5 text-xs">
      <dt className="text-ink-subtle">Who</dt><dd className="truncate text-ink">{c.actor.uid} ({c.actor.role}{c.actor.officeId !== 'HO' ? `, ${c.actor.officeId}` : ''})</dd>
      <dt className="text-ink-subtle">When</dt><dd className="text-ink">{when(c.at)}</dd>
      <dt className="text-ink-subtle">Paid on</dt><dd className="text-ink">{c.paymentDate ?? 'n/a'}</dd>
      <dt className="text-ink-subtle">Method</dt><dd className="text-ink">{c.method ?? 'n/a'}</dd>
      <dt className="text-ink-subtle">Reference</dt><dd className="truncate text-ink">{c.reference ?? 'none'}</dd>
      <dt className="text-ink-subtle">Source</dt><dd className="text-ink">{c.source}</dd>
    </dl>
  </div>
);

const ConflictCard: React.FC<{ c: SyncConflict; highlight?: boolean; onResolved: () => void }> = ({ c, highlight, onResolved }) => {
  const { can } = usePermissions(); const allowed = can('conflict.resolve', { officeId: c.officeId });
  const [kind, setKind] = useState<Kind | null>(c.kind === 'paystack_vs_manual' ? 'keep_first' : null); const [amount, setAmount] = useState(''); const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const amt = Number(amount); const ready = allowed && !!kind && note.trim().length >= 5 && (kind !== 'modify' || amt > 0);
  const submit = async () => { if (!kind) return; setBusy(true); setErr(null); try { await conflictService.resolve(c.id, kind, note.trim(), kind === 'modify' ? amt : undefined); onResolved(); } catch { setErr('Could not save the decision. Check your connection and try again.'); } finally { setBusy(false); } };

  return (
    <article id={`conflict-${c.id}`} aria-label={`Open conflict: ${KIND_LABEL[c.kind]}`} className={`rounded-2xl border-2 border-red-500 bg-red-50 p-4 dark:bg-red-500/10 ${highlight ? 'ring-4 ring-red-300' : ''}`}>
      <header className="flex flex-wrap items-center gap-2">
        <AlertOctagon className="h-5 w-5 text-red-600" aria-hidden="true" />
        <h3 className="min-w-0 flex-1 text-base font-bold text-red-700 dark:text-red-300">{KIND_LABEL[c.kind]}</h3>
        {c.nag.level === 1 && <Chip tone="warn">Escalated to owner</Chip>}{c.nag.level === 2 && <Chip tone="bad">Level 2: daily reminders</Chip>}
        <Chip tone="bad">{ago(c.createdAt)}</Chip>
      </header>
      <p className="mt-1 text-xs text-ink-muted">Invoice {c.invoiceKey}. The second payment is held and is not in the totals until you decide.</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2"><Side title="First" note="applied" c={c.first} /><Side title="Second" note="held" c={c.second} /></div>

      <fieldset className="mt-4" disabled={!allowed || busy}>
        <legend className="text-sm font-semibold text-ink">Your decision</legend>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {ACTIONS.map(([k, label, hint]) => (
            <label key={k} className={`flex cursor-pointer gap-2 rounded-xl border p-3 text-sm ${kind === k ? 'border-brand-500 bg-surface ring-2 ring-brand-500' : 'border-line bg-surface'} ${!allowed ? 'cursor-not-allowed opacity-60' : ''}`}>
              <input type="radio" name={`res-${c.id}`} className="mt-1" checked={kind === k} onChange={() => setKind(k)} />
              <span><span className="block font-semibold text-ink">{label}{c.kind === 'paystack_vs_manual' && k === 'keep_first' ? ' (suggested)' : ''}</span><span className="text-xs text-ink-muted">{hint}</span></span>
            </label>
          ))}
        </div>
        {kind === 'modify' && <div className="mt-3"><Field id={`amt-${c.id}`} label="Correct amount (KES)"><input id={`amt-${c.id}`} className={inputCls} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} /></Field></div>}
        <div className="mt-3"><Field id={`note-${c.id}`} label="Note (required)" hint="At least 5 characters. Saved in the audit log."><textarea id={`note-${c.id}`} rows={2} className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} /></Field></div>
      </fieldset>
      {!allowed && <div className="mt-3"><Inline tone="info">Only the owner or this office&apos;s admin can decide. You will see it clear once they do.</Inline></div>}
      {err && <div className="mt-3"><Inline tone="error">{err}</Inline></div>}
      <div className="mt-3 flex justify-end"><button type="button" className={btnPrimary} disabled={!ready || busy} onClick={submit}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}Resolve conflict</button></div>
    </article>
  );
};
export default ConflictCard;
