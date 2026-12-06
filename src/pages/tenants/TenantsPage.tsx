// Tenants module: every tenant in the member's scope, with filters, balance and score.
import React, { useDeferredValue, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Contact, Plus, Search } from 'lucide-react';
import PageHeader, { HeaderAction } from '../../components/ui/PageHeader';
import { useOfficeFilter } from '../../components/shell/officeFilterCtx';
import { Chip, EmptyState, ErrorState, inputCls, Modal, SkeletonList } from '../../components/ui/states';
import { api, KES, today, useAsync } from '../shared/data';
import { usePermissions, useSession } from '../shared/ports';
import { factsByTenant, scoreOf, STATUS_LABEL, STATUS_TONE } from '../shared/tenantFacts';
import ScoreBadge from './ScoreBadge';
import AddTenant from './AddTenant';
import { AcceptTransfer } from './TenantTransferPanel';

const STATUSES = ['active', 'arrears', 'notice', 'moved_out'] as const;

const TenantsPage: React.FC = () => {
  const [params, setParams] = useSearchParams(); const { can } = usePermissions(); const { offices, me } = useSession(); const header = useOfficeFilter();
  const status = params.get('status') ?? ''; const propertyId = params.get('property') ? Number(params.get('property')) : undefined; const office = params.get('office') ?? header.officeId ?? '';
  const [q, setQ] = useState(params.get('q') ?? ''); const dq = useDeferredValue(q);
  const set = (k: string, v: string) => { const n = new URLSearchParams(params); if (v) n.set(k, v); else n.delete(k); setParams(n, { replace: true }); };
  const [adding, setAdding] = useState(false); const [addProp, setAddProp] = useState<number | undefined>();

  const props = useAsync(() => api.properties(office ? { officeId: office } : undefined), [office]);
  const list = useAsync(async () => {
    const f = { propertyId, officeId: office || undefined, status: status || undefined, q: dq || undefined };
    const [tenants, invoices, payments] = await Promise.all([api.tenants(f), api.invoices({ officeId: office || undefined }), api.payments({ officeId: office || undefined })]);
    const facts = factsByTenant(invoices, payments);
    return tenants.map((t) => ({ t, score: scoreOf(t, facts.get(t.id), today()) }));
  }, [propertyId, office, status, dq]);

  const rows = list.data ?? [];
  const arrears = useMemo(() => rows.reduce((s, r) => s + r.t.balance, 0), [rows]);
  const showOffice = offices.length > 0 && can('office.manage');
  const sel = `${inputCls} min-w-0 sm:w-auto`;

  return (
    <div className="space-y-4">
      <PageHeader title="Tenants" subtitle={list.data ? `${rows.length} shown · ${KES(arrears)} owed` : undefined} icon={Contact}
        actions={can('tenant.create') ? <HeaderAction icon={Plus} label="Add tenant" variant="primary" showLabel onClick={() => setAdding(true)} /> : undefined} />
      {(me.role === 'owner' || me.role === 'office_admin') ? <AcceptTransfer /> : null}
      <div className="grid gap-2 sm:flex sm:flex-wrap" role="search">
        <div className="relative sm:min-w-[14rem] sm:flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" aria-hidden="true" />
          <input aria-label="Search tenants" placeholder="Search name, unit or phone" value={q} onChange={(e) => { setQ(e.target.value); set('q', e.target.value); }} className={`${inputCls} pl-9`} />
        </div>
        <select aria-label="Property" className={sel} value={propertyId ?? ''} onChange={(e) => set('property', e.target.value)}>
          <option value="">All properties</option>{(props.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        {showOffice && (
          <select aria-label="Office" className={sel} value={office} onChange={(e) => set('office', e.target.value)}>
            <option value="">All offices</option><option value="HO">Head Office</option>{offices.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        )}
        <select aria-label="Status" className={sel} value={status} onChange={(e) => set('status', e.target.value)}>
          <option value="">All statuses</option>{STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
        </select>
      </div>

      {list.loading && !list.data ? <SkeletonList /> : list.error ? <ErrorState message={list.error} onRetry={list.reload} /> : rows.length === 0 ? (
        <EmptyState title="No tenants match" hint="Change the filters, or add a tenant to get started." />
      ) : (
        <ul className="divide-y divide-line-soft overflow-hidden rounded-2xl border border-line-soft bg-surface">
          {rows.map(({ t, score }) => (
            <li key={t.id}>
              <Link to={`/tenants/${t.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 hover:bg-surface-sunken focus:outline-none focus:ring-2 focus:ring-inset focus:ring-brand-500">
                <div className="min-w-0 flex-1 basis-48"><p className="truncate font-semibold text-ink">{t.name}</p><p className="truncate text-xs text-ink-subtle">{t.propertyName} · Unit {t.unit}</p></div>
                <Chip tone={STATUS_TONE[t.status]}>{STATUS_LABEL[t.status]}</Chip>
                <p className={`w-28 text-right text-sm font-semibold tabular-nums ${t.balance > 0 ? 'text-red-600 dark:text-red-400' : 'text-ink-muted'}`}>{t.balance > 0 ? KES(t.balance) : 'No balance'}</p>
                <ScoreBadge score={score} />
              </Link>
            </li>
          ))}
        </ul>
      )}

      {adding && !addProp && (
        <Modal title="Add tenant to which property?" onClose={() => setAdding(false)}>
          {(props.data ?? []).length === 0 ? <p className="text-sm text-ink-muted">Create a property first.</p> : (
            <select aria-label="Property" className={inputCls} defaultValue="" onChange={(e) => setAddProp(Number(e.target.value))}>
              <option value="" disabled>Choose a property</option>{(props.data ?? []).filter((p) => can('tenant.create', { officeId: p.officeId, propertyId: p.id })).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          )}
        </Modal>
      )}
      {adding && addProp && <AddTenant propertyId={addProp} onClose={() => { setAdding(false); setAddProp(undefined); }} onTenantAdded={() => { setAdding(false); setAddProp(undefined); list.reload(); }} />}
    </div>
  );
};
export default TenantsPage;
