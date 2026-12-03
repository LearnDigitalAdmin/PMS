// Actionable dashboard for owners, agency Head Office, office admins and managers. Every number links to the list behind it.
import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Home, Plus, Receipt } from 'lucide-react';
import PageHeader from '../../components/ui/PageHeader';
import { useOfficeFilter } from '../../components/shell/officeFilterCtx';
import { btnGhost, btnPrimary, Chip, EmptyState, ErrorState, KpiCard, Section, SkeletonCards } from '../../components/ui/states';
import { api, KES, pct, thisMonth, today, useAsync, useOpenConflicts } from '../shared/data';
import { usePermissions, useSession } from '../shared/ports';
import { ageingTotal, arrearsAgeing } from '../../services/analytics/ageing.ts';
import { occupancyRate, vacancyLoss } from '../../services/analytics/occupancy.ts';
import { collectionRate, rankRollups } from '../../services/analytics/propertyEconomics.ts';
import RecordPaymentModal from '../payments/RecordPaymentModal';
import SplitCards from './SplitCards';

export const AgeingBars: React.FC<{ a: ReturnType<typeof arrearsAgeing> }> = ({ a }) => {
  const total = ageingTotal(a); const rows = [['0-30 days', a.d0_30, 'bg-amber-400'], ['31-60', a.d31_60, 'bg-orange-500'], ['61-90', a.d61_90, 'bg-red-500'], ['90+', a.d90p, 'bg-red-700']] as const;
  if (total === 0) return <p className="text-sm text-ink-muted">Nothing overdue.</p>;
  return (<ul className="space-y-2">{rows.map(([l, v, c]) => (<li key={l} className="text-xs"><div className="flex justify-between"><span className="text-ink-muted">{l}</span><span className="font-semibold tabular-nums text-ink">{KES(v)}</span></div><div className="mt-1 h-2 overflow-hidden rounded-full bg-surface-sunken"><div className={`h-full ${c}`} style={{ width: `${(v / total) * 100}%` }} /></div></li>))}</ul>);
};

