// Office admin's module: the agents of their own office (also embedded in the office detail page for HO).
import React, { useState } from 'react';
import { Plus, UserCog } from 'lucide-react';
import PageHeader, { HeaderAction } from '../../components/ui/PageHeader';
import { usePermissions, useSession } from '../shared/ports';
import AddMemberForm from './AddMemberForm';
import MemberList from './MemberList';

export const AgentsPanel: React.FC<{ officeId: string }> = ({ officeId }) => {
  const { can } = usePermissions(); const [adding, setAdding] = useState(false); const [k, setK] = useState(0);
  return (
    <div className="space-y-3">
      {can('staff.add', { targetRole: 'agent', officeId }) && <div className="flex justify-end"><HeaderAction icon={Plus} label="Add agent" variant="primary" showLabel onClick={() => setAdding(true)} /></div>}
      <MemberList roles={['agent']} officeId={officeId} refreshKey={k} emptyHint="Add your first agent, then assign them properties." canManage={can('staff.add', { targetRole: 'agent', officeId })} />
      {adding && <AddMemberForm roles={['agent']} fixedOfficeId={officeId} onClose={() => setAdding(false)} onDone={() => { setAdding(false); setK((x) => x + 1); }} />}
    </div>
  );
};

const MyAgents: React.FC = () => {
  const { me } = useSession();
  return (<div className="space-y-4"><PageHeader title="My Agents" subtitle="Agents in your office" icon={UserCog} /><AgentsPanel officeId={me.officeId} /></div>);
};
export default MyAgents;
