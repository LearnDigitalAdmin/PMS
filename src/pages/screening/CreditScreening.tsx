import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BadgeCheck, Download, Loader2, Plus, Search, ShieldCheck, Smartphone, Trash2 } from 'lucide-react';
import PageHeader from '../../components/ui/PageHeader';
import { checkSafaricomPhone } from '../../utils/safaricom';
import { openDownload } from '../../watch/download';
import { scoreManual } from '../../services/screening/TenantScreeningService';
import type { CreditResult } from '../../services/screening/creditEngine';
import { screeningApi, type Detail, type Lookup, type ManualRow, type OrderView, type Summary } from '../../screening/api';

const field = 'w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-ink';
const kes = (n: number) => `KES ${Math.round(n).toLocaleString('en-KE')}`;
const POLL_MS = 3000, POLL_MAX_MS = 150_000;
const STATUS: Record<string, string> = { early: 'Early', on_time: 'On time', late: 'Late', partial: 'Partly paid', unpaid: 'Unpaid' };
const TONE: Record<string, string> = { early: 'text-green-700', on_time: 'text-green-700', late: 'text-amber-700', partial: 'text-orange-700', unpaid: 'text-red-700' };
const healthTone = (h: number) => (h >= 70 ? 'text-green-700' : h >= 40 ? 'text-amber-700' : 'text-red-700');
const blank = (): Draft => ({ month: '', billed: '', paid: '', paidDate: '', dueDate: '' });
interface Draft { month: string; billed: string; paid: string; paidDate: string; dueDate: string }

function toRows(drafts: Draft[]): { rows: ManualRow[]; error: string | null } {
  const rows: ManualRow[] = [];
  for (const [i, d] of drafts.entries()) {
    if (!d.month && !d.billed && !d.paid) continue;
    const billed = Number(d.billed), paid = Number(d.paid || 0), n = i + 1;
    if (!/^\d{4}-\d{2}$/.test(d.month)) return { rows, error: `Row ${n}: pick the month.` };
    if (!(billed > 0)) return { rows, error: `Row ${n}: enter the amount billed.` };
    if (!(paid >= 0 && paid <= billed)) return { rows, error: `Row ${n}: paid cannot be more than billed.` };
    if (paid > 0 && !/^\d{4}-\d{2}-\d{2}$/.test(d.paidDate)) return { rows, error: `Row ${n}: enter the date it was paid.` };
    rows.push({ month: d.month, billed, paid, ...(d.dueDate ? { dueDate: d.dueDate } : {}), ...(paid > 0 ? { paidDate: d.paidDate } : {}) });
  }
  return { rows, error: null };
}

const HealthBar: React.FC<{ h: NonNullable<Lookup['health']> }> = ({ h }) => (
  <div className="rounded-lg border border-line p-3 text-sm">
    <div className="flex items-center justify-between"><b>Data health {h.score}/100</b><span className="capitalize text-ink-muted">{h.band}</span></div>
    <div className="mt-2 h-2 rounded bg-black/10"><div className={`h-2 rounded ${h.band === 'healthy' ? 'bg-green-600' : h.band === 'fair' ? 'bg-amber-500' : 'bg-red-500'}`} style={{ width: `${h.score}%` }} /></div>
    <p className="mt-2 text-xs text-ink-muted">Freshness {h.freshnessPts}/50{h.ageDays === null ? '' : ` (last activity ${h.ageDays} days ago)`} · History {h.historyPts}/50 ({h.months} month{h.months === 1 ? '' : 's'} of rent)</p>
  </div>
);

