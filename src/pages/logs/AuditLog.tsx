import React, { useState } from 'react';
import { EmptyState, ErrorState, inputCls, SkeletonList } from '../../components/ui/states';
import { api, useAsync } from '../shared/data';
import { usePermissions, useSession } from '../shared/ports';

const FINANCIAL = /^(payment|invoice|accounting|expense|transcript|conflict|staffPay)\./;
const when = (iso: string) => { const d = new Date(iso); return Number.isNaN(+d) ? iso : d.toLocaleString('en-KE', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); };

/** Audit log with filters by actor, office, entity and date. Members without audit.financial see non-financial entries only. */
const AuditLog: React.FC = () => {
  const { can } = usePermissions(); const { offices } = useSession();
  const [actor, setActor] = useState(''); const [office, setOffice] = useState(''); const [kind, setKind] = useState(''); const [from, setFrom] = useState(''); const [to, setTo] = useState('');
  const { data, loading, error, reload } = useAsync(() => api.audit({ actor: actor || undefined, officeId: office || undefined, entityKind: kind || undefined, from: from || undefined, to: to || undefined }), [actor, office, kind, from, to]);
  const rows = (data ?? []).filter((a) => can('audit.financial') || !FINANCIAL.test(a.action));
  const actors = Array.from(new Set((data ?? []).map((a) => a.actor.uid))).sort(); const kinds = Array.from(new Set((data ?? []).map((a) => a.entity.kind))).sort();
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-5">
        <select aria-label="Actor" className={inputCls} value={actor} onChange={(e) => setActor(e.target.value)}><option value="">All people</option>{actors.map((a) => <option key={a}>{a}</option>)}</select>
        <select aria-label="Office" className={inputCls} value={office} onChange={(e) => setOffice(e.target.value)}><option value="">All offices</option><option value="HO">Head Office</option>{offices.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select>
        <select aria-label="Entity" className={inputCls} value={kind} onChange={(e) => setKind(e.target.value)}><option value="">All records</option>{kinds.map((k) => <option key={k}>{k}</option>)}</select>
        <input aria-label="From date" type="date" className={inputCls} value={from} onChange={(e) => setFrom(e.target.value)} />
        <input aria-label="To date" type="date" className={inputCls} value={to} onChange={(e) => setTo(e.target.value)} />
      </div>
      {loading && !data ? <SkeletonList /> : error ? <ErrorState message={error} onRetry={reload} /> : rows.length === 0 ? <EmptyState title="No entries" hint="Changes made by your team are recorded here." /> : (
        <ul className="divide-y divide-line-soft overflow-hidden rounded-2xl border border-line-soft bg-surface">
          {rows.map((a) => (
            <li key={a.id} className="px-4 py-3 text-sm"><p className="font-medium text-ink">{a.summary}</p><p className="text-xs text-ink-subtle">{when(a.at)} · {a.actor.uid} ({a.actor.role}) · {a.officeId === 'HO' ? 'Head Office' : a.officeId} · {a.action}</p></li>
          ))}
        </ul>
      )}
    </div>
  );
};
export default AuditLog;
