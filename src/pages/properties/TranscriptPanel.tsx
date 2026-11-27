// The landlord transcript of one property-month, as a workflow instead of a form:
//   no transcript yet  ->  one click builds it from what was collected (nothing to add or remove)
//   draft              ->  refresh, customize (bills switch, agreed costs), preview/PDF, finalize
//   finalized / sent   ->  a frozen record; new payments are flagged, and "Re-open" brings them in
import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Eye, FileText, Lock, Pencil, RefreshCw, Send, Sparkles, Unlock } from 'lucide-react';
import { accountingService, type PropertyMonthView } from '../../services/database/AccountingService';
import { reportsDatabase, type BulkTranscriptResult, type TranscriptWithDetails } from '../../services/database/ReportsDatabase';
import { SYNCED_EVENT } from '../../services/sync/SyncCoordinator';
import { formatKES } from '../../utils/FormatUtils';
import { BillsSwitch, MonthSwitcher, PayToLandlordCard } from './accountingWidgets';
import { monthLabel } from './monthUtils';

interface Props {
  propertyId: number;
  userId: number;
  month: string;
  onMonthChange: (month: string) => void;
  refreshKey?: unknown;
  /** Open the full transcript (preview, PDF, share). */
  onOpenViewer: () => void;
  /** Open the customize dialog (landlord details, agreed costs, extra lines). */
  onCustomize: () => void;
}

const STATUS_STYLE: Record<string, string> = {
  draft: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-500/15 dark:text-yellow-300',
  finalized: 'bg-blue-100 text-blue-800 dark:bg-blue-500/15 dark:text-blue-300',
  sent: 'bg-green-100 text-green-800 dark:bg-green-500/15 dark:text-green-300',
  acknowledged: 'bg-purple-100 text-purple-800 dark:bg-purple-500/15 dark:text-purple-300',
};

