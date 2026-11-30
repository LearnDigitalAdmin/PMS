// Moves a property (with its tenants, invoices and payments) to another office. Owner only; agents on it are unassigned.
import React, { useState } from 'react';
import { officeAdmin, useSession } from '../shared/ports';
import { ConfirmDialog, Field, inputCls } from '../../components/ui/states';
import type { PropertyRow } from '../../services/analytics/rows.ts';

const MovePropertyModal: React.FC<{ property: PropertyRow; onClose: () => void; onMoved: () => void }> = ({ property, onClose, onMoved }) => {
  const { offices } = useSession(); const targets = [{ id: 'HO', name: 'Head Office' }, ...offices.map((o) => ({ id: o.id, name: o.name }))].filter((o) => o.id !== property.officeId);
  const [to, setTo] = useState(targets[0]?.id ?? ''); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const go = async () => { setBusy(true); setErr(null); try { await officeAdmin.moveProperty(property.id, to); onMoved(); } catch { setErr('Could not move the property. Please try again.'); setBusy(false); } };
  return (
    <ConfirmDialog open title={`Move ${property.name}`} danger confirmLabel="Move property" busy={busy} error={err} onConfirm={go} onCancel={onClose}
      body="Its tenants, invoices and payments move with it. Agents assigned to it are unassigned, and the move is recorded in the audit log.">
      <Field id="mv-to" label="Move to"><select id="mv-to" className={inputCls} value={to} onChange={(e) => setTo(e.target.value)}>{targets.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></Field>
    </ConfirmDialog>
  );
};
export default MovePropertyModal;
