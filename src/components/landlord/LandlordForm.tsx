import React, { useEffect, useState } from 'react';
import type { LandlordDraft } from '../../services/landlord/landlordApi';
import { AgentService } from '../../pages/payments/Firebase';

const inp = 'w-full px-3 py-2 border border-line rounded-xl text-sm';
const Field: React.FC<{ label: string; children: React.ReactNode; hint?: string }> = ({ label, children, hint }) => (
  <label className="block"><span className="block text-xs font-medium text-ink-soft mb-1">{label}</span>{children}{hint && <span className="block text-[11px] text-ink-subtle mt-1">{hint}</span>}</label>
);

/** Landlord details + payout account + agreement terms. Controlled; used in Add Property and in the landlord panel. */
const LandlordForm: React.FC<{ value: LandlordDraft; onChange: (v: LandlordDraft) => void; hideDeductions?: boolean; hidePhone?: boolean; hideCommission?: boolean; internal?: boolean }> = ({ value: v, onChange, hideDeductions, hidePhone, hideCommission, internal }) => {
  const set = (p: Partial<LandlordDraft>) => onChange({ ...v, ...p });
  const [banks, setBanks] = useState<{ name: string; code: string }[]>([]);
  useEffect(() => { if (v.payout.channel === 'bank' && !banks.length) AgentService.listKenyaBanks().then((l) => setBanks(l.filter((b, i, a) => a.findIndex((x) => x.code === b.code) === i))).catch(() => undefined); }, [v.payout.channel, banks.length]);
  const num = (s: string) => (s === '' ? 0 : Number(s));
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <Field label="Landlord full name"><input className={inp} value={v.name} onChange={(e) => set({ name: e.target.value })} /></Field>
        {!hidePhone && <Field label="Landlord phone (optional: Safaricom or +international)"><input className={inp} inputMode="tel" value={v.phone} onChange={(e) => set({ phone: e.target.value })} placeholder="0712 345 678" /></Field>}
        <Field label="ID / Passport no."><input className={inp} value={v.idNo} onChange={(e) => set({ idNo: e.target.value })} /></Field>
        <Field label="KRA PIN (optional)"><input className={inp} value={v.kraPin} onChange={(e) => set({ kraPin: e.target.value.toUpperCase() })} /></Field>
        <Field label="Landlord email (required)" hint="Agreement, receipts and Landlord Watch codes are sent here."><input className={inp} value={v.email} onChange={(e) => set({ email: e.target.value })} /></Field>
        <Field label="Postal / physical address (optional)"><input className={inp} value={v.address} onChange={(e) => set({ address: e.target.value })} /></Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Payout to"><select className={inp} value={v.payout.channel} onChange={(e) => set({ payout: { ...v.payout, channel: e.target.value as 'mpesa' | 'bank' } })}><option value="mpesa">M-Pesa (Safaricom number)</option><option value="bank">Bank account</option></select></Field>
        <Field label={v.payout.channel === 'mpesa' ? 'M-Pesa number' : 'Account number'}><input className={inp} value={v.payout.accountNumber} onChange={(e) => set({ payout: { ...v.payout, accountNumber: e.target.value } })} /></Field>
        {v.payout.channel === 'bank' && (
          <Field label="Bank"><select className={inp} value={v.payout.bankCode || ''} onChange={(e) => set({ payout: { ...v.payout, bankCode: e.target.value, bankName: banks.find((b) => b.code === e.target.value)?.name } })}><option value="">Select bank</option>{banks.map((b) => <option key={b.code} value={b.code}>{b.name}</option>)}</select></Field>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Payment mode" hint={internal ? (v.mode === 'direct' ? 'Rent is split at payment: landlord gets their net share directly.' : 'We hold the rent and pay the landlord on the 10th/15th.') : 'Rent is collected into your own account and you pay the landlord yourself. Plot Yangu never holds your money.'}>
          <select className={inp} value={internal ? v.mode : 'legacy'} disabled={!internal} onChange={(e) => set({ mode: e.target.value as 'direct' | 'legacy' })}>{internal && <option value="direct">Direct pay (split to landlord)</option>}<option value="legacy">{internal ? 'We collect, then pay landlord' : 'You collect, then pay the landlord'}</option></select>
        </Field>
        {!hideCommission && <Field label="Commission (% of base rent)" hint="Charged on rent only, never on bills (water, power, garbage...)."><input className={inp} type="number" min={0} max={50} step="0.5" value={v.commissionPct} onChange={(e) => set({ commissionPct: num(e.target.value) })} /></Field>}
        <Field label="Payment cost (1.5%) paid by tenant" hint={`Tenant pays ${v.feeTenantPct}% on top of the invoice, you bear ${Math.round((1.5 - v.feeTenantPct) * 100) / 100}%. Always totals 1.5%. 0 = tenants pay only the invoice.`}><input className={inp} type="number" min={0} max={1.5} step="0.05" value={v.feeTenantPct} onChange={(e) => set({ feeTenantPct: Math.min(1.5, Math.max(0, num(e.target.value))) })} /></Field>
        <Field label="Tenants pay by day"><input className={inp} type="number" min={1} max={28} value={v.collectByDay} onChange={(e) => set({ collectByDay: num(e.target.value) })} /></Field>
        {v.mode === 'legacy' && (
          <Field label="Landlord is paid">
            <div className="flex gap-2">
              <select className={inp} value={v.settleKind} onChange={(e) => set({ settleKind: e.target.value as 'within' | 'on' })}><option value="cycle">10th if no arrears, else 15th</option><option value="within">within X days</option><option value="on">on day of month</option></select>
              {v.settleKind !== 'cycle' && <input className={inp} type="number" min={0} max={30} value={v.settleKind === 'within' ? v.settleWithinDays : v.settleOnDay} onChange={(e) => set(v.settleKind === 'within' ? { settleWithinDays: num(e.target.value) } : { settleOnDay: num(e.target.value) })} />}
            </div>
          </Field>
        )}
        <Field label="Agreement term (months)"><input className={inp} type="number" min={1} max={120} value={v.termMonths} onChange={(e) => set({ termMonths: num(e.target.value) })} /></Field>
        <Field label="Notice (days)"><input className={inp} type="number" min={7} max={180} value={v.noticeDays} onChange={(e) => set({ noticeDays: num(e.target.value) })} /></Field>
      </div>
      <Field label="Extra agency phones for alerts (optional)" hint="Comma separated Safaricom numbers. The account owner's number is always included."><input className={inp} value={v.notifyPhones} onChange={(e) => set({ notifyPhones: e.target.value })} /></Field>
      <Field label="Extra agency emails for alerts (optional)" hint="The account owner's email is always included."><input className={inp} value={v.notifyEmails} onChange={(e) => set({ notifyEmails: e.target.value })} /></Field>
      {!hideDeductions && (
        <div>
          <div className="text-xs font-medium text-ink-soft mb-1">Pre-agreed deductions (cut from rent, carried over if rent is too small)</div>
          {v.deductions.map((d, i) => (
            <div key={i} className="flex gap-2 mb-2">
              <input className={inp} placeholder="e.g. Gate repair" value={d.label} onChange={(e) => set({ deductions: v.deductions.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} />
              <select className={`${inp} w-36`} value={d.flag} onChange={(e) => set({ deductions: v.deductions.map((x, j) => (j === i ? { ...x, flag: e.target.value as 'agency_fee' | 'third_party' } : x)) })}><option value="third_party">Third-party cost</option><option value="agency_fee">Our fee</option></select>
              <input className={`${inp} w-32`} type="number" min={0} placeholder="KES" value={d.amount || ''} onChange={(e) => set({ deductions: v.deductions.map((x, j) => (j === i ? { ...x, amount: num(e.target.value) } : x)) })} />
              <button type="button" className="px-2 text-red-600" onClick={() => set({ deductions: v.deductions.filter((_, j) => j !== i) })}>×</button>
            </div>
          ))}
          <button type="button" className="text-sm text-blue-600" onClick={() => set({ deductions: [...v.deductions, { label: '', amount: 0, flag: 'third_party' }] })}>+ Add deduction</button>
        </div>
      )}
      <Field label="Special terms (optional)"><textarea className={inp} rows={2} value={v.extraTerms} onChange={(e) => set({ extraTerms: e.target.value })} /></Field>
    </div>
  );
};
export default LandlordForm;
