// Add a team member. Flow: findExisting on blur (PersonForm) -> "same person" confirmation -> create with existingUid + confirmLinkExisting.
import React, { useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { memberService, usePermissions, useSession } from '../shared/ports';
import { api, useAsync } from '../shared/data';
import PersonForm from '../../components/people/PersonForm';
import { emptyPerson, personValid, type LinkState } from '../../components/people/personModel';
import { memberError, type ExistingMatch } from '../../components/people/memberErrors';
import { btnGhost, btnPrimary, Field, Inline, inputCls, Modal } from '../../components/ui/states';
import type { PmsRole, ScopeMode } from '../../types/multiuser.ts';

type Role = Exclude<PmsRole, 'owner'>;
import { ROLE_LABEL } from './roles';
const SCOPES: Record<Role, ScopeMode[]> = { agent: ['assigned', 'office'], caretaker: ['assigned'], office_admin: ['office'], manager: ['account'], accountant: ['account'] };
const SCOPE_LABEL: Record<ScopeMode, string> = { assigned: 'Only assigned properties', office: 'Whole office', account: 'Whole account' };

const AddMemberForm: React.FC<{ roles?: Role[]; fixedOfficeId?: string; onClose: () => void; onDone: () => void }> = ({ roles, fixedOfficeId, onClose, onDone }) => {
  const { can } = usePermissions(); const { offices, me } = useSession();
  const allowed = useMemo(() => (Object.keys(ROLE_LABEL) as Role[]).filter((r) => (!roles || roles.includes(r)) && can('staff.add', { targetRole: r })), [roles, can]);
  const [role, setRole] = useState<Role>(allowed[0]); const [person, setPerson] = useState(emptyPerson()); const [link, setLink] = useState<LinkState>({ confirmLinkExisting: false });
  const [officeId, setOfficeId] = useState(fixedOfficeId ?? (role === 'agent' || role === 'office_admin' ? (offices[0]?.id ?? me.officeId) : 'HO'));
  const [scope, setScope] = useState<ScopeMode>(SCOPES[role][0]); const [props, setProps] = useState<number[]>([]);
  const [amount, setAmount] = useState(''); const [payDay, setPayDay] = useState('28'); const [costCentre, setCostCentre] = useState<'office' | 'ho'>('office');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null); const [matches, setMatches] = useState<ExistingMatch[]>([]);
  const properties = useAsync(() => api.properties(), []);
  const officeRole = role === 'agent' || role === 'office_admin';
  const effOffice = fixedOfficeId ?? (officeRole ? officeId : 'HO');
  const myProps = (properties.data ?? []).filter((p) => officeRole ? p.officeId === effOffice : true);

  const changeRole = (r: Role) => { setRole(r); setScope(SCOPES[r][0]); setProps([]); if (!fixedOfficeId) setOfficeId(r === 'agent' || r === 'office_admin' ? (offices[0]?.id ?? me.officeId) : 'HO'); };
  const linkOk = !link.existingUid || (link.confirmLinkExisting && !link.blocked);
  const salaryOk = amount === '' || (Number(amount) > 0 && Number(payDay) >= 1 && Number(payDay) <= 28);
  const valid = personValid(person) && linkOk && !link.blocked && salaryOk && (!officeRole || !!effOffice) && (role !== 'office_admin' || amount !== '' || true);

  const submit = async () => {
    setBusy(true); setErr(null);
    try {
      await memberService.create({
        role, officeId: effOffice, person: { ...person, phone: person.phone.replace(/\s/g, '') }, scope, assignedPropertyIds: scope === 'assigned' ? props : undefined,
        pay: amount ? { amount: Number(amount), payDay: Number(payDay), costCentre, startDate: new Date().toISOString().slice(0, 10) } : undefined,
        existingUid: link.existingUid, confirmLinkExisting: link.confirmLinkExisting, invite: 'sms',
      });
      onDone();
    } catch (e) { const m = memberError(e); setErr(m.message); if (m.matches) setMatches(m.matches); } finally { setBusy(false); }
  };

  if (allowed.length === 0) return <Modal title="Add team member" onClose={onClose}><Inline tone="info">You are not allowed to add team members.</Inline></Modal>;
  return (
    <Modal title="Add team member" onClose={onClose} wide>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="am-role" label="Role"><select id="am-role" className={inputCls} value={role} onChange={(e) => changeRole(e.target.value as Role)}>{allowed.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></Field>
        {officeRole && !fixedOfficeId && (
          <Field id="am-office" label="Office"><select id="am-office" className={inputCls} value={officeId} onChange={(e) => setOfficeId(e.target.value)}>{offices.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></Field>
        )}
        {SCOPES[role].length > 1 && <Field id="am-scope" label="Access"><select id="am-scope" className={inputCls} value={scope} onChange={(e) => setScope(e.target.value as ScopeMode)}>{SCOPES[role].map((s) => <option key={s} value={s}>{SCOPE_LABEL[s]}</option>)}</select></Field>}
      </div>
      <PersonForm idPrefix="am" value={person} onChange={setPerson} onLink={setLink} serverMatches={matches} disabled={busy} />
      {scope === 'assigned' && (
        <fieldset className="space-y-1"><legend className="text-xs font-semibold text-ink-muted">Assigned properties</legend>
          {myProps.length === 0 ? <p className="text-sm text-ink-muted">No properties to assign yet. You can assign them later.</p> : myProps.map((p) => (
            <label key={p.id} className="flex min-h-9 items-center gap-2 text-sm text-ink"><input type="checkbox" className="h-4 w-4" checked={props.includes(p.id)} onChange={(e) => setProps(e.target.checked ? [...props, p.id] : props.filter((x) => x !== p.id))} />{p.name}</label>
          ))}
        </fieldset>
      )}
      {can('staffPay.edit') || can('staffPay.view') ? (
        <fieldset className="grid gap-3 sm:grid-cols-3"><legend className="mb-1 text-xs font-semibold text-ink-muted">Salary (optional, private)</legend>
          <Field id="am-amt" label="Monthly amount (KES)"><input id="am-amt" className={inputCls} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} /></Field>
          <Field id="am-day" label="Pay day (1-28)"><input id="am-day" className={inputCls} inputMode="numeric" value={payDay} onChange={(e) => setPayDay(e.target.value.replace(/\D/g, ''))} /></Field>
          <Field id="am-cc" label="Cost centre"><select id="am-cc" className={inputCls} value={costCentre} onChange={(e) => setCostCentre(e.target.value as 'office' | 'ho')}><option value="office">Office</option><option value="ho">Head Office</option></select></Field>
        </fieldset>
      ) : null}
      {err && <Inline tone="error">{err}</Inline>}
      <div className="flex justify-end gap-2"><button type="button" className={btnGhost} onClick={onClose}>Cancel</button><button type="button" className={btnPrimary} disabled={!valid || busy} onClick={submit}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}Add member</button></div>
    </Modal>
  );
};
export default AddMemberForm;
