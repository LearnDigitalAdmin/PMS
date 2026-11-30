// Chooses the dashboard from capabilities. Single-user landlords keep today's dashboard, with an attention strip when they have a team.
import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Building2 } from 'lucide-react';
import { api, useAsync, useOpenConflicts } from '../shared/data';
import { usePermissions, useSession } from '../shared/ports';
import { btnPrimary } from '../../components/ui/states';
import AgencyDashboard from './AgencyDashboard';
import AgentDashboard from './AgentDashboard';
import ConvertToAgencyModal from '../offices/ConvertToAgencyModal';

const AttentionStrip: React.FC = () => {
  const { can } = usePermissions(); const conflicts = useOpenConflicts(can('conflict.view'));
  const { data } = useAsync(async () => ({ pending: can('payment.approve') ? (await api.payments({ status: 'pending_approval' })).length : 0, moves: can('tenant.confirmMoveOut') ? (await api.moveOuts('pending')).length : 0 }), []);
  const items = [[conflicts.length, 'payment conflicts', '/logs'], [data?.pending ?? 0, 'payments to approve', '/payments?tab=approvals'], [data?.moves ?? 0, 'move-out requests', '/move-outs']] as const;
  const shown = items.filter(([n]) => n > 0); if (shown.length === 0) return null;
  return (<div className="mb-4 flex flex-wrap gap-2" role="region" aria-label="Needs your attention">{shown.map(([n, l, to]) => <Link key={l} to={to} className="rounded-full border border-amber-300 bg-amber-50 px-3 py-1.5 text-sm font-semibold text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">{n} {l}</Link>)}</div>);
};

const RoleDashboard: React.FC<{ userData: unknown; // eslint-disable-next-line @typescript-eslint/no-explicit-any
  LegacyDashboard: React.ComponentType<{ userData: any }> }> = ({ userData, LegacyDashboard }) => {
  const { can, planCan } = usePermissions(); const { accountType } = useSession(); const [convert, setConvert] = useState(false);
  if (can('payment.viewMini')) return <AgentDashboard />;
  if (accountType === 'agency' || !can('billing.manage')) return <AgencyDashboard />;
  return (
    <>
      <AttentionStrip />
      {planCan('agency') && can('office.manage') && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line-soft bg-surface p-4">
          <div className="flex min-w-0 items-center gap-3"><Building2 className="h-6 w-6 shrink-0 text-brand-600" aria-hidden="true" /><p className="text-sm text-ink-muted"><span className="font-semibold text-ink">Run branch offices?</span> Convert to an agency account to add offices, admins and agents.</p></div>
          <button type="button" className={btnPrimary} onClick={() => setConvert(true)}>Convert to agency</button>
        </div>
      )}
      <LegacyDashboard userData={userData} />
      {convert && <ConvertToAgencyModal onClose={() => setConvert(false)} onDone={() => setConvert(false)} />}
    </>
  );
};
export default RoleDashboard;
