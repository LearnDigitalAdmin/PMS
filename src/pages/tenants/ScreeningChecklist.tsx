import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { tenantService } from '../shared/ports';
import { btnPrimary, Field, Inline, inputCls } from '../../components/ui/states';
import type { Screening } from '../../services/analytics/rows.ts';

const ITEMS: Array<[keyof Omit<Screening, 'notes'>, string]> = [['idVerified', 'ID verified'], ['phoneVerified', 'Phone verified'], ['depositPaid', 'Deposit paid'], ['contractSigned', 'Contract signed'], ['referenceChecked', 'Reference checked']];
const EMPTY: Screening = { idVerified: false, phoneVerified: false, depositPaid: false, contractSigned: false, referenceChecked: false };

/** Screening checklist stored on the tenant doc. Editable only when `canEdit`. */
const ScreeningChecklist: React.FC<{ tenantId: number; value?: Screening; canEdit: boolean; onSaved: () => void }> = ({ tenantId, value, canEdit, onSaved }) => {
  const [s, setS] = useState<Screening>(value ?? EMPTY); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  useEffect(() => setS(value ?? EMPTY), [value]);
  const done = ITEMS.filter(([k]) => s[k]).length;
  const save = async () => { setBusy(true); setErr(null); try { await tenantService.setScreening(tenantId, s); onSaved(); } catch { setErr('Could not save the checklist. Please try again.'); } finally { setBusy(false); } };
  return (
    <div className="space-y-3">
      <p className="text-xs text-ink-subtle">{done} of {ITEMS.length} checks done</p>
      <ul className="space-y-1">
        {ITEMS.map(([k, label]) => (
          <li key={k}><label className="flex min-h-10 items-center gap-2 text-sm text-ink">
            <input type="checkbox" className="h-4 w-4" checked={s[k]} disabled={!canEdit || busy} onChange={(e) => setS({ ...s, [k]: e.target.checked })} />{label}
          </label></li>
        ))}
      </ul>
      <Field id="screening-notes" label="Notes"><textarea id="screening-notes" rows={2} className={inputCls} value={s.notes ?? ''} disabled={!canEdit || busy} onChange={(e) => setS({ ...s, notes: e.target.value })} /></Field>
      {err && <Inline tone="error">{err}</Inline>}
      {canEdit && <button type="button" className={btnPrimary} onClick={save} disabled={busy}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}Save checklist</button>}
    </div>
  );
};
export default ScreeningChecklist;
