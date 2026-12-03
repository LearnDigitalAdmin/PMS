// Communications: one-way SMS (sender ID SAMUHIA) to tenants, landlords, caretakers, agents and any number. Credits come from HO.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MessageSquare, Search, Send, Loader, AlertTriangle, Plus, CheckCircle2 } from 'lucide-react';
import { httpsCallable } from 'firebase/functions';
import { functions } from '../../services/database/FirebaseSync';
import { database } from '../../services/database/Database';
import { scopeSql } from '../../services/multiuser/repo';
import { useAuth } from '../../components/auh/AuthWrapper';
import { useOfficeFilter } from '../../components/shell/officeFilterCtx';
import { refreshSmsTokens, useSmsTokens } from '../../hooks/useSmsTokens';
import { memberService, scoped, usePermissions } from '../shared/ports';
import {
  COMMS_CONTACT_LINK, COMMS_MAX_COMPOSED, COMMS_MAX_RECIPIENTS, COMMS_SENDER_ID, COMMS_TYPES, COMMS_TYPE_LABEL,
  commsBodyIssue, commsCredits, composeComms, wantsBotLink, type CommsKind, type CommsType,
} from '../../services/comms/commsRules';

interface Rec { key: string; kind: CommsKind; name: string; label: string; sub: string; phone: string }
interface Quote { ok: boolean; recipients: number; skipped: { name: string; reason: string }[]; tokensNeeded: number; available: number; capLeft: number | null; longest: number }
interface SendResult { sent: number; failed: number; tokensCharged: number; skipped: { name: string; reason: string }[] }

