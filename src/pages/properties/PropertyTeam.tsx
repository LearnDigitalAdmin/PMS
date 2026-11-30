// "Assigned to" chips with assign / move actions, shown on a property's overview tab when the account has a team.
import React, { useState } from 'react';
import { Chip } from '../../components/ui/states';
import { api, useAsync } from '../shared/data';
import { usePermissions, useSession } from '../shared/ports';
import AssignAgents from './AssignAgents';
import MovePropertyModal from './MovePropertyModal';

const PropertyTeam: React.FC<{ propertyId: number }> = ({ propertyId }) => {
  const { can } = usePermissions(); const { accountType, offices } = useSession(); const [dlg, setDlg] = useState<null | 'assign' | 'move'>(null);
  const { data, reload } = useAsync(async () => {
    const [props, members] = await Promise.all([api.properties(), api.members()]); return { p: props.find((x) => x.id === propertyId) ?? null, members };
  }, [propertyId]);
  const p = data?.p; if (!p) return null;
  const ctx = { officeId: p.officeId, propertyId };
  const canAssign = can('property.assignAgents', ctx); const canMove = can('property.move') && accountType === 'agency' && offices.length > 0;
  const people = data!.members.filter((m) => p.assignedAgentUids.includes(m.uid));
  if (!canAssign && !canMove && people.length === 0) return null;
  const link = 'text-xs font-semibold text-brand-600 hover:underline';
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-line-soft bg-surface p-3 text-sm" aria-label="Assigned to">
      <span className="text-xs font-semibold text-ink-subtle">Assigned to</span>
      {people.length === 0 ? <span className="text-xs text-ink-muted">no one yet</span> : people.map((m) => <Chip key={m.uid} tone="brand">{m.name}</Chip>)}
      {p.officeId !== 'HO' && <Chip>{offices.find((o) => o.id === p.officeId)?.name ?? p.officeId}</Chip>}
      <span className="ml-auto flex gap-3">{canAssign && <button type="button" className={link} onClick={() => setDlg('assign')}>Assign</button>}{canMove && <button type="button" className={link} onClick={() => setDlg('move')}>Move to another office</button>}</span>
      {dlg === 'assign' && <AssignAgents property={p} onClose={() => setDlg(null)} onSaved={() => { setDlg(null); reload(); }} />}
      {dlg === 'move' && <MovePropertyModal property={p} onClose={() => setDlg(null)} onMoved={() => { setDlg(null); reload(); }} />}
    </div>
  );
};
export default PropertyTeam;
