// Customize a landlord transcript. Rent, bills and commission are never typed in here: they come from the invoices and what was
// collected. What the agent controls is (1) whether bills are added to the landlord's payout, (2) the agreed costs deducted
// from the landlord, (3) any extra amount added to the payout, (4) the landlord's details and a note. The preview on top is the
// accounting engine's own result for exactly what is typed, before anything is saved.
import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, Plus, Trash2, X } from 'lucide-react';
import { database } from '../../services/database/Database';
import { accountingService, type PropertyMonthView } from '../../services/database/AccountingService';
import { reportsDatabase, type TranscriptWithDetails } from '../../services/database/ReportsDatabase';
import { formatKES } from '../../utils/FormatUtils';
import { BillsSwitch, MonthSwitcher, PayToLandlordCard } from './accountingWidgets';
import { monthLabel } from './monthUtils';

interface TranscriptEditorProps {
  propertyId: number;
  selectedMonth: string;
  userId: number;
  onClose: () => void;
  onSaved: () => void;
}

/** 'fee' = the agent's own fee (agent income); 'third' = paid to a third party for the landlord; 'credit' = added to the payout. */
type RowKind = 'fee' | 'third' | 'credit';
interface Row { key: string; description: string; amount: string; kind: RowKind }

let rowSeq = 0;
const newRow = (kind: RowKind, description = '', amount = ''): Row => ({ key: `r${++rowSeq}`, description, amount, kind });
const KIND_LABEL: Record<RowKind, string> = { fee: 'My fee', third: 'Paid to a third party', credit: 'Add to landlord' };

