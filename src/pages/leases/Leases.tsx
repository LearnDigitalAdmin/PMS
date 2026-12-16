// Leases: list, create/edit (clauses can be edited, removed or added), issue (PDF + SMS link) and tenant requests (renew / extend).
import { leaseExtrasForUnit } from '../../services/lease/unitExtras';
import { emptyCondition, type Cond } from '../../services/lease/unitCondition';
import React, { useMemo, useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { FileSignature } from 'lucide-react';
import PageHeader from '../../components/ui/PageHeader';
import { api, useAsync, KES, today } from '../shared/data';
import { useOfficeFilter } from '../../components/shell/officeFilterCtx';
import { ErrorState, SkeletonList } from '../../components/ui/states';
import { leaseApi, type Lease, type LeaseInput, type LeaseRequest } from '../../services/lease/leaseApi';
import { cloneDefaults, newClause, PLACEHOLDERS, LOCKED_CLAUSE, LOCKED_CLAUSE_ID, type Clause } from '../../services/lease/defaultClauses';
import { generateLeasePDF } from '../../services/pdf/LeasePDF';
import { pdfToBase64, downloadEnhancedPDF } from '../../services/pdf/PDFService';
import { storedPartyName } from '../../services/settings/BrandingSettings';

const TONE: Record<string, string> = { draft: 'bg-gray-100 text-gray-700', active: 'bg-green-100 text-green-800', expiring: 'bg-amber-100 text-amber-800', expired: 'bg-red-100 text-red-800', terminated: 'bg-gray-200 text-gray-600', renewed: 'bg-blue-100 text-blue-800' };
const daysLeft = (end: string) => Math.round((Date.parse(end) - Date.parse(today())) / 864e5);
const addMonths = (d: string, n: number) => { const t = new Date(d + 'T00:00:00Z'); t.setUTCMonth(t.getUTCMonth() + n); t.setUTCDate(t.getUTCDate() - 1); return t.toISOString().slice(0, 10); };
const msg = (e: unknown) => (e as { message?: string })?.message || 'Something went wrong.';
const inp = 'w-full border rounded px-2 py-1.5 text-sm';

const Editor: React.FC<{ initial: Partial<LeaseInput> & { tenantName?: string; tenantPhone?: string }; onClose: () => void; onSaved: () => void }> = ({ initial, onClose, onSaved }) => {
  const { data: tenants } = useAsync(() => api.tenants(), []);
  const [f, setF] = useState<LeaseInput>(() => ({
    id: initial.id, tenantId: initial.tenantId ?? '', propertyId: initial.propertyId ?? '', unitNumber: initial.unitNumber ?? '', propertyName: initial.propertyName ?? '', premises: initial.premises ?? '',
    landlordName: initial.landlordName ?? (localStorage.getItem('lease.landlordName') || storedPartyName()), landlordPhone: initial.landlordPhone ?? '', tenantIdNo: initial.tenantIdNo ?? '',
    startDate: initial.startDate ?? today(), endDate: initial.endDate ?? addMonths(today(), 12), rent: initial.rent ?? 0, deposit: initial.deposit ?? 0, dueDay: initial.dueDay ?? 5, noticeDays: initial.noticeDays ?? 30,
    clauses: (initial.clauses?.length ? initial.clauses : cloneDefaults()).filter((c) => c.id !== LOCKED_CLAUSE_ID),
    condition: initial.condition ?? emptyCondition(),
  }));
  const [busy, setBusy] = useState(''); const [err, setErr] = useState(''); const [done, setDone] = useState<{ link: string; sms: boolean } | null>(null);
  const set = <K extends keyof LeaseInput>(k: K, v: LeaseInput[K]) => setF((x) => ({ ...x, [k]: v }));
  const setClause = (i: number, p: Partial<Clause>) => set('clauses', f.clauses.map((c, j) => (j === i ? { ...c, ...p } : c)));
  const tenant = tenants?.find((t) => String(t.id) === String(f.tenantId));
  const pickTenant = (id: string) => { const t = tenants?.find((x) => String(x.id) === id); if (!t) return; setF((x) => ({ ...x, tenantId: t.id, propertyId: t.propertyId, propertyName: t.propertyName, unitNumber: t.unit, rent: t.rent, deposit: x.deposit || t.rent, premises: x.premises || t.propertyName, tenantIdNo: t.nationalId ?? x.tenantIdNo })); };
  const name = initial.tenantName || tenant?.name || '';
  // New lease: the unit's condition status ticks the condition report and its rates/fees fill the charges sentence.
  useEffect(() => {
    if (initial.id || !f.propertyId || !f.unitNumber) return;
    void leaseExtrasForUnit(Number(f.propertyId), f.unitNumber).then((ex) => { if (ex) setF((x) => ({ ...x, condition: ex.condition, charges: ex.charges })); });
  }, [initial.id, f.propertyId, f.unitNumber]);
  const ready = f.tenantId !== '' && f.landlordName.trim() && f.endDate > f.startDate && f.rent > 0;

  const save = async () => { localStorage.setItem('lease.landlordName', f.landlordName); return (await leaseApi.save(f)).id; };
  const run = (what: string, fn: () => Promise<void>) => async () => { setBusy(what); setErr(''); try { await fn(); } catch (e) { setErr(msg(e)); } finally { setBusy(''); } };
  const pdf = (id: string) => generateLeasePDF({ ...f, tenantName: name, tenantPhone: initial.tenantPhone || tenant?.phone }, `LSE-${id.slice(0, 6).toUpperCase()}`);

  return (
    <div className="fixed inset-0 z-50 bg-black/40 overflow-y-auto p-2 sm:p-6"><div className="bg-white rounded-xl max-w-3xl mx-auto p-4 space-y-4">
      <div className="flex justify-between items-center"><h2 className="text-lg font-bold">{f.id ? 'Edit lease' : 'New lease'}</h2><button onClick={onClose} className="text-sm underline">Close</button></div>
      {done ? (
        <div className="space-y-3"><p className="text-green-700 font-semibold">Lease issued.</p>
          <p className="text-sm break-all">{done.sms ? 'SMS sent to the tenant with' : 'SMS could not be sent (check SMS balance). Share'} this link: {done.link}</p>
          <button onClick={onSaved} className="px-3 py-1.5 rounded bg-gray-900 text-white text-sm">Done</button></div>
      ) : (<>
        <div className="grid sm:grid-cols-2 gap-3">
          <label className="text-sm sm:col-span-2">Tenant{f.id ? <p className="font-semibold">{name}</p> :
            <select className={inp} value={String(f.tenantId)} onChange={(e) => pickTenant(e.target.value)}><option value="">Select tenant...</option>{(tenants ?? []).filter((t) => t.status !== 'moved_out').map((t) => <option key={t.id} value={t.id}>{t.name} - {t.propertyName} {t.unit}</option>)}</select>}</label>
          <label className="text-sm">Landlord / agency name<input className={inp} value={f.landlordName} onChange={(e) => set('landlordName', e.target.value)} /></label>
          <label className="text-sm">Landlord phone<input className={inp} value={f.landlordPhone} onChange={(e) => set('landlordPhone', e.target.value)} /></label>
          <label className="text-sm">Tenant ID number<input className={inp} value={f.tenantIdNo} onChange={(e) => set('tenantIdNo', e.target.value)} /></label>
          <label className="text-sm">Premises / address<input className={inp} value={f.premises} onChange={(e) => set('premises', e.target.value)} /></label>
          <label className="text-sm">Start<input type="date" className={inp} value={f.startDate} onChange={(e) => set('startDate', e.target.value)} /></label>
          <label className="text-sm">End<input type="date" className={inp} value={f.endDate} onChange={(e) => set('endDate', e.target.value)} /></label>
          <label className="text-sm">Monthly rent (KES)<input type="number" className={inp} value={f.rent} onChange={(e) => set('rent', Number(e.target.value))} /></label>
          <label className="text-sm">Deposit (KES)<input type="number" className={inp} value={f.deposit} onChange={(e) => set('deposit', Number(e.target.value))} /></label>
          <label className="text-sm">Rent due day (1-28)<input type="number" min={1} max={28} className={inp} value={f.dueDay} onChange={(e) => set('dueDay', Number(e.target.value))} /></label>
          <label className="text-sm">Notice period (days)<input type="number" className={inp} value={f.noticeDays} onChange={(e) => set('noticeDays', Number(e.target.value))} /></label>
        </div>
        <div>
          <h3 className="font-semibold text-sm mb-1">Unit condition at handover (attached as Schedule 1)</h3>
          <p className="text-xs text-gray-500 mb-2">Mark what you inspected; anything left blank is printed as a blank to fill in by hand.</p>
          <div className="max-h-56 overflow-y-auto border rounded">
            {(f.condition ?? emptyCondition()).items.map((it, i) => (
              <div key={i} className="grid grid-cols-[1fr_92px_1fr] gap-2 px-2 py-1 border-b text-xs items-center">
                <span>{it.area}: {it.item}</span>
                <select className="border rounded px-1 py-1" value={it.condition} onChange={(e) => set('condition', { ...(f.condition ?? emptyCondition()), items: (f.condition ?? emptyCondition()).items.map((x, j) => (j === i ? { ...x, condition: e.target.value as Cond } : x)) })}>
                  <option value="">-</option><option value="good">Good</option><option value="fair">Fair</option><option value="poor">Poor</option><option value="na">N/A</option>
                </select>
                <input className="border rounded px-1 py-1" placeholder="Notes" value={it.notes} onChange={(e) => set('condition', { ...(f.condition ?? emptyCondition()), items: (f.condition ?? emptyCondition()).items.map((x, j) => (j === i ? { ...x, notes: e.target.value } : x)) })} />
              </div>
            ))}
          </div>
          <div className="grid grid-cols-3 gap-2 mt-2">
            <label className="text-xs">Water meter<input className={inp} value={f.condition?.waterMeter ?? ''} onChange={(e) => set('condition', { ...(f.condition ?? emptyCondition()), waterMeter: e.target.value })} /></label>
            <label className="text-xs">Electricity meter<input className={inp} value={f.condition?.powerMeter ?? ''} onChange={(e) => set('condition', { ...(f.condition ?? emptyCondition()), powerMeter: e.target.value })} /></label>
            <label className="text-xs">Keys given<input type="number" className={inp} value={f.condition?.keys ?? 2} onChange={(e) => set('condition', { ...(f.condition ?? emptyCondition()), keys: Number(e.target.value) })} /></label>
          </div>
        </div>
        <div>
          <div className="flex justify-between items-center mb-2"><h3 className="font-semibold text-sm">Clauses ({f.clauses.filter((c) => c.enabled).length} included)</h3>
            <div className="flex gap-3 text-xs"><button className="underline" onClick={() => set('clauses', [...f.clauses, newClause()])}>+ Add clause</button><button className="underline" onClick={() => set('clauses', cloneDefaults())}>Reset to defaults</button></div></div>
          <p className="text-xs text-gray-500 mb-2">Untick to leave a clause out, edit any text, or add your own. Placeholders: {PLACEHOLDERS.map((p) => `{{${p}}}`).join(' ')}</p>
          <div className="space-y-2">{f.clauses.map((c, i) => (
            <div key={c.id} className={`border rounded p-2 ${c.enabled ? '' : 'opacity-50'}`}>
              <div className="flex items-center gap-2"><input type="checkbox" checked={c.enabled} onChange={(e) => setClause(i, { enabled: e.target.checked })} />
                <input className={inp + ' font-semibold'} value={c.title} placeholder="Clause title" onChange={(e) => setClause(i, { title: e.target.value })} />
                <button className="text-xs text-red-600" onClick={() => set('clauses', f.clauses.filter((_, j) => j !== i))}>Remove</button></div>
              <textarea className={inp + ' mt-1'} rows={3} value={c.text} onChange={(e) => setClause(i, { text: e.target.value })} />
            </div>))}
            <div className="border rounded p-2 bg-gray-50" title="Required in every lease">
              <div className="flex items-center gap-2"><input type="checkbox" checked disabled /><span className="font-semibold text-sm flex-1">{LOCKED_CLAUSE.title}</span><span className="text-xs text-gray-500">Required, cannot be edited</span></div>
              <p className="text-sm text-gray-700 mt-1">{LOCKED_CLAUSE.text}</p>
            </div></div>
        </div>
        {err && <p className="text-sm text-red-600">{err}</p>}
        <div className="flex flex-wrap gap-2">
          <button disabled={!ready || !!busy} className="px-3 py-1.5 rounded border text-sm disabled:opacity-50" onClick={run('save', async () => { await save(); onSaved(); })}>{busy === 'save' ? 'Saving...' : 'Save draft'}</button>
          <button disabled={!ready || !!busy} className="px-3 py-1.5 rounded border text-sm disabled:opacity-50" onClick={run('prev', async () => { await downloadEnhancedPDF(await pdf(f.id || 'DRAFT'), 'lease-preview.pdf'); })}>Preview PDF</button>
          <button disabled={!ready || !!busy} className="px-3 py-1.5 rounded bg-gray-900 text-white text-sm disabled:opacity-50" onClick={run('issue', async () => { const id = await save(); const r = await leaseApi.issue(id, pdfToBase64(await pdf(id))); setDone({ link: r.link, sms: r.smsSent }); })}>{busy === 'issue' ? 'Issuing...' : 'Save & issue (SMS tenant)'}</button>
        </div>
      </>)}
    </div></div>
  );
};

const Leases: React.FC = () => {
  const { officeId } = useOfficeFilter();
  const { data: all, loading, error, reload } = useAsync(() => leaseApi.list(), []);
  const { data: reqs, reload: reloadReqs } = useAsync(() => leaseApi.requests(), []);
  const [edit, setEdit] = useState<Lease | 'new' | null>(null); const [tab, setTab] = useState<'leases' | 'requests'>('leases'); const [note, setNote] = useState('');
  const leases = useMemo(() => (all ?? []).filter((l) => !officeId || l.officeId === officeId).sort((a, b) => a.endDate.localeCompare(b.endDate)), [all, officeId]);
  const pending = (reqs ?? []).filter((r) => r.status === 'pending' && (!officeId || r.officeId === officeId));
  const act = async (fn: () => Promise<unknown>) => { setNote(''); try { await fn(); reload(); reloadReqs(); } catch (e) { setNote(msg(e)); } };
  const reissue = (l: Lease) => setEdit(l);

  return (
    <div className="space-y-4">
      <PageHeader title="Leases" subtitle={`${leases.filter((l) => l.status === 'expiring').length} ending soon - ${pending.length} requests`} icon={FileSignature}
        actions={<button onClick={() => setEdit('new')} className="px-3 py-1.5 rounded bg-gray-900 text-white text-sm">New lease</button>} />
      <div className="flex gap-2 text-sm">{(['leases', 'requests'] as const).map((t) => <button key={t} onClick={() => setTab(t)} className={`px-3 py-1 rounded-full ${tab === t ? 'bg-gray-900 text-white' : 'border'}`}>{t === 'leases' ? 'Leases' : `Requests${pending.length ? ` (${pending.length})` : ''}`}</button>)}</div>
      {note && <p className="text-sm text-red-600">{note}</p>}
      {tab === 'leases' && (loading && !all ? <SkeletonList rows={3} /> : error ? <ErrorState message={error} onRetry={reload} /> : leases.length === 0 ? <p className="text-sm text-gray-500">No leases yet. Create the first one.</p> : (
        <ul className="space-y-2">{leases.map((l) => (
          <li key={l.id} className="border rounded-lg p-3 bg-white">
            <div className="flex justify-between flex-wrap gap-2"><div><p className="font-semibold">{l.tenantName} - {l.propertyName} {l.unitNumber}</p><p className="text-xs text-gray-600">{l.startDate} to {l.endDate} - {KES(l.rent)}/mo{['active', 'expiring'].includes(l.status) ? ` - ${daysLeft(l.endDate)} days left` : ''}</p></div>
              <span className={`text-xs h-fit px-2 py-1 rounded-full ${TONE[l.status]}`}>{l.status}{l.pdfStale ? ' - PDF outdated' : ''}</span></div>
            <div className="flex flex-wrap gap-3 mt-2 text-xs">
              {!['terminated', 'renewed'].includes(l.status) && <button className="underline" onClick={() => reissue(l)}>{l.status === 'draft' ? 'Edit / issue' : l.pdfStale ? 'Re-issue PDF' : 'Edit'}</button>}
              {l.link && <button className="underline" onClick={() => navigator.clipboard?.writeText(l.link!)}>Copy link</button>}
              {['active', 'expiring', 'expired'].includes(l.status) && <>
                <button className="underline" onClick={() => act(() => leaseApi.extend(l.id, 6))}>Extend 6 mo</button>
                <button className="underline" onClick={() => act(async () => { const r = await leaseApi.renew(l.id, 12); const fresh = (await leaseApi.list()).find((x) => x.id === r.id); if (fresh) setEdit(fresh); })}>Renew (12 mo)</button>
                <button className="underline text-red-600" onClick={() => { if (window.confirm('Terminate this lease?')) void act(() => leaseApi.terminate(l.id)); }}>Terminate</button></>}
            </div>
          </li>))}</ul>))}
      {tab === 'requests' && (!reqs?.length ? <p className="text-sm text-gray-500">No tenant requests.</p> : (
        <ul className="space-y-2">{reqs.map((r: LeaseRequest) => (
          <li key={r.id} className="border rounded-lg p-3 bg-white text-sm">
            <p className="font-semibold">{r.tenantName} ({r.unitNumber}) - {r.kind === 'moveout' ? `move-out on ${r.moveOutDate}` : `${r.kind} for ${r.months} months`}</p>
            {r.note && <p className="text-xs text-gray-600">{r.note}</p>}
            {r.status !== 'pending' ? <p className="text-xs mt-1">{r.status}</p> : r.kind === 'moveout'
              ? <Link to="/move-outs" className="text-xs underline">Decide on the Move-outs screen</Link>
              : <div className="flex gap-3 mt-2 text-xs"><button className="underline" onClick={() => act(() => leaseApi.decide(r.id, 'approved', r.months))}>Approve</button><button className="underline text-red-600" onClick={() => act(() => leaseApi.decide(r.id, 'rejected'))}>Reject</button></div>}
          </li>))}</ul>))}
      {edit && <Editor initial={edit === 'new' ? {} : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
    </div>
  );
};
export default Leases;
