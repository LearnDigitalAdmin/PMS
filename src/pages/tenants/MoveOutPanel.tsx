// Move-out flow (contract section 11): agents/caretakers REQUEST, office admin / owner / manager CONFIRM or reject.
import React, { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { moveOutPort, usePermissions } from '../shared/ports';
import { api, useAsync } from '../shared/data';
import { btnGhost, btnPrimary, Chip, ConfirmDialog, EmptyState, ErrorState, Field, Inline, inputCls, SkeletonList } from '../../components/ui/states';
import type { MoveOutRow } from '../../services/analytics/rows.ts';

const TONE = { pending: 'warn', confirmed: 'good', rejected: 'muted' } as const;
const when = (iso: string) => new Date(iso).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' });

export const MoveOutCard: React.FC<{ r: MoveOutRow; showTenant?: boolean; onChanged: () => void }> = ({ r, showTenant, onChanged }) => {
  const { can } = usePermissions(); const decide = can('tenant.confirmMoveOut', { officeId: r.officeId, propertyId: r.propertyId }) && r.status === 'pending';
  const [dlg, setDlg] = useState<null | 'confirmed' | 'rejected'>(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const go = async () => { if (!dlg) return; setBusy(true); setErr(null); try { await moveOutPort.decide(r.id, dlg); setDlg(null); onChanged(); } catch { setErr('Could not save the decision. Please try again.'); } finally { setBusy(false); } };
  return (
    <li className="rounded-xl border border-line-soft p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold text-ink">{showTenant ? `${r.tenantName} · ${r.propertyName} ${r.unit}` : `Moving out ${when(r.moveOutDate)}`}</p>
        <Chip tone={TONE[r.status]}>{r.status}</Chip>
      </div>
      {showTenant && <p className="text-ink-muted">Moving out {when(r.moveOutDate)}</p>}
      {r.reason && <p className="mt-1 text-ink-muted">Reason: {r.reason}</p>}
      <p className="mt-1 text-xs text-ink-subtle">Requested {when(r.requestedAt)}</p>
      {decide && (<div className="mt-2 flex gap-2"><button type="button" className={btnPrimary} onClick={() => setDlg('confirmed')}>Confirm move-out</button><button type="button" className={btnGhost} onClick={() => setDlg('rejected')}>Reject</button></div>)}
      <ConfirmDialog open={dlg !== null} busy={busy} error={err} title={dlg === 'confirmed' ? 'Confirm this move-out?' : 'Reject this request?'} danger={dlg === 'confirmed'} confirmLabel={dlg === 'confirmed' ? 'Confirm and remove tenant' : 'Reject'}
        body={dlg === 'confirmed' ? `${r.tenantName} will be marked as moved out of ${r.propertyName} ${r.unit}.` : 'The tenant stays as they are.'} onConfirm={go} onCancel={() => setDlg(null)} />
    </li>
  );
};

/** Requests list for one tenant plus the request form. */
const MoveOutPanel: React.FC<{ tenantId: number; officeId: string; propertyId: number; status: string }> = ({ tenantId, officeId, propertyId, status }) => {
  const { can } = usePermissions(); const ctx = { officeId, propertyId };
  const { data, loading, error, reload } = useAsync(async () => (await api.moveOuts()).filter((m) => m.tenantId === tenantId), [tenantId]);
  const [date, setDate] = useState(''); const [reason, setReason] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const pending = (data ?? []).some((m) => m.status === 'pending');
  const canRequest = can('tenant.requestMoveOut', ctx) && status !== 'moved_out' && !pending;
  const submit = async () => { setBusy(true); setErr(null); try { await moveOutPort.request({ tenantId, moveOutDate: date, reason: reason.trim() || undefined }); setDate(''); setReason(''); reload(); } catch { setErr('Could not send the request. Please try again.'); } finally { setBusy(false); } };
  if (loading && !data) return <SkeletonList rows={2} />;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  return (
    <div className="space-y-3">
      {(data ?? []).length === 0 ? <p className="text-sm text-ink-muted">No move-out requests.</p> : <ul className="space-y-2">{(data ?? []).map((m) => <MoveOutCard key={m.id} r={m} onChanged={reload} />)}</ul>}
      {canRequest && (
        <div className="space-y-2 rounded-xl border border-line-soft p-3">
          <p className="text-sm font-semibold text-ink">Request a move-out</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <Field id="mo-date" label="Move-out date"><input id="mo-date" type="date" className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
            <Field id="mo-reason" label="Reason (optional)"><input id="mo-reason" className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          </div>
          {err && <Inline tone="error">{err}</Inline>}
          <button type="button" className={btnPrimary} disabled={!date || busy} onClick={submit}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}Send request</button>
        </div>
      )}
    </div>
  );
};
export default MoveOutPanel;

export const EmptyMoveOuts = () => <EmptyState title="No move-out requests" hint="Requests raised by agents and caretakers appear here for confirmation." />;