const TranscriptEditor: React.FC<TranscriptEditorProps> = ({ propertyId, selectedMonth, userId, onClose, onSaved }) => {
  const [month, setMonth] = useState(selectedMonth);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [propertyName, setPropertyName] = useState('');
  const [transcript, setTranscript] = useState<TranscriptWithDetails | null>(null);
  const [landlordName, setLandlordName] = useState('');
  const [landlordContact, setLandlordContact] = useState('');
  const [notes, setNotes] = useState('');
  const [includeBills, setIncludeBills] = useState(true);
  const [rows, setRows] = useState<Row[]>([]);
  const [makeDefault, setMakeDefault] = useState(false);
  const [preview, setPreview] = useState<PropertyMonthView | null>(null);

  const locked = transcript !== null && transcript.status !== 'draft';

  // ---- load the month ----
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true); setError(null);
      try {
        const [property, t, base] = await Promise.all([
          database.getPropertyById(propertyId),
          reportsDatabase.getTranscriptForMonth(propertyId, month),
          accountingService.getPropertyMonth(propertyId, month),
        ]);
        if (cancelled) return;
        setPropertyName(property?.name ?? '');
        setTranscript(t);
        setLandlordName(t?.landlordName ?? '');
        setLandlordContact(t?.landlordContact ?? '');
        setNotes(t?.notes ?? '');
        setIncludeBills(t ? Boolean(t.includeBills) : base?.includeBills ?? true);
        setRows(t
          ? t.items.filter((i) => i.source === 'manual').map((i) => newRow(i.isDeductible ? (i.retainedByAgent ? 'fee' : 'third') : 'credit', i.description, String(i.amount)))
          : []);
        setMakeDefault(false);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Could not load this month.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [propertyId, month]);

  // ---- parsed rows + live preview from the engine ----
  const parsed = useMemo(() => rows.map((r) => ({ ...r, value: Math.round((Number(r.amount) || 0) * 100) / 100 })), [rows]);
  const valid = useMemo(() => parsed.filter((r) => r.value > 0 && r.description.trim()), [parsed]);

  useEffect(() => {
    if (loading) return;
    const t = setTimeout(async () => {
      try {
        setPreview(await accountingService.getPropertyMonth(propertyId, month, {
          includeBills,
          agreedCosts: valid.filter((r) => r.kind !== 'credit').map((r) => ({ description: r.description.trim(), amount: r.value, retainedByAgent: r.kind === 'fee' })),
          extraCredits: valid.filter((r) => r.kind === 'credit').map((r) => ({ description: r.description.trim(), amount: r.value })),
        }));
      } catch (e) { console.error('Preview failed', e); }
    }, 150);
    return () => clearTimeout(t);
  }, [loading, propertyId, month, includeBills, valid]);

  const update = (key: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const incomplete = parsed.some((r) => (r.description.trim() && !(r.value > 0)) || (!r.description.trim() && r.value > 0));

  const save = async () => {
    setError(null);
    if (!landlordName.trim()) { setError("Please enter the landlord's name."); return; }
    if (incomplete) { setError('Each line needs a description and an amount above zero.'); return; }
    setSaving(true);
    try {
      await reportsDatabase.generateTranscript(propertyId, month, userId, {
        landlordName: landlordName.trim(), landlordContact: landlordContact.trim(), notes, includeBills,
        manualItems: valid.map((r) => ({ description: r.description.trim(), amount: r.value, isDeductible: r.kind !== 'credit', retainedByAgent: r.kind === 'fee' })),
      });
      if (makeDefault) await accountingService.setPropertyIncludeBillsDefault(propertyId, includeBills);
      onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the transcript.');
    } finally {
      setSaving(false);
    }
  };

  const input = 'w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-brand-500 disabled:opacity-60';

  return (
    <div className="ui-modal-backdrop" role="dialog" aria-modal="true" aria-label="Customize transcript">
      <div className="ui-modal ui-modal-2xl ui-modal-tall">
        <div className="bg-gradient-to-r from-brand-600 to-indigo-700 text-white px-4 py-4 sm:px-6 flex-shrink-0">
          <div className="ui-modal-header-row">
            <div className="min-w-0">
              <h2 className="text-lg sm:text-xl font-bold">Customize transcript</h2>
              <p className="text-sm text-indigo-100 truncate">{propertyName} · {monthLabel(month)}</p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <MonthSwitcher month={month} onChange={setMonth} className="!bg-white/10 !border-white/20 [&_*]:!text-white" />
              <button onClick={onClose} aria-label="Close" className="ui-modal-close !m-0 text-white hover:bg-white/20"><X className="w-5 h-5" /></button>
            </div>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6">
          {loading ? <p className="py-16 text-center text-sm text-ink-muted">Loading…</p> : (
            <div className="grid gap-5 lg:grid-cols-5">
              <div className="lg:col-span-3 space-y-5">
                {error && (
                  <div role="alert" className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 dark:bg-red-500/10 dark:border-red-500/25 p-3 text-sm text-red-700 dark:text-red-300">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /> {error}
                  </div>
                )}
                {locked && (
                  <div role="status" className="rounded-xl border border-blue-200 bg-blue-50 dark:bg-blue-500/10 dark:border-blue-500/25 p-3 text-sm text-blue-800 dark:text-blue-300">
                    This transcript is {transcript!.status}, so it is read-only. Close this and use "Re-open to edit" on the Transcript tab.
                  </div>
                )}

                <fieldset disabled={locked} className="space-y-5 min-w-0">
                  <section className="rounded-xl border border-line bg-surface p-4 space-y-3">
                    <h3 className="font-bold text-ink">Landlord</h3>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="block text-sm font-medium text-ink-soft">Name *
                        <input className={`${input} mt-1`} value={landlordName} onChange={(e) => setLandlordName(e.target.value)} placeholder="Landlord's full name" />
                      </label>
                      <label className="block text-sm font-medium text-ink-soft">Phone or email
                        <input className={`${input} mt-1`} value={landlordContact} onChange={(e) => setLandlordContact(e.target.value)} placeholder="Used to send the transcript" />
                      </label>
                    </div>
                  </section>

                  <BillsSwitch checked={includeBills} onChange={setIncludeBills} disabled={locked} billsCollected={preview?.totals.billsCollected ?? 0} />
                  <label className="flex items-center gap-2 text-xs text-ink-muted">
                    <input type="checkbox" checked={makeDefault} onChange={(e) => setMakeDefault(e.target.checked)} />
                    Use this bills choice for this property's new months too
                  </label>

                  <section className="rounded-xl border border-line bg-surface p-4 space-y-3">
                    <div>
                      <h3 className="font-bold text-ink">Agreed costs and extra lines</h3>
                      <p className="text-xs text-ink-muted mt-0.5">Optional. Leave empty for the standard transcript: rent collected, less commission.</p>
                    </div>
                    {rows.length === 0 && <p className="text-sm text-ink-subtle py-2">Nothing added. The landlord receives the rent less commission{includeBills ? ', plus the bills collected' : ''}.</p>}
                    {rows.map((r) => (
                      <div key={r.key} className="rounded-lg bg-surface-muted p-3 space-y-2">
                        <div className="grid gap-2 sm:grid-cols-12">
                          <input aria-label="Description" className={`${input} sm:col-span-6`} placeholder="e.g. Letting fee, Plumber repair" value={r.description} onChange={(e) => update(r.key, { description: e.target.value })} />
                          <input aria-label="Amount in KES" className={`${input} sm:col-span-3`} type="number" inputMode="decimal" min="0" step="0.01" placeholder="Amount" value={r.amount} onChange={(e) => update(r.key, { amount: e.target.value })} />
                          <select aria-label="Type" className={`${input} sm:col-span-3`} value={r.kind} onChange={(e) => update(r.key, { kind: e.target.value as RowKind })}>
                            {(Object.keys(KIND_LABEL) as RowKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
                          </select>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[11px] text-ink-subtle">
                            {r.kind === 'fee' ? 'Deducted from the landlord and counted as your income.' : r.kind === 'third' ? 'Deducted from the landlord; you pass it on to someone else.' : 'Added to what the landlord receives.'}
                          </p>
                          <button type="button" aria-label="Remove line" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-500/10"><Trash2 className="w-4 h-4" /></button>
                        </div>
                      </div>
                    ))}
                    <button type="button" onClick={() => setRows((rs) => [...rs, newRow('third')])} className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-line px-3 py-2 text-sm font-medium text-ink hover:bg-surface-muted">
                      <Plus className="w-4 h-4" /> Add a line
                    </button>
                  </section>

                  <section className="rounded-xl border border-line bg-surface p-4">
                    <label className="block text-sm font-bold text-ink">Note on the transcript
                      <textarea className={`${input} mt-2 font-normal`} rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional message to the landlord" />
                    </label>
                  </section>
                </fieldset>
              </div>

              <div className="lg:col-span-2">
                <div className="lg:sticky lg:top-0 space-y-3">
                  {preview ? <PayToLandlordCard view={preview} /> : <div className="rounded-2xl border border-line p-8 text-center text-sm text-ink-muted">Calculating…</div>}
                  {preview && preview.totals.outstandingRent > 0 && (
                    <p className="text-xs text-ink-muted">{formatKES(preview.totals.outstandingRent)} of rent is not collected yet. It is not deducted and not paid out; it joins the payout when it is collected.</p>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="flex-shrink-0 flex flex-wrap items-center justify-end gap-3 border-t border-line-soft bg-surface px-4 py-3 sm:px-6">
          <button type="button" onClick={onClose} className="rounded-xl border border-line px-4 py-2.5 text-sm font-medium text-ink hover:bg-surface-muted">Cancel</button>
          <button type="button" onClick={save} disabled={saving || loading || locked}
            className="rounded-xl bg-brand-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-brand-700 disabled:opacity-50">
            {saving ? 'Saving…' : transcript ? 'Save changes' : 'Create transcript'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default TranscriptEditor;