const AgencyDashboard: React.FC<{ officeId?: string; embedded?: boolean }> = ({ officeId: forced, embedded }) => {
  const { can } = usePermissions(); const { accountType, offices } = useSession(); const header = useOfficeFilter(); const officeId = forced ?? header.officeId; const month = thisMonth();
  const [rec, setRec] = useState(false);
  const conflicts = useOpenConflicts(can('conflict.view'));
  const { data, loading, error, reload } = useAsync(async () => {
    const f = { officeId };
    const [props, tenants, invoices, pending, moveOuts, offRoll, agentRoll] = await Promise.all([
      api.properties(f), api.tenants(f), api.invoices(f), can('payment.approve') ? api.payments({ ...f, status: 'pending_approval' }) : Promise.resolve([]), api.moveOuts('pending'),
      accountType === 'agency' && can('office.manage') && !officeId ? api.rollups(month, 'office') : Promise.resolve([]), accountType === 'agency' && can('property.assignAgents') || can('office.manage') ? api.rollups(month, 'agent') : Promise.resolve([]),
    ]);
    return { props, tenants, invoices, pending, moveOuts, offRoll, agentRoll };
  }, [officeId, accountType]);

  const k = useMemo(() => {
    if (!data) return null;
    const cur = data.invoices.filter((i) => i.billingMonth === month);
    const expected = cur.reduce((s, i) => s + i.total, 0), collected = cur.reduce((s, i) => s + i.amountPaid, 0);
    const units = data.props.flatMap((p) => p.units);
    return {
      expected, collected, rate: collectionRate(collected, expected),
      ageing: arrearsAgeing(data.invoices.map((i) => ({ balance: i.total - i.amountPaid, dueDate: i.dueDate })), today()),
      arrears: data.tenants.reduce((s, t) => s + t.balance, 0), occ: occupancyRate(units), vacancy: vacancyLoss(units), unitCount: units.length,
      top: [...data.tenants].filter((t) => t.balance > 0).sort((a, b) => b.balance - a.balance).slice(0, 5),
    };
  }, [data, month]);

  const scopeQ = officeId ? `&office=${officeId}` : '';
  return (
    <div className="space-y-4">
      {!embedded && <PageHeader title="Dashboard" subtitle={officeId ? (officeId === 'HO' ? 'Head Office' : offices.find((o) => o.id === officeId)?.name) : accountType === 'agency' ? 'All offices' : undefined} icon={Home} />}
      <div className="flex flex-wrap gap-2">
        {(can('payment.record') || can('payment.recordPending')) && <button type="button" className={btnPrimary} onClick={() => setRec(true)}><Receipt className="h-4 w-4" />{can('tenant.edit') ? 'Record payment' : 'Record cash'}</button>}
        {can('tenant.create') && <Link to="/tenants" className={btnGhost}><Plus className="h-4 w-4" />Add tenant</Link>}
      </div>
      {loading && !data ? <SkeletonCards n={6} /> : error ? <ErrorState message={error} onRetry={reload} /> : !data || !k ? null : data.props.length === 0 ? (
        <EmptyState title="No properties yet" hint="Add a property and its units to see your numbers here." action={can('property.create') ? <Link to="/properties" className={btnPrimary}>Add a property</Link> : undefined} />
      ) : (
        <>
          {accountType === 'agency' && <SplitCards officeId={officeId ?? undefined} />}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiCard label="Collected this month" value={KES(k.collected)} sub={`of ${KES(k.expected)} · ${pct(k.rate)}`} to={`/payments?status=applied`} tone={k.rate >= 0.9 ? 'good' : k.rate >= 0.6 ? 'warn' : 'bad'} />
            <KpiCard label="Total arrears" value={KES(k.arrears)} sub={`${data.tenants.filter((t) => t.balance > 0).length} tenants`} to={`/tenants?status=arrears${scopeQ}`} tone={k.arrears > 0 ? 'bad' : 'good'} />
            <KpiCard label="Occupancy" value={pct(k.occ)} sub={`${KES(k.vacancy)} vacancy loss`} to="/properties" />
            <KpiCard label="Tenants" value={data.tenants.filter((t) => t.status !== 'moved_out').length} sub={`${k.unitCount} units`} to={`/tenants?${scopeQ.slice(1)}`} />
            {can('payment.approve') && <KpiCard label="Pending approvals" value={data.pending.length} to="/payments?tab=approvals" tone={data.pending.length ? 'warn' : 'default'} />}
            <KpiCard label="Move-out requests" value={data.moveOuts.length} to="/move-outs" tone={data.moveOuts.length ? 'warn' : 'default'} />
            {can('conflict.view') && <KpiCard label="Open conflicts" value={conflicts.length} to="/logs" tone={conflicts.length ? 'bad' : 'good'} />}
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Section title="Arrears by age" action={<Link to="/tenants?status=arrears" className="text-xs text-brand-600 hover:underline">See tenants</Link>}><AgeingBars a={k.ageing} /></Section>
            <Section title="Top arrears">
              {k.top.length === 0 ? <p className="text-sm text-ink-muted">No tenant owes money.</p> : (
                <ul className="divide-y divide-line-soft">{k.top.map((t) => (<li key={t.id}><Link to={`/tenants/${t.id}`} className="flex items-center justify-between gap-2 py-2 text-sm hover:underline"><span className="min-w-0 truncate text-ink">{t.name} <span className="text-ink-subtle">· {t.propertyName} {t.unit}</span></span><span className="font-semibold tabular-nums text-red-600">{KES(t.balance)}</span></Link></li>))}</ul>
              )}
            </Section>
            {data.moveOuts.length > 0 && (
              <Section title="Upcoming move-outs" action={<Link to="/move-outs" className="text-xs text-brand-600 hover:underline">All</Link>}>
                <ul className="space-y-1 text-sm">{data.moveOuts.slice(0, 5).map((m) => <li key={m.id} className="flex justify-between gap-2"><span className="truncate text-ink">{m.tenantName} · {m.unit}</span><Chip tone="warn">{m.moveOutDate}</Chip></li>)}</ul>
              </Section>
            )}
            {data.offRoll.length > 1 && (
              <Section title="Offices" action={<Link to="/offices" className="text-xs text-brand-600 hover:underline">Details</Link>}>
                <ol className="space-y-1.5 text-sm">{rankRollups(data.offRoll, 'collected').map((r, i) => (<li key={r.subjectId} className="flex justify-between gap-2"><span className="text-ink">{i + 1}. {r.subjectId === 'HO' ? 'Head Office' : offices.find((o) => o.id === r.subjectId)?.name ?? r.subjectId}</span><span className="tabular-nums text-ink-muted">{KES(r.collected)} · {pct(r.collectionRate)}</span></li>))}</ol>
              </Section>
            )}
            {data.agentRoll.length > 0 && (
              <Section title="Agents" action={<Link to="/reports" className="text-xs text-brand-600 hover:underline">Performance</Link>}>
                <ol className="space-y-1.5 text-sm">{rankRollups(data.agentRoll, 'collectionRate').slice(0, 5).map((r, i) => (<li key={r.subjectId} className="flex justify-between gap-2"><span className="text-ink">{i + 1}. {r.subjectId}</span><span className="tabular-nums text-ink-muted">{pct(r.collectionRate)} · {KES(r.arrears)} owed</span></li>))}</ol>
              </Section>
            )}
          </div>
        </>
      )}
      {rec && <RecordPaymentModal onClose={() => setRec(false)} onDone={() => { setRec(false); reload(); }} />}
    </div>
  );
};
export default AgencyDashboard;
