// The parts of the agent business dashboard that make it a complete business report:
//   PropertiesTab — per property: what was collected, the commission, what collecting it cost, and what is owed to each landlord
//   IncomeTab     — income that is not managed rent (consulting, own rentals, sales commissions...), added and edited here
//   CostsTab      — the cost of collecting rent through the platform, and the app's own cost (plan + SMS)
// Every figure comes from summariesService / the accounting engine; nothing is recalculated here.
import React, { useEffect, useState } from 'react';
import { AlertTriangle, Edit3, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { accountingService } from '../../services/database/AccountingService';
import { EXTERNAL_INCOME_SOURCES, type AgentBusinessSummary, type ExternalIncome, type ExternalIncomeInput } from '../../services/database/SummariesService';
import type { PlatformCharge } from '../../services/accounting/platformCosts';
import { formatKES } from '../../utils/FormatUtils';

const card = 'bg-surface rounded-xl border border-line shadow-sm';
const th = 'px-3 py-2 text-xs uppercase tracking-wide text-ink-muted font-semibold';
const num = (n: number) => n.toLocaleString('en-KE', { maximumFractionDigits: 2 });

// ==================== PROPERTIES & SETTLEMENT ====================

export const PropertiesTab: React.FC<{ summary: AgentBusinessSummary }> = ({ summary }) => {
  const rows = summary.commissionBreakdown;
  const sum = (pick: (r: (typeof rows)[number]) => number) => rows.reduce((a, r) => a + pick(r), 0);
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Tile label="Owed to landlords" value={formatKES(summary.owedToLandlords)} tone="text-emerald-700 dark:text-emerald-300" sub="Rent less commission and agreed costs, plus bills where included" />
        <Tile label="Net commission" value={formatKES(summary.totalNetCommission)} tone={summary.totalNetCommission < 0 ? 'text-red-600' : 'text-ink'} sub="After the cost of collecting rent" />
        <Tile label="Rent collected" value={formatKES(summary.rentCollected)} sub={`${formatKES(summary.billsCollected)} bills collected`} />
        <Tile label="Rent still unpaid" value={formatKES(summary.outstandingRent)} tone={summary.outstandingRent > 0 ? 'text-red-600 dark:text-red-400' : 'text-ink'} sub={`${formatKES(summary.pendingCommission)} commission waiting`} />
      </div>

      {summary.estimatedCostProperties > 0 && (
        <p className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 dark:bg-amber-500/10 dark:border-amber-500/25 p-3 text-sm text-amber-800 dark:text-amber-300">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          {summary.estimatedCostProperties} propert{summary.estimatedCostProperties === 1 ? 'y has' : 'ies have'} platform payments whose exact fees have not synced yet, so their cost is estimated (marked *).
        </p>
      )}

      <div className={`${card} overflow-hidden`}>
        <div className="p-4 border-b border-line"><h3 className="text-lg font-bold text-ink">Properties</h3>
          <p className="text-xs text-ink-muted mt-0.5">Commission is on rent collected only. Collection costs are cut from your commission, never from the landlord's rent.</p></div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[56rem] text-sm text-left">
            <thead className="bg-surface-muted"><tr>
              <th className={th}>Property</th><th className={`${th} text-right`}>Rent collected</th><th className={`${th} text-right`}>Bills</th>
              <th className={`${th} text-right`}>Commission</th><th className={`${th} text-right`}>Cost</th><th className={`${th} text-right`}>Net</th>
              <th className={`${th} text-right`}>Owed to landlord</th><th className={`${th} text-right`}>Unpaid rent</th>
            </tr></thead>
            <tbody className="divide-y divide-line-soft">
              {rows.map((r) => (
                <tr key={r.propertyId}>
                  <th scope="row" className="px-3 py-2.5 font-medium text-ink">{r.propertyName}
                    <span className="block text-[11px] font-normal text-ink-muted">{r.commissionRate}% · bills {r.includeBills ? 'in payout' : 'kept out'} · {r.systemCollected + r.directCollected > 0 ? `${Math.round((r.systemCollected / (r.systemCollected + r.directCollected)) * 100)}% via platform` : 'no payments'}</span></th>
                  <td className="px-3 py-2.5 text-right tabular-nums">{num(r.grossRentCollected)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-ink-muted">{num(r.billsCollected)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{num(r.commissionAmount)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-ink-muted">{num(r.collectionCost)}{r.costEstimated ? '*' : ''}</td>
                  <td className={`px-3 py-2.5 text-right tabular-nums font-semibold ${r.netCommission < 0 ? 'text-red-600 dark:text-red-400' : ''}`}>{num(r.netCommission)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums font-semibold text-emerald-700 dark:text-emerald-300">{num(r.owedToLandlord)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{num(r.outstandingRent)}</td>
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={8} className="px-3 py-8 text-center text-ink-muted">No properties for this selection.</td></tr>}
            </tbody>
            {rows.length > 0 && <tfoot className="bg-surface-muted font-semibold text-ink"><tr>
              <th scope="row" className="px-3 py-2.5">Total</th>
              <td className="px-3 py-2.5 text-right tabular-nums">{num(sum((r) => r.grossRentCollected))}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{num(sum((r) => r.billsCollected))}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{num(sum((r) => r.commissionAmount))}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{num(sum((r) => r.collectionCost))}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{num(sum((r) => r.netCommission))}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{num(sum((r) => r.owedToLandlord))}</td>
              <td className="px-3 py-2.5 text-right tabular-nums">{num(sum((r) => r.outstandingRent))}</td>
            </tr></tfoot>}
          </table>
        </div>
      </div>
    </div>
  );
};

const Tile: React.FC<{ label: string; value: string; sub?: string; tone?: string }> = ({ label, value, sub, tone }) => (
  <div className={`${card} p-4`}>
    <p className="text-xs text-ink-muted">{label}</p>
    <p className={`text-xl font-bold mt-0.5 tabular-nums ${tone ?? 'text-ink'}`}>{value}</p>
    {sub && <p className="text-[11px] text-ink-subtle mt-0.5">{sub}</p>}
  </div>
);

// ==================== OTHER INCOME ====================

interface IncomeModalProps {
  income?: ExternalIncome;
  month: string;
  properties: Array<{ id: number; name: string }>;
  onClose: () => void;
  onSave: (input: ExternalIncomeInput) => Promise<void>;
}

const IncomeModal: React.FC<IncomeModalProps> = ({ income, month, properties, onClose, onSave }) => {
  const [source, setSource] = useState(income?.source ?? 'consulting');
  const [description, setDescription] = useState(income?.description ?? '');
  const [amount, setAmount] = useState(income ? String(income.amount) : '');
  const [incomeDate, setIncomeDate] = useState(income?.incomeDate ?? '');
  const [propertyId, setPropertyId] = useState<number | ''>(income?.propertyId ?? '');
  const [notes, setNotes] = useState(income?.notes ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const value = Math.round((Number(amount) || 0) * 100) / 100;
    if (!description.trim()) { setError('Please describe the income.'); return; }
    if (!(value > 0)) { setError('The amount must be more than zero.'); return; }
    setSaving(true);
    try {
      await onSave({ source, description: description.trim(), amount: value, month: incomeDate ? incomeDate.slice(0, 7) : month, incomeDate: incomeDate || undefined, propertyId: propertyId === '' ? undefined : propertyId, notes });
    } catch (err) { setError(err instanceof Error ? err.message : 'Could not save.'); setSaving(false); }
  };
  const field = 'w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-blue-500';
  return (
    <div className="ui-modal-backdrop z-[110]" role="dialog" aria-modal="true" aria-label="Other income">
      <div className="ui-modal ui-modal-md">
        <div className="ui-modal-header !items-center">
          <div className="flex w-full items-center justify-between gap-3">
            <h3 className="text-lg font-semibold text-ink">{income ? 'Edit income' : 'Add income'}</h3>
            <button onClick={onClose} aria-label="Close" className="ui-modal-close !my-0"><X className="w-5 h-5" /></button>
          </div>
        </div>
        <form onSubmit={submit} className="ui-modal-body space-y-3">
          {error && <p role="alert" className="rounded-lg bg-red-50 dark:bg-red-500/10 p-2 text-sm text-red-700 dark:text-red-300">{error}</p>}
          <label className="block text-sm font-medium text-ink-soft">Type
            <select className={`${field} mt-1`} value={source} onChange={(e) => setSource(e.target.value)}>
              {EXTERNAL_INCOME_SOURCES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select></label>
          <label className="block text-sm font-medium text-ink-soft">Description *
            <input className={`${field} mt-1`} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Valuation for Mr Otieno" /></label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-sm font-medium text-ink-soft">Amount (KES) *
              <input className={`${field} mt-1`} type="number" inputMode="decimal" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
            <label className="block text-sm font-medium text-ink-soft">Date received
              <input className={`${field} mt-1`} type="date" value={incomeDate} onChange={(e) => setIncomeDate(e.target.value)} /></label>
          </div>
          <label className="block text-sm font-medium text-ink-soft">Linked property (optional)
            <select className={`${field} mt-1`} value={propertyId} onChange={(e) => setPropertyId(e.target.value ? Number(e.target.value) : '')}>
              <option value="">Not linked to a property</option>
              {properties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select></label>
          <label className="block text-sm font-medium text-ink-soft">Notes
            <textarea className={`${field} mt-1`} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
          <p className="text-xs text-ink-subtle">Counted in {income ? 'its' : 'the chosen'} month's revenue{!incomeDate ? ` (${month})` : ''}. It is business income, separate from managed rent.</p>
          <div className="flex justify-end gap-3 pt-1">
            <button type="button" onClick={onClose} className="rounded-lg border border-line px-4 py-2 text-sm text-ink hover:bg-surface-muted">Cancel</button>
            <button type="submit" disabled={saving} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50">{saving ? 'Saving…' : 'Save'}</button>
          </div>
        </form>
      </div>
    </div>
  );
};

export const IncomeTab: React.FC<{
  summary: AgentBusinessSummary; month: string; properties: Array<{ id: number; name: string }>;
  onAdd: (i: ExternalIncomeInput) => Promise<void>; onEdit: (id: number, i: ExternalIncomeInput) => Promise<void>; onDelete: (id: number) => Promise<void>;
}> = ({ summary, month, properties, onAdd, onEdit, onDelete }) => {
  const [editing, setEditing] = useState<ExternalIncome | null | 'new'>(null);
  const label = (id: string) => EXTERNAL_INCOME_SOURCES.find((s) => s.id === id)?.label ?? id;
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Tile label="Commission (gross)" value={formatKES(summary.totalCommissionRevenue)} sub="From managed rent" />
        <Tile label="Agent fees" value={formatKES(summary.totalAgentFees)} sub="Fees you charge landlords on transcripts" />
        <Tile label="Other income" value={formatKES(summary.totalExternalIncome)} sub="Outside managed rent" tone="text-emerald-700 dark:text-emerald-300" />
      </div>
      <div className={card}>
        <div className="flex items-center justify-between gap-3 p-4 border-b border-line">
          <div><h3 className="text-lg font-bold text-ink">Other income</h3><p className="text-xs text-ink-muted mt-0.5">Everything your business earns that is not commission on managed rent.</p></div>
          <button onClick={() => setEditing('new')} className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-700"><Plus className="w-4 h-4" /> Add income</button>
        </div>
        {summary.externalIncomeBreakdown.length === 0 ? (
          <p className="p-8 text-center text-sm text-ink-muted">No other income recorded for this month.</p>
        ) : (
          <ul className="divide-y divide-line-soft">
            {summary.externalIncomeBreakdown.map((i) => (
              <li key={i.id} className="flex items-start justify-between gap-3 p-4">
                <div className="min-w-0"><p className="font-medium text-ink">{i.description}</p>
                  <p className="text-xs text-ink-muted">{label(i.source)}{i.incomeDate ? ` · ${i.incomeDate}` : ''}{i.propertyId ? ` · ${properties.find((p) => p.id === i.propertyId)?.name ?? 'property'}` : ''}</p>
                  {i.notes && <p className="text-xs text-ink-subtle mt-0.5">{i.notes}</p>}</div>
                <div className="flex shrink-0 items-center gap-1">
                  <span className="mr-2 font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">{formatKES(i.amount)}</span>
                  <button aria-label="Edit income" onClick={() => setEditing(i)} className="p-2 rounded-lg text-ink-muted hover:bg-surface-muted"><Edit3 className="w-4 h-4" /></button>
                  <button aria-label="Delete income" onClick={() => { if (window.confirm('Delete this income entry?')) void onDelete(i.id); }} className="p-2 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-500/10"><Trash2 className="w-4 h-4" /></button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      {editing && (
        <IncomeModal income={editing === 'new' ? undefined : editing} month={month} properties={properties} onClose={() => setEditing(null)}
          onSave={async (input) => { if (editing === 'new') await onAdd(input); else await onEdit(editing.id, input); setEditing(null); }} />
      )}
    </div>
  );
};

// ==================== FEES & APP COSTS ====================

export const CostsTab: React.FC<{ summary: AgentBusinessSummary; userId: number }> = ({ summary, userId }) => {
  const [charges, setCharges] = useState<PlatformCharge[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => { void accountingService.getPlatformCharges(userId).then(setCharges); }, [userId, summary.month]);

  const refresh = async () => {
    setRefreshing(true); setNote(null);
    const ok = await accountingService.refreshPlatformCharges(userId);
    setCharges(await accountingService.getPlatformCharges(userId));
    setNote(ok ? 'Plan and SMS payments are up to date.' : 'Could not reach the server. Showing what was saved on this device.');
    setRefreshing(false);
  };
  const rows = summary.commissionBreakdown.filter((r) => r.systemCollected > 0 || r.collectionCost > 0);
  const total = summary.totalCollectionCosts;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Tile label="Collection costs" value={formatKES(total)} sub="Cut from your commission" tone={total > 0 ? 'text-red-600 dark:text-red-400' : 'text-ink'} />
        <Tile label="Of your commission" value={summary.totalCommissionRevenue > 0 ? `${((total / summary.totalCommissionRevenue) * 100).toFixed(1)}%` : '0%'} sub="Cost ÷ commission" />
        <Tile label="App plan" value={formatKES(summary.platformCosts.subscription)} sub="This month's share" />
        <Tile label="SMS credits" value={formatKES(summary.platformCosts.sms)} sub="Bought this month" />
      </div>

      <div className={`${card} overflow-hidden`}>
        <div className="p-4 border-b border-line">
          <h3 className="text-lg font-bold text-ink">Rent transaction fees</h3>
          <p className="text-xs text-ink-muted mt-0.5">Charged only on rent paid through the system. Transaction + platform fee, with the tenant's own charge already removed. Taken from your commission, never from the landlord's rent.</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] text-sm text-left">
            <thead className="bg-surface-muted"><tr><th className={th}>Property</th><th className={`${th} text-right`}>Paid via platform</th><th className={`${th} text-right`}>Cost</th><th className={`${th} text-right`}>% of payments</th><th className={`${th} text-right`}>Commission</th></tr></thead>
            <tbody className="divide-y divide-line-soft">
              {rows.map((r) => (
                <tr key={r.propertyId}>
                  <th scope="row" className="px-3 py-2.5 font-medium text-ink">{r.propertyName}</th>
                  <td className="px-3 py-2.5 text-right tabular-nums">{num(r.systemCollected)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{num(r.collectionCost)}{r.costEstimated ? '*' : ''}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-ink-muted">{r.systemCollected > 0 ? `${((r.collectionCost / r.systemCollected) * 100).toFixed(2)}%` : '-'}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{num(r.commissionAmount)}</td>
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={5} className="px-3 py-8 text-center text-ink-muted">No rent was paid through the system this month, so there are no transaction fees.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      <div className={card}>
        <div className="flex items-center justify-between gap-3 p-4 border-b border-line">
          <div><h3 className="text-lg font-bold text-ink">Plot Yangu plan and SMS</h3><p className="text-xs text-ink-muted mt-0.5">An annual plan is spread over its 12 months. These are expenses in your profit and loss.</p></div>
          <button onClick={refresh} disabled={refreshing} className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-2 text-sm text-ink hover:bg-surface-muted disabled:opacity-50"><RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} /> Refresh</button>
        </div>
        {note && <p role="status" className="px-4 pt-3 text-xs text-ink-muted">{note}</p>}
        {summary.platformCosts.items.length > 0 && (
          <ul className="divide-y divide-line-soft">
            {summary.platformCosts.items.map((i) => <li key={i.reference} className="flex justify-between gap-3 p-4 text-sm"><span className="text-ink">{i.label}</span><span className="tabular-nums font-medium text-ink">{formatKES(i.amount)}</span></li>)}
          </ul>
        )}
        {summary.platformCosts.items.length === 0 && <p className="p-6 text-center text-sm text-ink-muted">No plan or SMS cost falls in this month.</p>}
        {charges.length > 0 && (
          <details className="border-t border-line-soft px-4 py-3">
            <summary className="cursor-pointer text-sm font-medium text-ink">All payments ({charges.length})</summary>
            <ul className="mt-2 divide-y divide-line-soft text-sm">
              {charges.slice(0, 30).map((c) => <li key={c.reference} className="flex justify-between gap-3 py-2"><span className="text-ink-muted">{c.paidAt.slice(0, 10)} · {c.kind === 'sms' ? 'SMS credits' : `${c.planName || 'Plan'}${c.periodMonths > 1 ? ' (annual)' : ''}`}</span><span className="tabular-nums text-ink">{formatKES(c.amount)}</span></li>)}
            </ul>
          </details>
        )}
        <p className="px-4 pb-4 pt-1 text-[11px] text-ink-subtle">Plans bought in the Play Store or App Store are billed by the store and do not appear here. Record them as a Software expense.</p>
      </div>
    </div>
  );
};