const TABS: { id: 'all' | CommsKind; label: string }[] = [
  { id: 'all', label: 'All' }, { id: 'tenant', label: 'Tenants' }, { id: 'landlord', label: 'Landlords' },
  { id: 'caretaker', label: 'Caretakers' }, { id: 'agent', label: 'Agents' }, { id: 'staff', label: 'Other staff' }, { id: 'other', label: 'Other numbers' },
];
const TYPE_HINT: Record<CommsType, string> = {
  reminder: 'Rent due, payment follow-ups. Tenants also get our WhatsApp bot link.',
  notice: 'Formal notices: maintenance, water or power cuts, rule changes.',
  info: 'General information and updates.',
  alert: 'Urgent, time-sensitive messages.',
};
const digits9 = (p: string) => p.replace(/\D/g, '').slice(-9);
const newId = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`);

const Communications: React.FC = () => {
  const { user, company } = useAuth();
  const { can } = usePermissions();
  const { officeId } = useOfficeFilter();
  const { tokens: credits } = useSmsTokens(user?.id);
  const [all, setAll] = useState<Rec[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'all' | CommsKind>('all');
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [manual, setManual] = useState({ name: '', phone: '' });
  const [type, setType] = useState<CommsType>('info');
  const [body, setBody] = useState('');
  const [phase, setPhase] = useState<'edit' | 'quoting' | 'confirm' | 'sending' | 'done'>('edit');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [reqId, setReqId] = useState('');
  const [result, setResult] = useState<SendResult | null>(null);
  const [error, setError] = useState('');
  const composerRef = useRef<HTMLElement>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const out: Rec[] = [];
      try {
        for (const t of await scoped.tenants(officeId ? { officeId } : undefined)) {
          if ((t as any).status === 'moved_out' || !t.phone) continue;
          out.push({ key: `t:${t.id}`, kind: 'tenant', name: t.name, label: t.name, sub: `${t.propertyName} · ${t.unit}`, phone: t.phone });
        }
      } catch (e) { console.error('comms tenants', e); }
      try {
        const sc = scopeSql('p');
        const r = await database.db!.query(`SELECT p.id, p.name, p.owner_phone, p.office_id FROM properties p WHERE ${sc.sql} AND p.is_restricted = 0 AND p.owner_phone IS NOT NULL AND p.owner_phone <> '' ORDER BY p.name COLLATE NOCASE`, sc.params as any[]);
        if (officeId) r.values = ((r.values ?? []) as any[]).filter((p) => (p.office_id ?? 'HO') === officeId);
        for (const p of (r.values ?? []) as any[]) out.push({ key: `l:${p.id}`, kind: 'landlord', name: '', label: 'Landlord', sub: p.name, phone: String(p.owner_phone) });
      } catch (e) { console.error('comms landlords', e); }
      if (can('staff.view')) {
        try {
          for (const m of await memberService.list()) {
            if (m.status !== 'active' || !m.phone || (officeId && m.officeId !== officeId)) continue;
            const kind: CommsKind = m.role === 'caretaker' ? 'caretaker' : m.role === 'agent' ? 'agent' : 'staff';
            out.push({ key: `m:${m.uid}`, kind, name: m.name, label: m.name, sub: m.role.replace('_', ' '), phone: m.phone });
          }
        } catch (e) { console.error('comms staff', e); }
      }
      if (live) { setAll(out); setLoading(false); }
    })();
    return () => { live = false; };
  }, [can, officeId]);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return all.filter((r) => (tab === 'all' || r.kind === tab) && (!s || `${r.label} ${r.sub} ${r.phone}`.toLowerCase().includes(s)));
  }, [all, tab, q]);

  // Selected recipients, one per phone number.
  const picked = useMemo(() => {
    const seen = new Set<string>(); const out: Rec[] = [];
    for (const r of all) if (sel.has(r.key) && !seen.has(digits9(r.phone))) { seen.add(digits9(r.phone)); out.push(r); }
    return out;
  }, [all, sel]);

  const signature = `${company?.name || user?.name || 'Property Manager'}${user?.phone ? `, ${user.phone}` : ''}`;
  const trimmed = body.trim();
  const issue = trimmed ? commsBodyIssue(trimmed) : null;
  // Live price: the exact text each person will receive.
  const priced = useMemo(() => picked.map((r) => composeComms({ name: r.name, kind: r.kind, type, body: trimmed || ' ', signature }).text), [picked, type, trimmed, signature]);
  const need = priced.reduce((s, t) => s + commsCredits(t), 0);
  const longest = priced.reduce((m, t) => Math.max(m, t.length), 0);
  const tooLong = longest > COMMS_MAX_COMPOSED;
  const short = credits !== null && credits < need;
  const tenantBot = picked.some((r) => wantsBotLink(type, r.kind));
  const canSend = !!trimmed && !issue && picked.length > 0 && picked.length <= COMMS_MAX_RECIPIENTS && !tooLong && !short && phase === 'edit';

  const toggle = (k: string) => setSel((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const toggleShown = () => setSel((s) => { const n = new Set(s); const every = shown.every((r) => n.has(r.key)); shown.forEach((r) => (every ? n.delete(r.key) : n.add(r.key))); return n; });
  const addManual = () => {
    const phone = manual.phone.trim();
    if (digits9(phone).length < 9) { setError('Enter a valid phone number.'); return; }
    const key = `o:${newId()}`;
    setAll((a) => [...a, { key, kind: 'other', name: manual.name.trim(), label: manual.name.trim() || 'Other', sub: 'Added number', phone }]);
    setSel((s) => new Set(s).add(key)); setManual({ name: '', phone: '' }); setError(''); setTab('other');
  };

  const payload = (extra: object) => ({ recipients: picked.map((r) => ({ name: r.name, phone: r.phone, kind: r.kind })), message: trimmed, type, ...extra });
  const fail = (e: any) => { setError(e?.message || 'Something went wrong. Nothing was sent.'); setPhase('edit'); };

  const review = async () => {   // live price from the server BEFORE anything is sent
    setError(''); setPhase('quoting');
    try {
      const r = await httpsCallable(functions, 'sendCommsSms')(payload({ dryRun: true }));
      const qt = r.data as Quote;
      setQuote(qt); setReqId(newId()); setPhase('confirm');
    } catch (e) { fail(e); }
  };
  const confirmSend = async () => {
    setPhase('sending'); setError('');
    try {
      const r = await httpsCallable(functions, 'sendCommsSms')(payload({ requestId: reqId }));
      setResult(r.data as SendResult); setPhase('done'); setBody(''); setSel(new Set()); void refreshSmsTokens(user?.id);
    } catch (e) { fail(e); }
  };

  if (!can('comms.send')) return <p className="p-6 text-ink-muted">You do not have access to Communications.</p>;

  return (
    <div className="w-full max-w-6xl min-w-0 mx-auto p-3 sm:p-6 space-y-3 sm:space-y-4">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-ink flex items-center gap-2"><MessageSquare className="w-5 h-5 sm:w-6 sm:h-6" /> Communications</h1>
        <p className="text-xs sm:text-sm text-ink-muted mt-1">
          One-way SMS: recipients cannot reply here. Sent as <b>{COMMS_SENDER_ID}</b>. Want your own sender ID?{' '}
          <a className="text-blue-600 underline" href={COMMS_CONTACT_LINK} target="_blank" rel="noreferrer">Contact us</a>. Credits are drawn from the head-office SMS balance ({credits ?? '—'} available); office caps apply.
        </p>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-5 gap-3 sm:gap-4">
        <section className="min-w-0 lg:col-span-3 bg-surface-muted border border-line rounded-xl p-3 space-y-3">
          <div className="flex gap-1 overflow-x-auto pb-1 -mx-1 px-1">
            {TABS.map((t) => (
              <button key={t.id} onClick={() => setTab(t.id)} className={`shrink-0 whitespace-nowrap px-3 py-1.5 rounded-full text-sm border ${tab === t.id ? 'bg-blue-600 text-white border-blue-600' : 'border-line text-ink-soft'}`}>
                {t.label} ({t.id === 'all' ? all.length : all.filter((r) => r.kind === t.id).length})
              </button>
            ))}
          </div>
          <div className="flex gap-2 items-center">
            <div className="relative flex-1"><Search className="w-4 h-4 absolute left-3 top-3 text-ink-subtle" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, unit, property, phone" className="w-full pl-9 pr-3 py-2.5 text-base sm:text-sm border border-line-strong rounded-lg bg-transparent" /></div>
            <button onClick={toggleShown} className="text-sm text-blue-600 whitespace-nowrap py-2">{shown.length > 0 && shown.every((r) => sel.has(r.key)) ? 'Clear shown' : 'Select shown'}</button>
          </div>
          <div className="max-h-[45vh] lg:max-h-[22rem] overflow-y-auto divide-y divide-line rounded-lg border border-line">
            {loading ? <p className="p-4 text-sm text-ink-muted">Loading contacts…</p> : shown.length === 0 ? <p className="p-4 text-sm text-ink-muted">No contacts here.</p> : shown.map((r) => (
              <label key={r.key} className="flex items-center gap-3 px-3 py-3 cursor-pointer hover:bg-black/5 active:bg-black/5">
                <input type="checkbox" className="w-5 h-5 shrink-0" checked={sel.has(r.key)} onChange={() => toggle(r.key)} />
                <span className="min-w-0 flex-1"><span className="block text-sm font-medium text-ink truncate">{r.label}</span><span className="block text-xs text-ink-muted truncate">{r.sub} · {r.phone}</span></span>
                <button type="button" onClick={(e) => { e.preventDefault(); setSel(new Set([r.key])); }} className="text-sm text-blue-600 px-2 py-1 shrink-0">Only</button>
              </label>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <input value={manual.name} onChange={(e) => setManual({ ...manual, name: e.target.value })} placeholder="Name (optional)" className="min-w-[8rem] flex-1 px-3 py-2.5 text-base sm:text-sm border border-line-strong rounded-lg bg-transparent" />
            <input value={manual.phone} onChange={(e) => setManual({ ...manual, phone: e.target.value })} inputMode="tel" placeholder="Phone" className="min-w-[8rem] flex-1 px-3 py-2.5 text-base sm:text-sm border border-line-strong rounded-lg bg-transparent" />
            <button onClick={addManual} className="px-4 py-2.5 rounded-lg bg-blue-600 text-white flex items-center justify-center gap-1 w-full sm:w-auto"><Plus className="w-4 h-4" /> Add number</button>
          </div>
        </section>

        <section ref={composerRef} className="min-w-0 lg:col-span-2 scroll-mt-16 bg-surface-muted border border-line rounded-xl p-3 space-y-3">
          <div className="flex gap-1 overflow-x-auto pb-1 -mx-1 px-1">
            {COMMS_TYPES.map((t) => (
              <button key={t} onClick={() => setType(t)} disabled={phase !== 'edit'} className={`shrink-0 px-3 py-1.5 rounded-full text-sm border ${type === t ? 'bg-blue-600 text-white border-blue-600' : 'border-line text-ink-soft'}`}>{COMMS_TYPE_LABEL[t]}</button>
            ))}
          </div>
          <p className="text-xs text-ink-subtle">{TYPE_HINT[type]}</p>
          <textarea value={body} onChange={(e) => setBody(e.target.value)} disabled={phase !== 'edit'} rows={5} placeholder="Type your message. Greeting, type and signature are added for you."
            className={`w-full px-3 py-2 text-base sm:text-sm border-2 rounded-lg bg-transparent resize-none ${issue || tooLong ? 'border-red-500' : 'border-line-strong'}`} />
          {issue && <p className="text-xs text-red-500">{issue}</p>}
          <p className="text-xs text-ink-subtle">Every message starts "Dear [first name], {COMMS_TYPE_LABEL[type]}:" and ends "- {signature}".{tenantBot ? ' Tenants also receive our WhatsApp bot link.' : ''}</p>
          <div className="text-sm space-y-1 border border-line rounded-lg p-3">
            <div className="flex justify-between"><span className="text-ink-muted">Recipients</span><b>{picked.length}</b></div>
            <div className="flex justify-between"><span className="text-ink-muted">Longest message</span><b className={tooLong ? 'text-red-500' : ''}>{longest} / {COMMS_MAX_COMPOSED}</b></div>
            <div className="flex justify-between"><span className="text-ink-muted">Credits needed</span><b>{need}</b></div>
            <div className="flex justify-between"><span className="text-ink-muted">HO credits available</span><b>{credits ?? '—'}</b></div>
          </div>
          {short && <p className="text-sm text-red-600 flex gap-2"><AlertTriangle className="w-4 h-4 mt-0.5" /> Not enough HO credits: you need {need - (credits ?? 0)} more. Nothing can be sent until the balance covers every message.</p>}
          {tooLong && <p className="text-sm text-red-600">A message is over {COMMS_MAX_COMPOSED} characters. Shorten it.</p>}
          {picked.length > COMMS_MAX_RECIPIENTS && <p className="text-sm text-red-600">Maximum {COMMS_MAX_RECIPIENTS} recipients per send.</p>}
          {error && <p className="text-sm text-red-600">{error}</p>}

          {phase === 'confirm' && quote && (
            <div className="border-2 border-blue-600 rounded-lg p-3 text-sm space-y-2">
              <p className="font-semibold">Live check: {quote.recipients} message{quote.recipients !== 1 ? 's' : ''}, {quote.tokensNeeded} credit{quote.tokensNeeded !== 1 ? 's' : ''}. HO balance {quote.available}{quote.capLeft !== null ? `, office cap left ${Math.max(0, quote.capLeft)}` : ''}.</p>
              {quote.skipped.length > 0 && <p className="text-amber-700">{quote.skipped.length} skipped (invalid or duplicate numbers).</p>}
              {!quote.ok && <p className="text-red-600">Not enough credits or office cap to send all messages. Nothing will be sent.</p>}
              <div className="flex gap-2">
                <button onClick={() => setPhase('edit')} className="flex-1 py-2 rounded-lg border border-line-strong">Back</button>
                <button onClick={confirmSend} disabled={!quote.ok} className="flex-1 py-2 rounded-lg bg-blue-600 disabled:opacity-50 text-white font-semibold">Confirm and send</button>
              </div>
            </div>
          )}
          {phase === 'done' && result && (
            <div className="rounded-lg border border-green-300 bg-green-50 dark:bg-green-500/10 p-3 text-sm text-green-800 dark:text-green-300 space-y-1">
              <p className="flex items-center gap-2 font-semibold"><CheckCircle2 className="w-4 h-4" /> Sent {result.sent}{result.failed > 0 ? `, ${result.failed} failed (credits refunded)` : ''}. {result.tokensCharged} credit{result.tokensCharged !== 1 ? 's' : ''} used.</p>
              {result.skipped.length > 0 && <p>{result.skipped.length} skipped: invalid or duplicate numbers.</p>}
              <button onClick={() => { setPhase('edit'); setResult(null); }} className="underline">New message</button>
            </div>
          )}
          {(phase === 'edit' || phase === 'quoting') && (
            <button onClick={review} disabled={!canSend} className="w-full py-3 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold flex items-center justify-center gap-2">
              {phase === 'quoting' ? <Loader className="w-5 h-5 animate-spin" /> : <Send className="w-5 h-5" />}
              {phase === 'quoting' ? 'Checking credits…' : `Review and send (${need} credit${need !== 1 ? 's' : ''})`}
            </button>
          )}
          {phase === 'sending' && <p className="text-sm flex items-center gap-2"><Loader className="w-4 h-4 animate-spin" /> Sending…</p>}
        </section>
      </div>
      {(phase === 'edit' || phase === 'quoting') && (
        <div className="lg:hidden sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom,0px))] md:bottom-2 z-30 flex items-center gap-3 rounded-xl border border-line bg-surface/95 backdrop-blur px-3 py-2 shadow-lg">
          <div className="min-w-0 flex-1 text-sm leading-tight"><b>{picked.length}</b> selected<br /><span className={short ? 'text-red-600' : 'text-ink-muted'}>{need} credit{need !== 1 ? 's' : ''} · {credits ?? '—'} available</span></div>
          <button onClick={() => (trimmed ? (canSend ? review() : composerRef.current?.scrollIntoView({ behavior: 'smooth' })) : composerRef.current?.scrollIntoView({ behavior: 'smooth' }))} disabled={picked.length === 0 || phase === 'quoting'} className="px-4 py-2.5 rounded-lg bg-blue-600 disabled:opacity-50 text-white font-semibold whitespace-nowrap">{trimmed ? 'Review and send' : 'Write message'}</button>
        </div>
      )}
    </div>
  );
};

export default Communications;
