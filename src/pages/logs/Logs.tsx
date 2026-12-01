// Logs: conflicts first (always opens there when you can see them), audit log second.
import React, { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CheckCircle2, ShieldAlert } from 'lucide-react';
import PageHeader from '../../components/ui/PageHeader';
import { EmptyState } from '../../components/ui/states';
import { useOpenConflicts } from '../shared/data';
import { usePermissions } from '../shared/ports';
import ConflictCard from './ConflictCard';
import AuditLog from './AuditLog';

const Logs: React.FC = () => {
  const { can } = usePermissions(); const [params] = useSearchParams(); const showC = can('conflict.view'); const showA = can('audit.view');
  const [tab, setTab] = useState<'conflicts' | 'audit'>(showC ? 'conflicts' : 'audit');
  const open = useOpenConflicts(showC); const focus = params.get('conflict');
  const tabs: Array<['conflicts' | 'audit', string]> = [...(showC ? ([['conflicts', `Conflicts${open.length ? ` (${open.length})` : ''}`]] as Array<['conflicts' | 'audit', string]>) : []), ...(showA ? ([['audit', 'Audit log']] as Array<['conflicts' | 'audit', string]>) : [])];
  return (
    <div className="space-y-4">
      <PageHeader title="Logs" subtitle={open.length ? `${open.length} conflict${open.length === 1 ? '' : 's'} need a decision` : 'Conflicts and audit trail'} icon={ShieldAlert} />
      {tabs.length > 1 && (
        <div role="tablist" aria-label="Logs" className="flex gap-1 rounded-xl bg-surface-sunken p-1">
          {tabs.map(([k, l]) => <button key={k} role="tab" type="button" aria-selected={tab === k} onClick={() => setTab(k)} className={`min-h-10 flex-1 rounded-lg px-3 text-sm font-semibold ${tab === k ? 'bg-surface text-ink shadow-sm' : 'text-ink-muted'} ${k === 'conflicts' && open.length ? 'text-red-600' : ''}`}>{l}</button>)}
        </div>
      )}
      {tab === 'conflicts' && showC && (
        open.length === 0
          ? <EmptyState icon={CheckCircle2} title="No open conflicts" hint="When two people record different payments for the same invoice and day, both are shown here until someone decides." />
          : <div className="space-y-4">{open.map((c) => <ConflictCard key={c.id} c={c} highlight={focus === c.id} onResolved={() => { /* the live subscription removes the card once it is resolved */ }} />)}</div>
      )}
      {tab === 'audit' && showA && <AuditLog />}
    </div>
  );
};
export default Logs;
