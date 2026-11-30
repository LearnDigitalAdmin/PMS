// Create-office wizard: 1 name and code, 2 REQUIRED admin (with the "already registered" flow), 3 review. Shows the plan-limit meter.
import React, { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { officeService } from '../shared/ports';
import PersonForm from '../../components/people/PersonForm';
import { emptyPerson, personValid, type LinkState } from '../../components/people/personModel';
import { memberError, type ExistingMatch } from '../../components/people/memberErrors';
import { btnGhost, btnPrimary, Field, Inline, inputCls, Modal } from '../../components/ui/states';

export const LimitMeter: React.FC<{ used: number; limit: number; noun: string }> = ({ used, limit, noun }) => (
  <div aria-label={`${used} of ${limit} ${noun} used`}>
    <p className="text-xs font-semibold text-ink-muted">{used} of {limit} {noun} used</p>
    <div className="mt-1 h-2 overflow-hidden rounded-full bg-surface-sunken"><div className={`h-full ${used >= limit ? 'bg-red-500' : 'bg-brand-600'}`} style={{ width: `${limit ? Math.min(100, (used / limit) * 100) : 100}%` }} /></div>
  </div>
);

const OfficeWizard: React.FC<{ used: number; limit: number; onClose: () => void; onDone: () => void }> = ({ used, limit, onClose, onDone }) => {
  const [step, setStep] = useState(1); const [name, setName] = useState(''); const [code, setCode] = useState('');
  const [person, setPerson] = useState(emptyPerson()); const [link, setLink] = useState<LinkState>({ confirmLinkExisting: false }); const [matches, setMatches] = useState<ExistingMatch[]>([]);
  const [amount, setAmount] = useState(''); const [payDay, setPayDay] = useState('28');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const full = used >= limit; const codeOk = /^[A-Z]{2,4}$/.test(code); const step1 = name.trim().length >= 2 && codeOk;
  const linkOk = !link.existingUid || (link.confirmLinkExisting && !link.blocked);
  const step2 = personValid(person) && linkOk && !link.blocked;
  const submit = async () => {
    setBusy(true); setErr(null);
    try {
      await officeService.create({ name: name.trim(), code, admin: { person: { ...person, phone: person.phone.replace(/\s/g, '') }, existingUid: link.existingUid, confirmLinkExisting: link.confirmLinkExisting,
        pay: { amount: Number(amount) || 0, payDay: Number(payDay) || 28, costCentre: 'office', startDate: new Date().toISOString().slice(0, 10) } } });
      onDone();
    } catch (e) { const m = memberError(e); setErr(m.message); if (m.matches) { setMatches(m.matches); setStep(2); } setBusy(false); }
  };
  return (
    <Modal title={`New office · step ${step} of 3`} onClose={onClose} wide>
      <LimitMeter used={used} limit={limit} noun={limit === 1 ? 'office' : 'offices'} />
      {full && <Inline tone="warn">Your plan allows {limit} office{limit === 1 ? '' : 's'}. Upgrade the plan to open another.</Inline>}
      {step === 1 && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="of-name" label="Office name"><input id="of-name" className={inputCls} value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field id="of-code" label="Code" hint="2-4 letters, used in invoice numbers" error={code && !codeOk ? 'Use 2 to 4 capital letters' : undefined}><input id="of-code" className={inputCls} value={code} maxLength={4} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))} /></Field>
        </div>
      )}
      {step === 2 && (
        <div className="space-y-3">
          <p className="text-sm text-ink-muted">Every office needs an administrator. They run the office day to day.</p>
          <PersonForm idPrefix="ow" value={person} onChange={setPerson} onLink={setLink} serverMatches={matches} disabled={busy} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="ow-amt" label="Monthly salary (KES, optional)"><input id="ow-amt" className={inputCls} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} /></Field>
            <Field id="ow-day" label="Pay day (1-28)"><input id="ow-day" className={inputCls} inputMode="numeric" value={payDay} onChange={(e) => setPayDay(e.target.value.replace(/\D/g, ''))} /></Field>
          </div>
        </div>
      )}
      {step === 3 && (
        <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-ink-subtle">Office</dt><dd className="text-ink">{name} ({code})</dd><dt className="text-ink-subtle">Administrator</dt><dd className="text-ink">{person.name}{link.existingUid ? ' (existing Samuhia account)' : ''}</dd>
          <dt className="text-ink-subtle">Contact</dt><dd className="text-ink">{person.phone} · {person.email}</dd>
        </dl>
      )}
      {err && <Inline tone="error">{err}</Inline>}
      <div className="flex justify-between gap-2">
        <button type="button" className={btnGhost} onClick={() => (step === 1 ? onClose() : setStep(step - 1))} disabled={busy}>{step === 1 ? 'Cancel' : 'Back'}</button>
        {step < 3 ? <button type="button" className={btnPrimary} disabled={full || (step === 1 ? !step1 : !step2)} onClick={() => setStep(step + 1)}>Next</button>
          : <button type="button" className={btnPrimary} disabled={busy || full} onClick={submit}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}Create office</button>}
      </div>
    </Modal>
  );
};
export default OfficeWizard;
