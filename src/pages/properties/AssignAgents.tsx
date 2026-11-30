// Assign / unassign agents (and caretakers) to one property via memberService.assignProperties.
import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { memberService } from '../shared/ports';
import { api, useAsync } from '../shared/data';
import { btnGhost, btnPrimary, EmptyState, Inline, Modal, SkeletonList } from '../../components/ui/states';
import type { PropertyRow } from '../../services/analytics/rows.ts';

const AssignAgents: React.FC<{ property: PropertyRow; onClose: () => void; onSaved: () => void }> = ({ property, onClose, onSaved }) => {
  const { data, loading } = useAsync(async () => (await api.members()).filter((m) => (m.role === 'agent' || m.role === 'caretaker') && m.status === 'active' && m.scope === 'assigned' && m.officeId === property.officeId), [property.id]);
  const [sel, setSel] = useState<string[]>(property.assignedAgentUids); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  useEffect(() => setSel(property.assignedAgentUids), [property]);
  const save = async () => {
    setBusy(true); setErr(null);
    try {
      for (const uid of sel.filter((u) => !property.assignedAgentUids.includes(u))) await memberService.assignProperties(uid, [property.id], 'add');
      for (const uid of property.assignedAgentUids.filter((u) => !sel.includes(u))) await memberService.assignProperties(uid, [property.id], 'remove');
      onSaved();
    } catch { setErr('Could not save the assignments. Please try again.'); setBusy(false); }
  };
  return (
    <Modal title={`Assign people to ${property.name}`} onClose={onClose}>
      {loading && !data ? <SkeletonList rows={2} /> : !data || data.length === 0 ? <EmptyState title="No one to assign" hint="Add an agent or caretaker for this property's office first." /> : (
        <ul className="space-y-1">{data.map((m) => (<li key={m.uid}><label className="flex min-h-10 items-center gap-2 text-sm text-ink"><input type="checkbox" className="h-4 w-4" checked={sel.includes(m.uid)} onChange={(e) => setSel(e.target.checked ? [...sel, m.uid] : sel.filter((u) => u !== m.uid))} />{m.name} <span className="text-ink-subtle">({m.role})</span></label></li>))}</ul>
      )}
      {err && <Inline tone="error">{err}</Inline>}
      <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button type="button" className={btnPrimary} disabled={busy} onClick={save}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}Save</button></div>
    </Modal>
  );
};
export default AssignAgents;
