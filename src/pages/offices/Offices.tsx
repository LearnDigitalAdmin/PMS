import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Building2, Plus } from 'lucide-react';
import PageHeader, { HeaderAction } from '../../components/ui/PageHeader';
import { EmptyState, ErrorState, SkeletonList, Chip } from '../../components/ui/states';
import { api, KES, pct, thisMonth, useAsync } from '../shared/data';
import { usePermissions, useSession } from '../shared/ports';
import { PLAN_MATRIX } from '../../types/multiuser.ts';
import OfficeWizard, { LimitMeter } from './OfficeWizard';

const Offices: React.FC = () => {
  const { can, planCan } = usePermissions(); const { offices, plan } = useSession(); const [wizard, setWizard] = useState(false);
  const { data, loading, error, reload } = useAsync(async () => {
    const [roll, members] = await Promise.all([api.rollups(thisMonth(), 'office'), api.members()]);
    return { roll, agents: members.filter((m) => m.role === 'agent' && m.status !== 'removed') };
  }, [offices.length]);
  const limit = PLAN_MATRIX[plan].offices; const used = offices.length;
  if (!planCan('offices')) return <EmptyState title="Offices are not on your plan" hint="Upgrade to an agency plan to run branch offices with their own admins and agents." />;
  const rows = [{ id: 'HO', name: 'Head Office', code: 'HO' }, ...offices.map((o) => ({ id: o.id, name: o.name, code: o.code }))];
  return (
    <div className="space-y-4">
      <PageHeader title="Offices" subtitle={`${used} of ${limit} offices used`} icon={Building2} actions={can('office.manage') ? <HeaderAction icon={Plus} label="New office" variant="primary" showLabel onClick={() => setWizard(true)} /> : undefined} />
      <LimitMeter used={used} limit={limit} noun={limit === 1 ? 'office' : 'offices'} />
      {loading && !data ? <SkeletonList rows={3} /> : error ? <ErrorState message={error} onRetry={reload} /> : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {rows.map((o) => {
            const r = data?.roll.find((x) => x.subjectId === o.id); const agents = data?.agents.filter((a) => a.officeId === o.id).length ?? 0;
            const body = (
              <>
                <div className="flex items-center justify-between gap-2"><p className="truncate font-bold text-ink">{o.name}</p><Chip tone="muted">{o.code}</Chip></div>
                {r ? (
                  <dl className="mt-3 grid grid-cols-3 gap-2 text-xs">
                    {([['Properties', r.properties], ['Tenants', r.tenants], ['Agents', agents], ['Collected', KES(r.collected)], ['Arrears', KES(r.arrears)], ['Collection', pct(r.collectionRate)], ['Profit', KES(r.profit)], ['Open conflicts', r.openConflicts]] as const).map(([l, v]) => (
                      <div key={l}><dt className="text-ink-subtle">{l}</dt><dd className={`truncate text-sm font-semibold tabular-nums ${l === 'Open conflicts' && Number(v) > 0 ? 'text-red-600' : 'text-ink'}`}>{v}</dd></div>
                    ))}
                  </dl>
                ) : <p className="mt-3 text-sm text-ink-muted">No figures yet.</p>}
              </>
            );
            return <li key={o.id}>{o.id === 'HO' ? <div className="rounded-2xl border border-line-soft bg-surface p-4">{body}</div> : <Link to={`/offices/${o.id}`} className="block rounded-2xl border border-line-soft bg-surface p-4 hover:bg-surface-sunken focus:outline-none focus:ring-2 focus:ring-brand-500">{body}</Link>}</li>;
          })}
        </ul>
      )}
      {wizard && <OfficeWizard used={used} limit={limit} onClose={() => setWizard(false)} onDone={() => { setWizard(false); reload(); }} />}
    </div>
  );
};
export default Offices;