const Result: React.FC<{ s: Summary; d?: Detail; indicative?: boolean; url?: string; code?: string }> = ({ s, d, indicative, url, code }) => (
  <div className="space-y-3 rounded-xl border border-line p-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><p className="text-xs text-ink-muted">{indicative ? 'INDICATIVE SCREENING DATA (typed in, not verified)' : 'SCREENING DATA'} · {s.nameMasked}</p>
        {indicative ? <p className="text-lg font-bold">{s.months} month{s.months === 1 ? '' : 's'} entered</p>
          : <p className={`text-4xl font-bold ${healthTone(s.health)}`}>{s.health}<span className="text-base font-normal text-ink-muted"> / 100 data health</span></p>}</div>
      {!indicative && <div className="text-right text-sm"><p className="font-semibold">{s.months} month{s.months === 1 ? '' : 's'} of rent recorded</p><p className="text-xs capitalize text-ink-muted">{s.healthBand} record</p></div>}
    </div>
    <p className="text-xs text-ink-muted">This is the rent payment record, not a credit score. The tenant's credit report is issued only to the tenant; ask them to share it if you need it.</p>
    {d && <>
      <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
        {[['On time or early', `${Math.round(d.metrics.onTimeRate * 100)}%`], ['Paid late', `${Math.round(d.metrics.lateRate * 100)}% (worst ${d.metrics.maxDpd}d)`], ['Part-paid at due date', `${Math.round(d.metrics.partialRate * 100)}%`], ['Overdue now', d.metrics.openCount ? `${kes(d.metrics.openAmount)} · ${d.metrics.maxOpenDpd}d` : 'None']].map(([k, v]) => (
          <div key={k} className="rounded-lg border border-line p-2"><p className="text-xs text-ink-muted">{k}</p><p className="font-semibold">{v}</p></div>))}
      </div>
      <ul className="space-y-1 text-sm">{d.reasons.slice(0, 7).map((r) => <li key={r.code} className={`border-l-4 pl-2 ${r.impact === 'negative' ? 'border-red-500' : 'border-green-600'}`}><span className="font-mono text-xs text-ink-muted">{r.code}</span> {r.text}</li>)}</ul>
      <div className="overflow-x-auto"><table className="w-full text-xs"><thead><tr className="text-left text-ink-muted"><th className="py-1">Month</th><th>Billed</th><th>Paid</th><th>Fully paid on</th><th>Timing</th><th>Status</th></tr></thead><tbody>
        {[...d.rows].filter((r) => r.status !== 'pending').reverse().map((r) => (
          <tr key={r.month + r.due} className="border-t border-line"><td className="py-1">{r.month}{r.verified ? '' : ' *'}</td><td>{kes(r.billed)}</td><td>{kes(r.paid)}</td><td>{r.settled ?? '-'}</td>
            <td>{r.status === 'early' ? `${r.daysEarly}d early` : r.status === 'on_time' ? 'on the day' : r.status === 'late' ? `${r.dpd}d late` : `${r.dpd}d overdue`}</td><td className={`font-semibold ${TONE[r.status]}`}>{STATUS[r.status]}</td></tr>))}
      </tbody></table></div>
    </>}
    {indicative && <p className="text-xs text-amber-700">Built only from the history typed in here. It is indicative: it is not verified and cannot be signed.</p>}
    {url && <button onClick={() => void openDownload(url)} className="inline-flex items-center gap-2 rounded-lg bg-[#7A3E8E] px-4 py-2 font-semibold text-white"><Download className="h-4 w-4" /> Download signed summary (PDF)</button>}
    {code && <p className="flex items-center gap-1 text-xs text-ink-muted"><BadgeCheck className="h-4 w-4" /> Verification code <b className="font-mono">{code}</b> · valid until {new Date(s.validUntil).toLocaleDateString('en-KE')}</p>}
  </div>
);

