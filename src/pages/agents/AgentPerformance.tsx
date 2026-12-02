// Agency reports: per-agent performance and an office comparison, from rollups(period, kind). Avg days to pay comes from the analytics functions.
import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { BarChart3 } from 'lucide-react';
import PageHeader from '../../components/ui/PageHeader';
import { EmptyState, ErrorState, inputCls, SkeletonList } from '../../components/ui/states';
import { api, KES, pct, thisMonth, today, useAsync } from '../shared/data';
import { useOfficeFilter } from '../../components/shell/officeFilterCtx';
import { factsByTenant } from '../shared/tenantFacts';
import { avgDaysToPay, dueInvoices } from '../../services/analytics/paymentPattern.ts';
import { rankRollups } from '../../services/analytics/propertyEconomics.ts';

const AgentPerformance: React.FC = () => {
  const [month, setMonth] = useState(thisMonth());
  const { officeId } = useOfficeFilter();
  const { data, loading, error, reload } = useAsync(async () => {
    const f = officeId ? { officeId } : undefined;
    const [agents, offices, members, props, tenants, invoices, payments] = await Promise.all([api.rollups(month, 'agent'), api.rollups(month, 'office'), api.members(), api.properties(f), api.tenants(f), api.invoices(f), api.payments(f)]);
    const mine = new Set(members.filter((m) => !officeId || m.officeId === officeId).map((m) => m.uid));
    return { agents: officeId ? agents.filter((a) => mine.has(a.subjectId)) : agents, offices: officeId ? offices.filter((o) => o.subjectId === officeId) : offices, members, props, tenants, facts: factsByTenant(invoices, payments) };
  }, [month, officeId]);
  const rows = useMemo(() => {
    if (!data) return [];
    return rankRollups(data.agents, 'collectionRate').map((r) => {
      const pids = new Set(data.props.filter((p) => p.assignedAgentUids.includes(r.subjectId)).map((p) => p.id));
      const facts = data.tenants.filter((t) => pids.has(t.propertyId)).flatMap((t) => data.facts.get(t.id) ?? []);
      return { r, name: data.members.find((m) => m.uid === r.subjectId)?.name ?? r.subjectId, props: data.props.filter((p) => pids.has(p.id)).map((p) => p.name), days: avgDaysToPay(dueInvoices(facts, today())) };
    });
  }, [data]);
  const th = 'px-3 py-2 text-left text-xs font-semibold text-ink-subtle'; const td = 'px-3 py-2 text-sm tabular-nums text-ink';
  return (
    <div className="space-y-5">
      <PageHeader title="Reports" subtitle="Agent and office performance" icon={BarChart3} actions={<input type="month" aria-label="Month" value={month} max={thisMonth()} onChange={(e) => setMonth(e.target.value || thisMonth())} className={`${inputCls} w-40`} />} />
      {loading && !data ? <SkeletonList rows={4} /> : error ? <ErrorState message={error} onRetry={reload} /> : !data ? null : (
        <>
          <section aria-label="Agents" className="space-y-2"><h2 className="text-base font-bold text-ink">Agents</h2>
            {rows.length === 0 ? <EmptyState title="No agents yet" hint="Add agents and assign them properties to see how they perform." action={<Link to="/staff" className="text-sm font-semibold text-brand-600">Go to staff</Link>} /> : (
              <div className="overflow-x-auto rounded-2xl border border-line-soft bg-surface"><table className="min-w-full"><thead><tr><th className={th}>Agent</th><th className={th}>Properties</th><th className={th}>Tenants</th><th className={th}>Collection</th><th className={th}>Arrears</th><th className={th}>Avg days to pay</th></tr></thead>
                <tbody className="divide-y divide-line-soft">{rows.map(({ r, name, props, days }) => (<tr key={r.subjectId}><td className={`${td} font-semibold`}>{name}</td><td className={`${td} max-w-[14rem] truncate`} title={props.join(', ')}>{props.length ? props.join(', ') : 'None'}</td><td className={td}>{r.tenants}</td><td className={td}>{pct(r.collectionRate)}</td><td className={`${td} ${r.arrears > 0 ? 'text-red-600' : ''}`}>{KES(r.arrears)}</td><td className={td}>{days.toFixed(1)}</td></tr>))}</tbody></table></div>
            )}
          </section>
          {data.offices.length > 0 && (
            <section aria-label="Offices" className="space-y-2"><h2 className="text-base font-bold text-ink">Office comparison</h2>
              <div className="overflow-x-auto rounded-2xl border border-line-soft bg-surface"><table className="min-w-full"><thead><tr><th className={th}>Office</th><th className={th}>Properties</th><th className={th}>Tenants</th><th className={th}>Collected</th><th className={th}>Collection</th><th className={th}>Arrears</th><th className={th}>Profit</th></tr></thead>
                <tbody className="divide-y divide-line-soft">{rankRollups(data.offices, 'collected').map((r) => (<tr key={r.subjectId}><td className={`${td} font-semibold`}>{r.subjectId === 'HO' ? 'Head Office' : r.subjectId}</td><td className={td}>{r.properties}</td><td className={td}>{r.tenants}</td><td className={td}>{KES(r.collected)}</td><td className={td}>{pct(r.collectionRate)}</td><td className={td}>{KES(r.arrears)}</td><td className={td}>{KES(r.profit)}</td></tr>))}</tbody></table></div>
            </section>
          )}
        </>
      )}
    </div>
  );
};
export default AgentPerformance;
