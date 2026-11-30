import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Users } from 'lucide-react';
import PageHeader, { HeaderAction } from '../../components/ui/PageHeader';
import { EmptyState } from '../../components/ui/states';
import { useOfficeFilter } from '../../components/shell/officeFilterCtx';
import { usePermissions, useSession } from '../shared/ports';
import AddMemberForm from './AddMemberForm';
import MemberList from './MemberList';
import type { PmsRole } from '../../types/multiuser.ts';

const GROUPS: Array<[string, PmsRole[]]> = [['Managers and caretakers', ['manager', 'caretaker']], ['Office admins', ['office_admin']], ['Agents', ['agent']], ['Accountants', ['accountant']]];

/** Staff for owners and managers: every member in scope, grouped by role. */
const Staff: React.FC = () => {
  const { can, planCan } = usePermissions(); const { accountType, plan } = useSession(); const { officeId } = useOfficeFilter(); const [adding, setAdding] = useState(false); const [k, setK] = useState(0);
  const canAdd = (['manager', 'caretaker', 'accountant', 'office_admin', 'agent'] as const).some((r) => can('staff.add', { targetRole: r }));
  const locked = accountType === 'landlord' && !planCan('landlordStaff');
  return (
    <div className="space-y-5">
      <PageHeader title="Staff" subtitle="Your team and what they can do" icon={Users} actions={canAdd && !locked ? <HeaderAction icon={Plus} label="Add member" variant="primary" showLabel onClick={() => setAdding(true)} /> : undefined} />
      {locked ? <EmptyState title="Your plan has no team members" hint={`The ${plan} plan works for one person. Upgrade to add managers and caretakers.`} action={<Link to="/settings" className="rounded-xl bg-brand-600 px-4 py-2 text-sm font-semibold text-white">See plans</Link>} /> : (
        GROUPS.filter(([, r]) => r.some((x) => (x === 'office_admin' || x === 'agent' ? accountType === 'agency' : x === 'accountant' ? accountType === 'agency' || planCan('accountants') : true))).map(([title, roles]) => (
          <section key={title} aria-label={title} className="space-y-2"><h2 className="text-sm font-bold text-ink-muted">{title}</h2><MemberList roles={roles} officeId={officeId && officeId !== 'HO' ? officeId : undefined} refreshKey={k} canManage={canAdd} emptyHint={`No ${title.toLowerCase()} yet.`} /></section>
        ))
      )}
      {adding && <AddMemberForm onClose={() => setAdding(false)} onDone={() => { setAdding(false); setK((x) => x + 1); }} />}
    </div>
  );
};
export default Staff;
