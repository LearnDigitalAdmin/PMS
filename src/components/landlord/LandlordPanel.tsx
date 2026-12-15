import React, { useCallback, useEffect, useState } from 'react';
import { X } from 'lucide-react';
import LandlordForm from './LandlordForm';
import { emptyLandlord, landlordApi, type LandlordDraft, type LandlordRecord } from '../../services/landlord/landlordApi';

const kes = (m: number) => `KES ${(m / 100).toLocaleString('en-KE')}`;

/** Landlord & agreement for one property: status, agreement link, deductions, remittance (legacy), update details. */
const LandlordPanel: React.FC<{ propertyId: string | number; propertyName: string; officeId?: string; brand?: Record<string, unknown>; onClose: () => void }> = ({ propertyId, propertyName, officeId, brand, onClose }) => {
  const [rec, setRec] = useState<LandlordRecord | null | undefined>(undefined);
  const [draft, setDraft] = useState<LandlordDraft>(emptyLandlord());
  const [edit, setEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [dl, setDl] = useState<{ label: string; amount: number; flag: 'agency_fee' | 'third_party' }>({ label: '', amount: 0, flag: 'third_party' });
  const [internal, setInternal] = useState(false);
  useEffect(() => { void landlordApi.caps().then(setInternal); }, []);
  const [owed, setOwed] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await landlordApi.get(propertyId); setRec(r); setEdit(false);
      if (r.mode === 'legacy') landlordApi.owed(propertyId).then((o) => setOwed(o.owedMinor)).catch(() => undefined);
    } catch { setRec(null); setEdit(true); }
  }, [propertyId]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (rec) setDraft({ ...emptyLandlord(rec.commissionPct), name: rec.landlord.name, phone: rec.landlord.phone, email: rec.landlord.email || '', idNo: rec.landlord.idNo || '', kraPin: rec.landlord.kraPin || '', address: rec.landlord.address || '', mode: rec.mode, commissionPct: rec.commissionPct, termMonths: rec.termMonths, noticeDays: rec.noticeDays, collectByDay: rec.settlement.collectByDay, settleKind: (rec.settlement as { cycle?: unknown }).cycle ? 'cycle' : rec.settlement.settleOnDay ? 'on' : 'within', settleWithinDays: rec.settlement.settleWithinDays ?? 3, settleOnDay: rec.settlement.settleOnDay ?? 10, notifyPhones: rec.notifyPhones.join(', '), notifyEmails: (rec.notifyEmails || []).join(', '), feeTenantPct: rec.feeSplit?.tenantPct ?? 0 });
  }, [rec]);

  const run = async (f: () => Promise<unknown>, ok: string) => { setBusy(true); setMsg(''); try { await f(); setMsg(ok); await load(); } catch (e) { setMsg((e as Error).message || 'Failed'); } finally { setBusy(false); } };
  const open = (rec?.deductions || []).filter((d) => d.status === 'open');

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-3" onClick={onClose}>
      <div className="bg-white rounded-2xl w-full max-w-2xl max-h-[92vh] overflow-y-auto p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex justify-between items-center mb-3"><h2 className="font-semibold text-ink">Landlord &amp; agreement · {propertyName}</h2><button onClick={onClose}><X size={18} /></button></div>
        {rec === undefined && <p className="text-sm text-ink-subtle">Loading…</p>}
        {rec && !edit && (
          <div className="space-y-3 text-sm">
            <div><b>{rec.landlord.name}</b> · {rec.landlord.email} · {rec.landlord.phone} · payout {rec.payout.label} {rec.payout.accountNumber}</div>
            <div>{rec.mode === 'direct' ? 'Direct pay (split to landlord)' : 'Agency collects, then pays landlord'} · commission {rec.commissionPct}% · agreement v{rec.version}</div>
            {rec.link && <div className="flex gap-3"><a className="text-blue-600 underline" href={rec.link} target="_blank" rel="noreferrer">View agreement</a><a className="text-blue-600 underline" href={`${rec.link}?dl=1`}>Download PDF</a></div>}
            <div>
              <div className="font-medium mb-1">Deductions</div>
              {open.length === 0 && <div className="text-ink-subtle">None open.</div>}
              {open.map((d) => (<div key={d.id} className="flex justify-between py-1 border-b border-line"><span>{d.label} <em className="text-xs text-ink-subtle">({d.flag === 'agency_fee' ? 'our fee' : 'third-party'})</em></span><span>{kes(d.remainingMinor)} of {kes(d.totalMinor)} <button className="text-red-600 ml-2" disabled={busy} onClick={() => run(() => landlordApi.cancelDeduction(propertyId, d.id), 'Cancelled')}>cancel</button></span></div>))}
              <div className="flex gap-2 mt-2"><input className="flex-1 px-3 py-2 border border-line rounded-xl" placeholder="Reason" value={dl.label} onChange={(e) => setDl({ ...dl, label: e.target.value })} /><select className="px-2 border border-line rounded-xl" value={dl.flag} onChange={(e) => setDl({ ...dl, flag: e.target.value as 'agency_fee' | 'third_party' })}><option value="third_party">Third-party</option><option value="agency_fee">Our fee</option></select><input className="w-28 px-3 py-2 border border-line rounded-xl" type="number" placeholder="KES" value={dl.amount || ''} onChange={(e) => setDl({ ...dl, amount: Number(e.target.value) })} /><button className="px-3 rounded-xl bg-blue-600 text-white" disabled={busy || !dl.label || dl.amount <= 0} onClick={() => run(async () => { await landlordApi.addDeduction(propertyId, dl.label, dl.amount, dl.flag); setDl({ label: '', amount: 0, flag: 'third_party' }); }, 'Added; landlord notified')}>Add</button></div>
            </div>
            {rec.mode === 'legacy' && internal && (<div className="flex items-center justify-between"><span>Owed to landlord: <b>{owed == null ? '…' : kes(owed)}</b></span><button className="px-3 py-2 rounded-xl bg-green-600 text-white" disabled={busy || !owed} onClick={() => run(() => landlordApi.payout(propertyId), 'Remitted')}>Pay landlord now</button></div>)}
            <div className="flex gap-4"><button className="text-blue-600" onClick={() => setEdit(true)}>Update details / regenerate agreement</button><button className="text-blue-600" disabled={busy} onClick={() => run(() => landlordApi.resend(propertyId), 'Agreement re-sent by SMS and email')}>Resend agreement</button></div>
          </div>
        )}
        {edit && (
          <div className="space-y-3">
            {rec && <p className="text-xs text-ink-subtle">Leave the payout account blank to keep the current one. Saving regenerates the agreement (new version) and re-sends it by SMS and email.</p>}
            <LandlordForm value={draft} onChange={setDraft} hideDeductions internal={internal} />
            <button className="w-full py-2.5 rounded-xl bg-blue-600 text-white disabled:opacity-50" disabled={busy || !draft.name || !draft.email.includes('@') || (!rec && !draft.payout.accountNumber)} onClick={() => run(() => landlordApi.save(propertyId, { propertyName, officeId, draft, brand }), 'Saved. Agreement generated and sent.')}>{busy ? 'Working…' : 'Save and generate agreement'}</button>
          </div>
        )}
        {msg && <p className="mt-3 text-sm text-ink-soft">{msg}</p>}
      </div>
    </div>
  );
};
export default LandlordPanel;
