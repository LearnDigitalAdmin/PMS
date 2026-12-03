// HO accounting dashboard. Cash comes only from the accounting engine (accountingScoped) and rollups; this screen sums and presents, never recomputes.
import React, { useMemo, useState } from 'react';
import { Download, FileText } from 'lucide-react';
import { useAuth } from '../../components/auh/AuthWrapper';
import { useOfficeFilter } from '../../components/shell/officeFilterCtx';
import { btnGhost, btnPrimary, ConfirmDialog, EmptyState, ErrorState, Field, inputCls, KpiCard, Section, SkeletonCards } from '../../components/ui/states';
import { api, KES, pct, thisMonth, useAsync } from '../shared/data';
import { accountingScoped, journalService, usePermissions, useSession } from '../shared/ports';
import { buildReportCsv, type ReportExport } from '../../services/accounting/exportCsv';
import { saveTextFile } from '../../services/accounting/saveFile';
import { totalRollups } from '../../services/analytics/propertyEconomics.ts';
import { AgeingBars } from '../dashboard/AgencyDashboard';
import type { JournalEntry } from '../../services/analytics/rows.ts';
import type { PropertyMonthView } from '../../services/database/AccountingService';

const ACCOUNTS = [['external_income', 'External income'], ['expense_adjustment', 'Expense adjustment'], ['write_off', 'Write-off'], ['other', 'Other']] as const;

