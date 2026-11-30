// Person fields + the "already registered on Samuhia" flow (contract section 9): findExisting on blur of email / national id / phone.
// On a match the admin must tick "This is the same person" before the parent may call create with existingUid + confirmLinkExisting.
import React, { useRef, useState } from 'react';
import { memberService } from '../../pages/shared/ports';
import { Field, Inline, inputCls } from '../ui/states';
import type { ExistingMatch } from './memberErrors';

import type { LinkState, Person } from './personModel';

interface Props { value: Person; onChange: (p: Person) => void; onLink: (l: LinkState) => void; idPrefix: string; serverMatches?: ExistingMatch[]; disabled?: boolean }

const PersonForm: React.FC<Props> = ({ value, onChange, onLink, idPrefix, serverMatches, disabled }) => {
  const [found, setFound] = useState<ExistingMatch[]>([]); const [confirmed, setConfirmed] = useState(false); const [checking, setChecking] = useState(false);
  const last = useRef('');
  const matches = serverMatches?.length ? serverMatches : found;
  const match = matches[0];
  const blocked = match?.ownsPmsAccount ? 'owns-pms-account' : match?.memberOfRootId ? 'already-member-elsewhere' : undefined;

  const apply = (m: ExistingMatch | undefined, ok: boolean) => onLink(m ? { existingUid: m.uid, confirmLinkExisting: ok, blocked: m.ownsPmsAccount ? 'owns-pms-account' : m.memberOfRootId ? 'already-member-elsewhere' : undefined } : { confirmLinkExisting: false });

  const check = async () => {
    const q = { email: value.email.trim() || undefined, nationalId: value.nationalId.trim() || undefined, phone: value.phone.replace(/\s/g, '') || undefined };
    if (!q.email && !q.nationalId && !q.phone) return;
    const sig = JSON.stringify(q); if (sig === last.current) return; last.current = sig;
    setChecking(true);
    try {
      const r = (await memberService.findExisting(q)) as unknown as { matches: ExistingMatch[] };
      setFound(r.matches); setConfirmed(false); apply(r.matches[0], false);
    } catch { setFound([]); apply(undefined, false); } finally { setChecking(false); }
  };
  const set = (k: keyof Person) => (e: React.ChangeEvent<HTMLInputElement>) => onChange({ ...value, [k]: e.target.value });
  const id = (k: string) => `${idPrefix}-${k}`;

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id={id('name')} label="Full name"><input id={id('name')} className={inputCls} value={value.name} onChange={set('name')} disabled={disabled} autoComplete="name" /></Field>
        <Field id={id('nid')} label="National ID"><input id={id('nid')} className={inputCls} inputMode="numeric" value={value.nationalId} onChange={set('nationalId')} onBlur={check} disabled={disabled} /></Field>
        <Field id={id('phone')} label="Phone" hint="e.g. 0712345678"><input id={id('phone')} className={inputCls} inputMode="tel" value={value.phone} onChange={set('phone')} onBlur={check} disabled={disabled} autoComplete="tel" /></Field>
        <Field id={id('email')} label="Email"><input id={id('email')} className={inputCls} type="email" value={value.email} onChange={set('email')} onBlur={check} disabled={disabled} autoComplete="email" /></Field>
      </div>
      {checking && <p className="text-xs text-ink-subtle" role="status">Checking if this person is already registered…</p>}
      {match && (
        <div className="space-y-2" role="group" aria-label="Already registered on Samuhia">
          <Inline tone={blocked ? 'error' : 'warn'}>
            <p className="font-semibold">Already registered on Samuhia</p>
            <p className="mt-1">{match.nameMasked} · {match.phoneMasked} · {match.emailMasked}</p>
            {blocked === 'owns-pms-account' && <p className="mt-1">This person owns their own Plot Yangu account and cannot be added as a team member.</p>}
            {blocked === 'already-member-elsewhere' && <p className="mt-1">This person is already a team member on another account.</p>}
          </Inline>
          {!blocked && (
            <label className="flex items-start gap-2 text-sm text-ink">
              <input type="checkbox" className="mt-0.5 h-4 w-4" checked={confirmed} onChange={(e) => { setConfirmed(e.target.checked); apply(match, e.target.checked); }} disabled={disabled} />
              <span>This is the same person. Link their existing Samuhia account instead of creating a new one.</span>
            </label>
          )}
        </div>
      )}
    </div>
  );
};
export default PersonForm;
