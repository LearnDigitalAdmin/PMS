import React, { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { officeAdmin } from '../shared/ports';
import { btnGhost, btnPrimary, Field, Inline, inputCls, Modal } from '../../components/ui/states';

/** Converting a landlord account to an agency: the person must confirm they are the Head Office administrator. */
const ConvertToAgencyModal: React.FC<{ onClose: () => void; onDone: () => void }> = ({ onClose, onDone }) => {
  const [name, setName] = useState(''); const [ok, setOk] = useState(false); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const go = async () => { setBusy(true); setErr(null); try { await officeAdmin.convertToAgency({ confirmHeadOfficeAdmin: true, companyName: name.trim() }); onDone(); } catch { setErr('Could not convert the account. Please try again.'); setBusy(false); } };
  return (
    <Modal title="Convert to an agency account" onClose={onClose}>
      <p className="text-sm text-ink-muted">An agency account has a Head Office and can open branch offices with their own admins and agents. Your existing properties, tenants and money stay in the Head Office.</p>
      <Field id="cv-name" label="Agency name"><input id="cv-name" className={inputCls} value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <label className="flex items-start gap-2 text-sm text-ink"><input type="checkbox" className="mt-0.5 h-4 w-4" checked={ok} onChange={(e) => setOk(e.target.checked)} /><span>I confirm I am the Head Office administrator.</span></label>
      {err && <Inline tone="error">{err}</Inline>}
      <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button type="button" className={btnPrimary} disabled={!ok || name.trim().length < 2 || busy} onClick={go}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}Convert account</button></div>
    </Modal>
  );
};
export default ConvertToAgencyModal;