const AccountantDashboard: React.FC = () => {
  const { user } = useAuth(); const { can } = usePermissions(); const { offices } = useSession(); const { officeId } = useOfficeFilter();
  const [month, setMonth] = useState(thisMonth()); const [adj, setAdj] = useState(false); const [acct, setAcct] = useState<string>('other'); const [amt, setAmt] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const { data, loading, error, reload } = useAsync(async () => {
    const [views, offRoll, journal] = await Promise.all([accountingScoped.getPortfolioMonth(Number(user?.id), month, undefined, { officeId }), api.rollups(month, 'office'), journalService.list(month) as Promise<JournalEntry[]>]);
    return { views, offRoll: officeId ? offRoll.filter((r) => r.subjectId === officeId) : offRoll, journal: officeId ? journal.filter((j) => j.officeId === officeId) : journal };
  }, [month, officeId, user?.id]);

  const k = useMemo(() => {
    if (!data) return null;
    const sum = (f: (v: PropertyMonthView) => number) => data.views.reduce((s, v) => s + f(v), 0);
    const t = totalRollups(data.offRoll); const adjust = data.journal.reduce((s, j) => s + j.amount, 0);
    const ageing = data.offRoll.reduce((a, r) => ({ d0_30: a.d0_30 + r.arrearsAgeing.d0_30, d31_60: a.d31_60 + r.arrearsAgeing.d31_60, d61_90: a.d61_90 + r.arrearsAgeing.d61_90, d90p: a.d90p + r.arrearsAgeing.d90p }), { d0_30: 0, d31_60: 0, d61_90: 0, d90p: 0 });
    return { t, adjust, ageing, rent: sum((v) => v.totals.rentCollected), paystack: sum((v) => v.totals.systemCollected), manual: sum((v) => v.totals.directCollected), cost: sum((v) => v.agent.collectionCost), commission: sum((v) => v.agent.commission), net: sum((v) => v.agent.netCommission), fees: sum((v) => v.agent.agentFees), landlords: sum((v) => v.funds.owedToLandlord), agency: sum((v) => v.agent.totalIncome),
      salaries: data.offRoll.reduce((s, r) => s + r.salaryCost, 0), expenses: data.offRoll.reduce((s, r) => s + r.expenses, 0), external: data.journal.filter((j) => j.account === 'external_income').reduce((s, j) => s + j.amount, 0) };
  }, [data]);

  const exportCsv = async () => {
    if (!data || !k) return;
    const r: ReportExport = { month, generatedOn: new Date().toISOString().slice(0, 10), commissionGross: k.commission, agentFees: k.fees, externalIncome: k.external, totalRevenue: k.commission + k.fees + k.external, collectionCosts: k.cost, grossProfit: k.net + k.fees + k.external, operatingExpenses: k.salaries + k.expenses, netIncome: k.t.profit + k.adjust,
      properties: data.views.map((v) => ({ name: v.propertyName, commissionRatePct: v.commissionRatePct, rentBilled: v.totals.rentBilled, rentCollected: v.totals.rentCollected, billsCollected: v.totals.billsCollected, systemCollected: v.totals.systemCollected, directCollected: v.totals.directCollected, commission: v.agent.commission, collectionCost: v.agent.collectionCost, netCommission: v.agent.netCommission, agentFees: v.agent.agentFees, owedToLandlord: v.funds.owedToLandlord, outstandingRent: v.totals.outstandingRent, includeBills: v.includeBills })),
      income: data.journal.filter((j) => j.account === 'external_income').map((j) => ({ source: 'journal', description: j.note, propertyName: j.officeId, amount: j.amount })), expenses: data.journal.filter((j) => j.account === 'expense_adjustment').map((j) => ({ category: 'adjustment', description: j.note, amount: j.amount, repeats: false })) };
    await saveTextFile(`accounting-${month}${officeId ? `-${officeId}` : ''}.csv`, buildReportCsv(r));
  };
  const saveAdj = async (n: string) => { if (!Number(amt)) { setErr('Enter a non-zero amount.'); return; } setBusy(true); setErr(null); try { await journalService.add({ period: month, officeId: officeId ?? 'HO', account: acct, amount: Number(amt), note: n }); setAdj(false); setAmt(''); reload(); } catch { setErr('Could not save the adjustment.'); } finally { setBusy(false); } };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold text-ink">Accounting {officeId && <span className="text-base font-medium text-ink-subtle">· {officeId === 'HO' ? 'Head Office' : offices.find((o) => o.id === officeId)?.name}</span>}</h1>
        <div className="flex flex-wrap items-center gap-2">
          <input type="month" aria-label="Period" value={month} max={thisMonth()} onChange={(e) => setMonth(e.target.value || thisMonth())} className={`${inputCls} w-40`} />
          {can('data.export') && <button type="button" className={btnGhost} onClick={exportCsv} disabled={!data}><Download className="h-4 w-4" />CSV</button>}
          {can('data.export') && <button type="button" className={btnGhost} onClick={() => window.print()}><FileText className="h-4 w-4" />PDF</button>}
        </div>
      </div>
      {loading && !data ? <SkeletonCards n={8} /> : error ? <ErrorState message={error} onRetry={reload} /> : !data || !k ? null : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiCard label="Rent collected" value={KES(k.rent)} sub={`${pct(k.t.collectionRate)} of invoiced`} tone="good" />
            <KpiCard label="Via Paystack" value={KES(k.paystack)} sub={`Manual ${KES(k.manual)}`} />
            <KpiCard label="Collection cost" value={KES(k.cost)} sub="Cut from commission" />
            <KpiCard label="Arrears" value={KES(k.t.arrears)} tone={k.t.arrears > 0 ? 'bad' : 'good'} />
            <KpiCard label="Due to landlords" value={KES(k.landlords)} />
            <KpiCard label="Agency share" value={KES(k.agency)} sub="Net commission + fees and charges" />
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Section title="Consolidated profit and loss">
              <dl className="space-y-1.5 text-sm">
                {([['Commission (gross)', k.commission], ['Less collection cost', -k.cost], ['Net commission', k.net], ['Agent fees', k.fees], ['External income', k.external], ['Salaries', -k.salaries], ['Expenses', -k.expenses], ['Journal adjustments', k.adjust]] as const).map(([l, v]) => (
                  <div key={l} className="flex justify-between gap-3"><dt className="text-ink-muted">{l}</dt><dd className={`tabular-nums ${v < 0 ? 'text-red-600' : 'text-ink'}`}>{KES(v)}</dd></div>
                ))}
                <div className="flex justify-between gap-3 border-t border-line pt-2 font-bold"><dt className="text-ink">Profit (office rollups + adjustments)</dt><dd className="tabular-nums text-ink">{KES(k.t.profit + k.adjust)}</dd></div>
              </dl>
            </Section>
            <Section title="Arrears by age"><AgeingBars a={k.ageing} /></Section>
          </div>
          <Section title="Profit and loss by office">
            {data.offRoll.length === 0 ? <p className="text-sm text-ink-muted">No figures for this period.</p> : (
              <div className="overflow-x-auto"><table className="min-w-full text-sm"><thead><tr className="text-left text-xs text-ink-subtle"><th className="py-1 pr-3">Office</th><th className="px-3">Net commission</th><th className="px-3">Salaries</th><th className="px-3">Expenses</th><th className="px-3">Profit</th></tr></thead>
                <tbody className="divide-y divide-line-soft tabular-nums">{data.offRoll.map((r) => (<tr key={r.subjectId}><td className="py-2 pr-3 font-semibold text-ink">{r.subjectId === 'HO' ? 'Head Office' : r.subjectId}</td><td className="px-3">{KES(r.commissionNet)}</td><td className="px-3">{KES(r.salaryCost)}</td><td className="px-3">{KES(r.expenses)}</td><td className="px-3 font-semibold">{KES(r.profit)}</td></tr>))}</tbody></table></div>
            )}
          </Section>
          <Section title="Transcripts by property">
            {data.views.length === 0 ? <EmptyState title="No invoices this month" /> : (
              <ul className="divide-y divide-line-soft text-sm">{data.views.map((v) => (<li key={v.propertyId} className="flex flex-wrap items-center justify-between gap-2 py-2"><span className="font-medium text-ink">{v.propertyName}</span><span className="tabular-nums text-ink-muted">Billed {KES(v.totals.billed)} · Collected {KES(v.totals.collected)} · Owed to landlord {KES(v.funds.owedToLandlord)} · Agency {KES(v.agent.totalIncome)}</span></li>))}</ul>
            )}
          </Section>
          <Section title="Journal adjustments" action={can('accounting.adjust') ? <button type="button" className={btnPrimary} onClick={() => setAdj(true)}>Add adjustment</button> : undefined}>
            {data.journal.length === 0 ? <p className="text-sm text-ink-muted">No adjustments this period.</p> : <ul className="divide-y divide-line-soft text-sm">{data.journal.map((j) => (<li key={j.id} className="flex justify-between gap-3 py-2"><span className="min-w-0"><span className="font-medium text-ink">{ACCOUNTS.find(([a]) => a === j.account)?.[1] ?? j.account}</span><span className="block truncate text-xs text-ink-subtle">{j.note} · {j.by}</span></span><span className="tabular-nums">{KES(j.amount)}</span></li>))}</ul>}
          </Section>
        </>
      )}
      <ConfirmDialog open={adj} noteMin={5} noteLabel="Reason for the adjustment" title="Add journal adjustment" confirmLabel="Save adjustment" busy={busy} error={err} onConfirm={saveAdj} onCancel={() => setAdj(false)}>
        <p className="text-xs text-ink-subtle">Posting to: {officeId ? (officeId === 'HO' ? 'Head Office' : offices.find((o) => o.id === officeId)?.name ?? officeId) : 'Head Office (no office selected)'}</p>
        <Field id="adj-acct" label="Account"><select id="adj-acct" className={inputCls} value={acct} onChange={(e) => setAcct(e.target.value)}>{ACCOUNTS.map(([a, l]) => <option key={a} value={a}>{l}</option>)}</select></Field>
        <Field id="adj-amt" label="Amount (KES, negative to reduce)"><input id="adj-amt" className={inputCls} inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value.replace(/[^\d.-]/g, ''))} /></Field>
      </ConfirmDialog>
    </div>
  );
};
export default AccountantDashboard;