const TranscriptPanel: React.FC<Props> = ({ propertyId, userId, month, onMonthChange, refreshKey, onOpenViewer, onCustomize }) => {
  const [transcript, setTranscript] = useState<TranscriptWithDetails | null>(null);
  const [preview, setPreview] = useState<PropertyMonthView | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [bulk, setBulk] = useState<BulkTranscriptResult | null>(null);

  const load = useCallback(async () => {
    try {
      const t = await reportsDatabase.getTranscriptForMonth(propertyId, month);
      setTranscript(t);
      setPreview(t ? null : await accountingService.getPropertyMonth(propertyId, month));
    } catch (e) {
      console.error('Transcript panel load failed', e);
      setMessage({ kind: 'error', text: 'Could not load this transcript.' });
    } finally {
      setLoading(false);
    }
  }, [propertyId, month]);

  useEffect(() => { setLoading(true); setMessage(null); setBulk(null); void load(); }, [load, refreshKey]);
  useEffect(() => {
    const on = () => { void load(); };
    window.addEventListener(SYNCED_EVENT, on);
    return () => window.removeEventListener(SYNCED_EVENT, on);
  }, [load]);

  const run = async (label: string, work: () => Promise<unknown>, okText?: string) => {
    setBusy(label); setMessage(null);
    try { await work(); await load(); if (okText) setMessage({ kind: 'ok', text: okText }); }
    catch (e) { setMessage({ kind: 'error', text: e instanceof Error ? e.message : 'Something went wrong.' }); }
    finally { setBusy(null); }
  };

  const generate = () => run('generate', () => reportsDatabase.generateTranscript(propertyId, month, userId), 'Transcript generated from what was collected.');
  const refresh = () => run('refresh', () => reportsDatabase.generateTranscript(propertyId, month, userId), 'Numbers refreshed.');
  const finalize = () => run('finalize', () => reportsDatabase.finalizeTranscriptForMonth(propertyId, month, userId), 'Finalized. This is now a frozen record.');
  const reopen = () => run('reopen', () => reportsDatabase.reopenTranscript(propertyId, month, userId), 'Re-opened as a draft with the latest numbers.');
  const markSent = () => transcript && run('sent', () => reportsDatabase.markTranscriptSent(transcript.id), 'Marked as sent.');
  const setBills = (v: boolean) => run('bills', () => reportsDatabase.generateTranscript(propertyId, month, userId, { includeBills: v }));
  const generateAll = async () => {
    setBusy('all'); setMessage(null);
    try { setBulk(await reportsDatabase.generateAllForMonth(userId, month)); await load(); }
    catch (e) { setMessage({ kind: 'error', text: e instanceof Error ? e.message : 'Could not generate.' }); }
    finally { setBusy(null); }
  };

  if (loading && !transcript && !preview) return <div className="py-16 text-center text-ink-muted text-sm">Loading transcript…</div>;

  const locked = transcript !== null && transcript.status !== 'draft';
  const hasInvoices = (preview?.invoices.length ?? transcript?.accounting?.invoices.length ?? 0) > 0;

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <MonthSwitcher month={month} onChange={onMonthChange} />
        <button type="button" onClick={generateAll} disabled={busy !== null}
          className="inline-flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-sm font-medium text-ink hover:bg-surface-muted disabled:opacity-50">
          <Sparkles className="w-4 h-4" /> {busy === 'all' ? 'Generating…' : `Generate for all properties`}
        </button>
      </div>

      {message && (
        <div role={message.kind === 'error' ? 'alert' : 'status'}
          className={`rounded-xl border p-3 text-sm ${message.kind === 'ok' ? 'border-green-200 bg-green-50 text-green-800 dark:bg-green-500/10 dark:border-green-500/25 dark:text-green-300' : 'border-red-200 bg-red-50 text-red-700 dark:bg-red-500/10 dark:border-red-500/25 dark:text-red-300'}`}>
          {message.text}
        </div>
      )}

      {bulk && (
        <div className="rounded-xl border border-line-soft bg-surface p-3 text-sm text-ink">
          <p className="font-semibold">{bulk.generated} transcript{bulk.generated === 1 ? '' : 's'} generated for {monthLabel(month)} · {formatKES(bulk.totalPayable)} to pay landlords</p>
          <p className="text-xs text-ink-muted mt-0.5">
            {bulk.skippedLocked > 0 && `${bulk.skippedLocked} already finalized (left as they are). `}
            {bulk.noInvoices > 0 && `${bulk.noInvoices} had no invoices. `}
            {bulk.failed > 0 && `${bulk.failed} failed: ${bulk.results.filter((r) => r.outcome === 'failed').map((r) => `${r.name} (${r.error})`).join('; ')}`}
          </p>
        </div>
      )}

      {/* ---------- no transcript yet: ONE CLICK ---------- */}
      {!transcript && (
        !hasInvoices ? (
          <div className="rounded-2xl border border-dashed border-line p-10 text-center">
            <p className="font-semibold text-ink">No invoices for {monthLabel(month)}</p>
            <p className="text-sm text-ink-muted mt-1">A transcript is built from the month's invoices and payments.</p>
          </div>
        ) : preview && (
          <div className="grid gap-4 lg:grid-cols-5">
            <div className="lg:col-span-3 space-y-4">
              <PayToLandlordCard view={preview} compact />
            </div>
            <div className="lg:col-span-2 rounded-2xl border border-line-soft bg-surface p-4 sm:p-5 space-y-3">
              <h3 className="text-base font-bold text-ink">No transcript for {monthLabel(month)} yet</h3>
              <p className="text-sm text-ink-muted">One click builds it from what was actually collected. Nothing to add or remove unless you want to.</p>
              <button type="button" onClick={generate} disabled={busy !== null}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-3 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50">
                <Sparkles className="w-4 h-4" /> {busy === 'generate' ? 'Generating…' : 'Generate transcript'}
              </button>
              <button type="button" onClick={onCustomize} disabled={busy !== null}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-line px-4 py-2.5 text-sm font-medium text-ink hover:bg-surface-muted disabled:opacity-50">
                <Pencil className="w-4 h-4" /> Customize first
              </button>
              <p className="text-xs font-semibold text-brand-600 dark:text-brand-400">Commission is never charged on bills.</p>
            </div>
          </div>
        )
      )}

      {/* ---------- existing transcript ---------- */}
      {transcript && transcript.accounting && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <span className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-bold ${STATUS_STYLE[transcript.status] ?? ''}`}>
              {locked ? <Lock className="w-3 h-3" /> : <FileText className="w-3 h-3" />}
              {transcript.status.charAt(0).toUpperCase() + transcript.status.slice(1)}
            </span>
            <span className="text-xs text-ink-muted">
              {transcript.landlordName}{transcript.landlordContact ? ` · ${transcript.landlordContact}` : ' · no contact saved'}
            </span>
          </div>

          {transcript.isStale && (
            <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 dark:bg-amber-500/10 dark:border-amber-500/25 p-3 text-sm text-amber-900 dark:text-amber-300">
              <span className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                {locked
                  ? `Payments changed since this was ${transcript.status}: it now should say ${formatKES(transcript.accounting.statement.netPayable)} instead of ${formatKES(transcript.netAmountToLandlord)}. Re-open it to include them.`
                  : `New payments since this was generated: it now should say ${formatKES(transcript.accounting.statement.netPayable)} instead of ${formatKES(transcript.netAmountToLandlord)}.`}
              </span>
              <button type="button" onClick={locked ? reopen : refresh} disabled={busy !== null}
                className="shrink-0 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-50">
                {locked ? 'Re-open and update' : 'Refresh numbers'}
              </button>
            </div>
          )}

          <div className="grid gap-4 lg:grid-cols-5">
            <div className="lg:col-span-3 space-y-4">
              {/* The statement exactly as stored (what the landlord sees) */}
              <section className="rounded-2xl border border-line-soft bg-surface overflow-hidden" aria-label="Landlord statement">
                <div className="px-4 py-3 border-b border-line-soft flex items-center justify-between">
                  <h3 className="text-base font-bold text-ink">Statement for {transcript.landlordName}</h3>
                  <span className="text-xs text-ink-muted">{monthLabel(month)}</span>
                </div>
                <ul className="divide-y divide-line-soft text-sm">
                  {transcript.items.map((i) => (
                    <li key={i.id} className="flex items-start justify-between gap-3 px-4 py-2.5">
                      <span className="min-w-0 text-ink">
                        {i.description}
                        <span className={`ml-2 text-[10px] font-bold uppercase ${i.source === 'manual' ? 'text-brand-600 dark:text-brand-400' : 'text-ink-subtle'}`}>{i.source === 'manual' ? 'added by you' : 'from invoices'}</span>
                      </span>
                      <span className={`shrink-0 tabular-nums font-medium ${i.isDeductible ? 'text-red-600 dark:text-red-400' : 'text-ink'}`}>{i.isDeductible ? '− ' : ''}{formatKES(i.amount)}</span>
                    </li>
                  ))}
                </ul>
                <div className="flex items-center justify-between gap-3 px-4 py-3 bg-emerald-50 dark:bg-emerald-500/10 border-t border-line-soft">
                  <span className="font-bold text-ink">Net amount to landlord</span>
                  <span className="text-lg font-bold tabular-nums text-emerald-700 dark:text-emerald-300">{formatKES(transcript.netAmountToLandlord)}</span>
                </div>
                {(transcript.outstandingRent ?? 0) > 0 && (
                  <p className="px-4 py-2 text-xs text-ink-muted border-t border-line-soft">
                    Rent not yet collected: {formatKES(transcript.outstandingRent)} (not deducted, not paid out).
                  </p>
                )}
              </section>
            </div>

            <div className="lg:col-span-2 space-y-4">
              {!locked && (
                <BillsSwitch checked={Boolean(transcript.includeBills)} onChange={setBills} disabled={busy !== null} billsCollected={transcript.billsCollected ?? 0} />
              )}
              {locked && (
                <p className="flex items-start gap-1.5 rounded-xl border border-line-soft bg-surface p-3 text-xs text-ink-muted">
                  <Lock className="w-3.5 h-3.5 shrink-0 mt-px" />
                  Bills are {transcript.includeBills ? 'included in' : 'left out of'} this statement. Commission is never charged on bills.
                </p>
              )}

              {/* Actions follow the workflow */}
              <div className="rounded-2xl border border-line-soft bg-surface p-3 sm:p-4 space-y-2">
                <ActionButton icon={<Eye className="w-4 h-4" />} label="Preview, download or share" onClick={onOpenViewer} primary={locked} />
                {!locked && <>
                  <ActionButton icon={<RefreshCw className="w-4 h-4" />} label={busy === 'refresh' ? 'Refreshing…' : 'Refresh numbers'} onClick={refresh} disabled={busy !== null} />
                  <ActionButton icon={<Pencil className="w-4 h-4" />} label="Customize (landlord, agreed costs, notes)" onClick={onCustomize} disabled={busy !== null} />
                  <ActionButton icon={<CheckCircle2 className="w-4 h-4" />} label={busy === 'finalize' ? 'Finalizing…' : 'Finalize'} onClick={finalize} disabled={busy !== null} primary />
                </>}
                {transcript.status === 'finalized' && <ActionButton icon={<Send className="w-4 h-4" />} label="Mark as sent" onClick={markSent} disabled={busy !== null} primary />}
                {locked && <ActionButton icon={<Unlock className="w-4 h-4" />} label={busy === 'reopen' ? 'Re-opening…' : 'Re-open to edit'} onClick={reopen} disabled={busy !== null} />}
              </div>
              <p className="text-[11px] text-ink-subtle">
                Transaction and platform fees are not on this statement. They come out of your commission ({formatKES(transcript.collectionCost ?? 0)} this month).
              </p>
            </div>
          </div>
        </>
      )}
    </div>
  );
};

const ActionButton: React.FC<{ icon: React.ReactNode; label: string; onClick: () => void; disabled?: boolean; primary?: boolean }> = ({ icon, label, onClick, disabled, primary }) => (
  <button type="button" onClick={onClick} disabled={disabled}
    className={`w-full inline-flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-medium disabled:opacity-50 ${primary ? 'bg-brand-600 text-white hover:bg-brand-700' : 'border border-line text-ink hover:bg-surface-muted'}`}>
    {icon}<span className="text-left">{label}</span>
  </button>
);

export default TranscriptPanel;
