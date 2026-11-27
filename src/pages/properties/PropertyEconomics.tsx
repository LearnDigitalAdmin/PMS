// The economics of ONE property for ONE month, in plain terms: what was paid, how, what the landlord is owed, what the agent
// earns after the cost of collecting it. Every figure is the accounting engine's (src/services/accounting), the same ones the
// transcript and the agent dashboard use.
import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileText, Lock, ShieldCheck } from 'lucide-react';
import { accountingService, type PropertyMonthView } from '../../services/database/AccountingService';
import { reportsDatabase } from '../../services/database/ReportsDatabase';
import { SYNCED_EVENT } from '../../services/sync/SyncCoordinator';
import { formatKES } from '../../utils/FormatUtils';
import { BillsSwitch, MonthSwitcher, PayToLandlordCard, Stat } from './accountingWidgets';

interface Props {
  propertyId: number;
  userId: number;
  month: string;
  onMonthChange: (month: string) => void;
  /** Re-render trigger from the parent (a payment or invoice changed). */
  refreshKey?: unknown;
  onOpenTranscript: () => void;
}

const PropertyEconomics: React.FC<Props> = ({ propertyId, userId, month, onMonthChange, refreshKey, onOpenTranscript }) => {
  const [view, setView] = useState<PropertyMonthView | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      const [v, t] = await Promise.all([
        accountingService.getPropertyMonth(propertyId, month),
        reportsDatabase.getTranscriptForMonth(propertyId, month),
      ]);
      setView(v);
      setStatus(t ? t.status : null);
    } catch (e) {
      console.error('Economics load failed', e);
      setError('Could not load the figures for this month.');
    } finally {
      setLoading(false);
    }
  }, [propertyId, month]);

  useEffect(() => { setLoading(true); void load(); }, [load, refreshKey]);
  useEffect(() => {
    const on = () => { void load(); };
    window.addEventListener(SYNCED_EVENT, on);
    return () => window.removeEventListener(SYNCED_EVENT, on);
  }, [load]);

  const locked = status !== null && status !== 'draft';

  const setBills = async (include: boolean) => {
    if (!view || locked) return;
    setBusy(true);
    try {
      if (status === 'draft') await reportsDatabase.generateTranscript(propertyId, month, userId, { includeBills: include });
      else await accountingService.setPropertyIncludeBillsDefault(propertyId, include);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not change the bills setting.');
    } finally {
      setBusy(false);
    }
  };

  if (loading && !view) return <div className="py-16 text-center text-ink-muted text-sm">Loading economics…</div>;

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <MonthSwitcher month={month} onChange={onMonthChange} />
        <button type="button" onClick={onOpenTranscript}
          className="inline-flex items-center gap-2 rounded-xl bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700">
          <FileText className="w-4 h-4" /> {status ? 'Open transcript' : 'Create transcript'}
        </button>
      </div>

      {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 dark:bg-red-500/10 dark:border-red-500/25 p-3 text-sm text-red-700 dark:text-red-300">{error}</div>}

      {!view || view.invoices.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line p-10 text-center">
          <p className="font-semibold text-ink">No invoices for this month</p>
          <p className="text-sm text-ink-muted mt-1">Create invoices for this property and the economics appear here.</p>
        </div>
      ) : (
        <>
          {view.warnings.filter((w) => !/Internal check/.test(w)).map((w) => (
            <div key={w} className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 dark:bg-amber-500/10 dark:border-amber-500/25 p-3 text-sm text-amber-800 dark:text-amber-300">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" /> <span>{w}</span>
            </div>
          ))}

          <div className="grid gap-4 lg:grid-cols-5">
            <div className="lg:col-span-3 space-y-4">
              <PayToLandlordCard view={view} />
              <BillsSwitch
                checked={view.includeBills} onChange={setBills} disabled={busy || locked} billsCollected={view.totals.billsCollected}
                hint={locked ? 'This month\'s transcript is final. Re-open it on the Transcript tab to change this.'
                  : status === 'draft' ? 'Saved with this month\'s transcript.' : 'Applies to months without a saved transcript.'}
              />
              {locked && <p className="flex items-center gap-1.5 text-xs text-ink-muted"><Lock className="w-3.5 h-3.5" /> The {status} transcript is a frozen record of what the landlord was told.</p>}
            </div>

            <div className="lg:col-span-2 space-y-4">
              {/* What the agent earns */}
              <section className="rounded-2xl border border-line-soft bg-surface p-4 sm:p-5" aria-labelledby="earn-title">
                <div className="flex items-center justify-between gap-2">
                  <h3 id="earn-title" className="text-base font-bold text-ink">Your earnings</h3>
                  <span className="text-[10px] font-bold uppercase tracking-wide text-ink-subtle">Only you see this</span>
                </div>
                <dl className="mt-3 space-y-2 text-sm">
                  <Row label={`Commission (${view.commissionRatePct}% of rent collected)`} value={formatKES(view.agent.commission)} />
                  <Row label={`Collection costs on ${view.totals.systemPayments} platform payment${view.totals.systemPayments === 1 ? '' : 's'}`}
                    sub={view.totals.estimatedCostPayments > 0 ? 'Estimated: exact fees not synced yet' : 'Transaction + platform fees, cut from your commission'}
                    value={`− ${formatKES(view.agent.collectionCost)}`} tone={view.agent.collectionCost > 0 ? 'bad' : undefined} />
                  <Row label="Net commission" value={formatKES(view.agent.netCommission)} strong tone={view.agent.netCommission < 0 ? 'bad' : 'good'} />
                  {view.agent.agentFees > 0 && <Row label="Agent fees charged to the landlord" value={`+ ${formatKES(view.agent.agentFees)}`} />}
                  <Row label="Your income from this property" value={formatKES(view.agent.totalIncome)} strong />
                </dl>
                {view.commission.pendingOnOutstanding > 0 && (
                  <p className="mt-3 text-xs text-ink-muted">
                    {formatKES(view.commission.pendingOnOutstanding)} more commission when the {formatKES(view.totals.outstandingRent)} unpaid rent is collected.
                  </p>
                )}
              </section>

              {/* Where the money is */}
              <section className="rounded-2xl border border-line-soft bg-surface p-4 sm:p-5" aria-labelledby="funds-title">
                <h3 id="funds-title" className="text-base font-bold text-ink">Where the money is</h3>
                <dl className="mt-3 space-y-2 text-sm">
                  <Row label="Received through the platform" sub="After transaction and platform fees" value={formatKES(view.funds.systemReceived)} />
                  <Row label="Received directly" sub="Cash, bank, own M-Pesa" value={formatKES(view.funds.directReceived)} />
                  <Row label="Money you hold" value={formatKES(view.funds.inHand)} strong />
                  <div className="my-2 border-t border-line-soft" />
                  <Row label="Owed to the landlord" value={formatKES(view.funds.owedToLandlord)} />
                  {view.funds.owedToThirdParties > 0 && <Row label="To pay third parties" value={formatKES(view.funds.owedToThirdParties)} />}
                  {view.funds.billsKept > 0 && <Row label="Bills kept (not paid to the landlord)" value={formatKES(view.funds.billsKept)} />}
                  {view.funds.overpaymentHeld > 0 && <Row label="Overpayments held for tenants" value={formatKES(view.funds.overpaymentHeld)} />}
                  <Row label="Yours to keep" value={formatKES(view.funds.agentKeeps)} strong tone="good" />
                </dl>
                <p className={`mt-3 flex items-center gap-1.5 text-xs ${view.funds.balances ? 'text-green-700 dark:text-green-400' : 'text-red-600'}`}>
                  {view.funds.balances ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}
                  {view.funds.balances ? 'Every shilling is accounted for.' : 'These figures do not balance. Please report this.'}
                </p>
              </section>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Stat label="Billed" value={formatKES(view.totals.billed)} />
            <Stat label="Collected" value={formatKES(view.totals.collected)} tone="good" sub={`${formatKES(view.totals.rentCollected)} rent · ${formatKES(view.totals.billsCollected)} bills`} />
            <Stat label="Outstanding" value={formatKES(view.totals.outstanding)} tone={view.totals.outstanding > 0 ? 'bad' : 'muted'} />
            <Stat label="Through the platform" value={view.totals.collected > 0 ? `${Math.round((view.totals.systemCollected / view.totals.collected) * 100)}%` : '0%'} sub={formatKES(view.totals.systemCollected)} />
          </div>

          {/* Per tenant */}
          <section aria-labelledby="tenants-title" className="rounded-2xl border border-line-soft bg-surface overflow-hidden">
            <div className="flex items-center gap-2 px-4 py-3 border-b border-line-soft">
              <ShieldCheck className="w-4 h-4 text-brand-600" />
              <h3 id="tenants-title" className="text-base font-bold text-ink">By tenant</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[46rem] text-sm text-left">
                <thead className="text-xs uppercase tracking-wide text-ink-muted bg-surface-muted">
                  <tr>
                    <th scope="col" className="px-4 py-2">Unit · Tenant</th>
                    <th scope="col" className="px-3 py-2 text-right">Billed</th>
                    <th scope="col" className="px-3 py-2 text-right">Paid</th>
                    <th scope="col" className="px-3 py-2 text-right">Rent</th>
                    <th scope="col" className="px-3 py-2 text-right">Bills</th>
                    <th scope="col" className="px-3 py-2 text-right">Commission</th>
                    <th scope="col" className="px-3 py-2 text-right">Cost</th>
                    <th scope="col" className="px-4 py-2 text-right">Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-soft">
                  {view.invoices.map((r) => (
                    <tr key={r.invoiceId}>
                      <th scope="row" className="px-4 py-2.5 font-medium text-ink">
                        <span className="block">{r.unit ? `${r.unit} · ` : ''}{r.tenantName}</span>
                        <span className={`text-[11px] font-semibold ${r.status === 'paid' ? 'text-green-600 dark:text-green-400' : r.status === 'partial' ? 'text-amber-600 dark:text-amber-400' : 'text-red-600 dark:text-red-400'}`}>
                          {r.status === 'paid' ? 'Paid' : r.status === 'partial' ? 'Part paid' : 'Unpaid'}
                          {r.systemCollected > 0 && r.directCollected > 0 ? ' · platform + direct' : r.systemCollected > 0 ? ' · platform' : r.directCollected > 0 ? ' · direct' : ''}
                        </span>
                      </th>
                      <td className="px-3 py-2.5 text-right tabular-nums">{r.billed.toLocaleString('en-KE')}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{r.paid.toLocaleString('en-KE')}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{r.rentCollected.toLocaleString('en-KE')}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-ink-muted">{r.billsCollected.toLocaleString('en-KE')}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{r.commission.toLocaleString('en-KE')}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-ink-muted">{r.collectionCost.toLocaleString('en-KE')}{r.estimatedCost ? '*' : ''}</td>
                      <td className={`px-4 py-2.5 text-right tabular-nums font-semibold ${r.outstanding > 0 ? 'text-red-600 dark:text-red-400' : 'text-ink-muted'}`}>{r.outstanding.toLocaleString('en-KE')}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-surface-muted font-semibold text-ink">
                  <tr>
                    <th scope="row" className="px-4 py-2.5">Total</th>
                    <td className="px-3 py-2.5 text-right tabular-nums">{view.totals.billed.toLocaleString('en-KE')}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{view.totals.collected.toLocaleString('en-KE')}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{view.totals.rentCollected.toLocaleString('en-KE')}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{view.totals.billsCollected.toLocaleString('en-KE')}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{view.agent.commission.toLocaleString('en-KE')}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{view.agent.collectionCost.toLocaleString('en-KE')}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{view.totals.outstanding.toLocaleString('en-KE')}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <p className="px-4 py-2 text-[11px] text-ink-subtle border-t border-line-soft">
              Commission is on rent collected only. Cost is the transaction and platform fee on platform payments (cut from your commission).
              {view.totals.estimatedCostPayments > 0 && ' * estimated until the exact fees sync.'}
            </p>
          </section>
        </>
      )}
    </div>
  );
};

const Row: React.FC<{ label: string; value: string; sub?: string; strong?: boolean; tone?: 'good' | 'bad' }> = ({ label, value, sub, strong, tone }) => (
  <div className="flex items-start justify-between gap-3">
    <dt className={`min-w-0 ${strong ? 'font-semibold text-ink' : 'text-ink-muted'}`}>
      {label}
      {sub && <span className="block text-[11px] font-normal text-ink-subtle">{sub}</span>}
    </dt>
    <dd className={`shrink-0 tabular-nums ${strong ? 'font-bold' : 'font-medium'} ${tone === 'good' ? 'text-green-600 dark:text-green-400' : tone === 'bad' ? 'text-red-600 dark:text-red-400' : 'text-ink'}`}>{value}</dd>
  </div>
);

export default PropertyEconomics;