const CreditScreening: React.FC = () => {
  const [idNumber, setIdNumber] = useState('');
  const [look, setLook] = useState<Lookup | null>(null);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [order, setOrder] = useState<OrderView | null>(null);
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [past, setPast] = useState<Array<{ orderId: string; code: string; idLast: string; createdAt: number; summary?: Summary }>>([]);
  const [online, setOnline] = useState(navigator.onLine);
  const startedAt = useRef(0);

  useEffect(() => { const on = () => setOnline(true), off = () => setOnline(false); window.addEventListener('online', on); window.addEventListener('offline', off); return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); }; }, []);
  const loadPast = useCallback(async () => { try { setPast((await screeningApi.list()).items); } catch { /* convenience */ } }, []);
  useEffect(() => { if (online) void loadPast(); }, [online, loadPast]);

  // poll while the payment is pending or the report is being made
  useEffect(() => {
    if (!order || !['payment_pending', 'paid', 'generating'].includes(order.state)) return;
    const t = setInterval(async () => {
      if (Date.now() - startedAt.current > POLL_MAX_MS) { clearInterval(t); setError('Still waiting. If you paid, open it from Past screenings in a minute.'); return; }
      try { const o = await screeningApi.status(order.orderId); setOrder(o); if (o.state === 'ready') void loadPast(); } catch { /* keep polling */ }
    }, POLL_MS);
    return () => clearInterval(t);
  }, [order, loadPast]);

  const manual = toRows(drafts);
  const manualResult: CreditResult | null = manual.rows.length > 0 && !manual.error ? scoreManual(manual.rows) : null;

  const check = async () => {
    setBusy(true); setError(null); setOrder(null); setLook(null);
    try { setLook(await screeningApi.lookup(idNumber.trim())); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const begin = async () => {
    if (manual.error) { setError(manual.error); return; }
    const p = checkSafaricomPhone(phone); if (!p.ok) { setError(p.message); return; }
    setBusy(true); setError(null);
    try {
      const o = await screeningApi.start(idNumber.trim(), manual.rows);
      startedAt.current = Date.now();
      setOrder(await screeningApi.pay(o.orderId, phone));
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const retryPay = async () => { if (!order) return; setBusy(true); setError(null); try { startedAt.current = Date.now(); setOrder(await screeningApi.pay(order.orderId, phone)); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } };
  const openPast = async (id: string) => { setBusy(true); try { setOrder(await screeningApi.status(id)); setLook(null); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } };
  const setD = (i: number, k: keyof Draft, v: string) => setDrafts((l) => l.map((d, j) => (j === i ? { ...d, [k]: v } : d)));

  return (
    <div>
      <PageHeader title="Tenant credit screening" icon={ShieldCheck} subtitle="Check a tenant's rent payment record by ID number. Early, on-time, late, part-paid and unpaid rent are all counted." />
      <div className="mx-auto max-w-2xl space-y-4 p-4">
        {!online && <div role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">You are offline. Screening needs a connection.</div>}
        <div className="flex gap-2">
          <input value={idNumber} onChange={(e) => setIdNumber(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && idNumber.trim() && !busy) void check(); }} placeholder="Tenant ID number" aria-label="Tenant ID number" autoComplete="off" className={field} />
          <button onClick={() => void check()} disabled={busy || !online || idNumber.trim().length < 5} className="inline-flex items-center gap-2 rounded-lg bg-[#7A3E8E] px-4 py-2 font-semibold text-white disabled:opacity-50">{busy && !order ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />} Check</button>
        </div>
        {error && <div role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</div>}

        {look && (
          <div className="space-y-3">
            <div className="rounded-lg border border-line p-3 text-sm"><p>{look.message}</p>{look.found && <p className="mt-1 text-ink-muted">Tenant {look.nameMasked}, ID ending {look.idLast}</p>}</div>
            {look.health && <HealthBar h={look.health} />}
            <details className="rounded-lg border border-line p-3" open={!look.found || drafts.length > 0}>
              <summary className="cursor-pointer text-sm font-semibold">Add history you know (optional)</summary>
              <p className="mt-2 text-xs text-ink-muted">Months from a previous landlord or your own notes. They count at half weight, are marked unverified, and the platform record wins for any month it already has.</p>
              <div className="mt-2 space-y-2">{drafts.map((d, i) => (
                <div key={i} className="grid grid-cols-2 gap-2 sm:grid-cols-6">
                  <input type="month" aria-label="Month" value={d.month} onChange={(e) => setD(i, 'month', e.target.value)} className={field} />
                  <input type="number" inputMode="decimal" aria-label="Billed" placeholder="Billed" value={d.billed} onChange={(e) => setD(i, 'billed', e.target.value)} className={field} />
                  <input type="number" inputMode="decimal" aria-label="Paid" placeholder="Paid" value={d.paid} onChange={(e) => setD(i, 'paid', e.target.value)} className={field} />
                  <input type="date" aria-label="Paid on" value={d.paidDate} onChange={(e) => setD(i, 'paidDate', e.target.value)} className={field} />
                  <input type="date" aria-label="Due date (default the 5th)" value={d.dueDate} onChange={(e) => setD(i, 'dueDate', e.target.value)} className={field} />
                  <button onClick={() => setDrafts((l) => l.filter((_, j) => j !== i))} aria-label="Remove row" className="rounded-lg border border-line px-2"><Trash2 className="mx-auto h-4 w-4" /></button>
                </div>))}</div>
              <button onClick={() => setDrafts((l) => (l.length < 24 ? [...l, blank()] : l))} className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-[#7A3E8E]"><Plus className="h-4 w-4" /> Add a month</button>
              {drafts.length > 0 && <p className="mt-1 text-xs text-ink-muted">Columns: month · billed · paid · date paid · due date (blank = the 5th)</p>}
            </details>

            {look.found && look.eligible && !order && (
              <div className="space-y-2 rounded-lg border border-line p-3">
                <p className="text-sm font-semibold">Screening fee: {kes(look.priceKes)}</p>
                <div className="flex gap-2"><input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="M-Pesa number, e.g. 0712345678" aria-label="M-Pesa number" inputMode="tel" className={field} />
                  <button onClick={() => void begin()} disabled={busy || !online} className="inline-flex shrink-0 items-center gap-2 rounded-lg bg-[#7A3E8E] px-4 py-2 font-semibold text-white disabled:opacity-50">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Smartphone className="h-4 w-4" />} Pay {kes(look.priceKes)}</button></div>
                <p className="text-xs text-ink-muted">You get a signed screening summary (payment record, no credit score) with a verification QR and code. No charge if the record is too thin to use.</p>
              </div>)}
            {manualResult && manualResult.months > 0 && (!look.found || !look.eligible) && (
              <Result indicative s={{ health: 0, healthBand: '', months: manualResult.months, validUntil: new Date().toISOString(), nameMasked: 'From your entries', asOf: new Date().toISOString() }}
                d={{ metrics: manualResult.metrics as unknown as Detail['metrics'], reasons: manualResult.reasons, basis: manualResult.basis, rows: manualResult.rows.map((r) => ({ ...r, verified: false })) as Detail['rows'] }} />)}
            {manual.error && drafts.length > 0 && <p className="text-xs text-red-700">{manual.error}</p>}
          </div>)}

        {order && (
          <div className="space-y-3">
            {order.state === 'payment_pending' && <div role="status" className="flex items-center gap-2 rounded-lg bg-blue-50 p-3 text-sm text-blue-800"><Loader2 className="h-4 w-4 animate-spin" /> {order.message || 'Check your phone for the M-Pesa prompt.'}</div>}
            {(order.state === 'paid' || order.state === 'generating') && <div role="status" className="flex items-center gap-2 rounded-lg bg-blue-50 p-3 text-sm text-blue-800"><Loader2 className="h-4 w-4 animate-spin" /> Payment received. Preparing the signed report…</div>}
            {order.state === 'payment_required' && <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{order.error?.message || 'Payment not completed.'} <button onClick={() => void retryPay()} disabled={busy} className="ml-2 font-semibold underline">Try again</button></div>}
            {order.state === 'failed' && <div role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{order.error?.message}</div>}
            {order.state === 'ready' && order.summary && <Result s={order.summary} d={order.detail} url={order.url} code={order.code} />}
          </div>)}

        {past.length > 0 && (
          <div><h2 className="mb-1 text-sm font-semibold">Past screenings</h2>
            <ul className="divide-y divide-line rounded-lg border border-line text-sm">{past.map((p) => (
              <li key={p.orderId} className="flex items-center justify-between gap-2 p-2"><span>ID ••{p.idLast} · health {p.summary?.health ?? '-'}/100 · {p.summary?.months ?? '-'} months · {new Date(p.createdAt).toLocaleDateString('en-KE')}</span>
                <button onClick={() => void openPast(p.orderId)} className="font-semibold text-[#7A3E8E] underline">Open</button></li>))}</ul></div>)}
      </div>
    </div>
  );
};
export default CreditScreening;
