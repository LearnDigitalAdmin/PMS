// One tenant: profile, sensitive data (tenant.viewSensitive), timeline, arrears, payment pattern, score, screening, move-out, CRUD per can().
import { periodLabel } from '../../utils/FormatUtils';
import React, { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Pencil, Receipt, Trash2 } from 'lucide-react';
import PageHeader from '../../components/ui/PageHeader';
import { useAuth } from '../../components/auh/AuthWrapper';
import { database } from '../../services/database/Database';
import { btnGhost, btnPrimary, Chip, ConfirmDialog, EmptyState, ErrorState, Inline, KpiCard, Section, SkeletonCards } from '../../components/ui/states';
import { api, KES, pct, today, useAsync } from '../shared/data';
import { usePermissions } from '../shared/ports';
import { factsByTenant, scoreOf, STATUS_LABEL, STATUS_TONE } from '../shared/tenantFacts';
import { ageingTotal, arrearsAgeing } from '../../services/analytics/ageing.ts';
import { avgDaysToPay, dueInvoices, onTimeRate, partialRate } from '../../services/analytics/paymentPattern.ts';
import ScoreBadge from './ScoreBadge';
import ScreeningChecklist from './ScreeningChecklist';
import MoveOutPanel from './MoveOutPanel';
import { TransferOut } from './TenantTransferPanel';
import AddTenant from './AddTenant';
import RecordPaymentModal from '../payments/RecordPaymentModal';

const TenantDetail: React.FC = () => {
  const { id } = useParams(); const tid = Number(id); const nav = useNavigate(); const { can } = usePermissions(); const { user } = useAuth();
  const { data, loading, error, reload } = useAsync(async () => {
    const [tenants, invoices, payments] = await Promise.all([api.tenants(), api.invoices({ tenantId: tid }), api.payments({ tenantId: tid })]);
    return { tenant: tenants.find((t) => t.id === tid) ?? null, invoices, payments };
  }, [tid]);
  const [editing, setEditing] = useState<Awaited<ReturnType<typeof database.getTenantsWithInvoices>>[number] | null>(null);
  const [deleting, setDeleting] = useState(false); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null); const [paying, setPaying] = useState(false);

  const calc = useMemo(() => {
    if (!data?.tenant) return null;
    const facts = factsByTenant(data.invoices, data.payments).get(tid) ?? [];
    const asOf = today();
    return {
      score: scoreOf(data.tenant, facts, asOf),
      ageing: arrearsAgeing(data.invoices.map((i) => ({ balance: i.total - i.amountPaid, dueDate: i.dueDate })), asOf),
      avgDays: avgDaysToPay(dueInvoices(facts, asOf)), onTime: onTimeRate(facts, asOf), partial: partialRate(facts, asOf),
    };
  }, [data, tid]);

  if (loading && !data) return <SkeletonCards />;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  const t = data?.tenant;
  if (!t || !calc) return <EmptyState title="Tenant not found" hint="They may be outside your access, or were removed." action={<Link to="/tenants" className={btnGhost}>Back to tenants</Link>} />;
  const ctx = { officeId: t.officeId, propertyId: t.propertyId };
  const timeline = [
    ...data!.invoices.map((i) => ({ at: i.dueDate, key: `i${i.id}`, text: `Invoice ${i.number}`, sub: `${periodLabel(i.billingMonth)} · ${KES(i.total)} · ${i.total - i.amountPaid > 0 ? `${KES(i.total - i.amountPaid)} unpaid` : 'paid'}`, tone: 'muted' as const, label: 'Invoice' })),
    ...data!.payments.map((p) => ({ at: p.paymentDate, key: `p${p.uid}`, text: `Payment ${KES(p.amount)}`, sub: `${p.method}${p.reference ? ` · ${p.reference}` : ''}`, tone: p.status === 'applied' ? ('good' as const) : p.status === 'pending_approval' ? ('warn' as const) : ('bad' as const), label: p.status.replace('_', ' ') })),
  ].sort((a, b) => b.at.localeCompare(a.at));

  const startEdit = async () => { const all = await database.getTenantsWithInvoices(t.propertyId); setEditing(all.find((x) => x.id === t.id) ?? null); };
  const remove = async () => { setBusy(true); setErr(null); try { await database.deleteTenant(t.id, Number(user?.id)); nav('/tenants', { replace: true }); } catch { setErr('Could not delete this tenant. Please try again.'); setBusy(false); } };
  const canDelete = can('tenant.delete', ctx) && t.balance <= 0;

  return (
    <div className="space-y-4">
      <PageHeader title={t.name} subtitle={`${t.propertyName} · Unit ${t.unit}`} icon={ArrowLeft}
        actions={<div className="flex gap-2">
          {(can('payment.record', ctx) || can('payment.recordPending', ctx)) && <button type="button" className={btnPrimary} onClick={() => setPaying(true)}><Receipt className="h-4 w-4" />Record payment</button>}
          {can('tenant.edit', ctx) && <button type="button" className={btnGhost} onClick={startEdit} aria-label="Edit tenant"><Pencil className="h-4 w-4" /><span className="hidden sm:inline">Edit</span></button>}
          {can('tenant.delete', ctx) && <button type="button" className={btnGhost} disabled={!canDelete} title={t.balance > 0 ? 'Clear the balance or move the tenant out first' : undefined} onClick={() => setDeleting(true)} aria-label="Delete tenant"><Trash2 className="h-4 w-4" /><span className="hidden sm:inline">Delete</span></button>}
        </div>} />
      <div className="flex flex-wrap items-center gap-2"><Chip tone={STATUS_TONE[t.status]}>{STATUS_LABEL[t.status]}</Chip><ScoreBadge score={calc.score} /><Link to="/tenants" className="text-xs text-brand-600 hover:underline">All tenants</Link></div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard label="Balance" value={KES(t.balance)} tone={t.balance > 0 ? 'bad' : 'good'} />
        <KpiCard label="Rent" value={KES(t.rent)} />
        <KpiCard label="Avg days to pay" value={calc.avgDays.toFixed(1)} sub={calc.avgDays <= 0 ? 'on or before due date' : 'after the due date'} />
        <KpiCard label="On-time rate" value={pct(calc.onTime)} sub={`${pct(calc.partial)} part-paid`} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Profile">
          <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-1.5 text-sm">
            <dt className="text-ink-subtle">Phone</dt><dd className="text-ink">{t.phone}</dd>
            <dt className="text-ink-subtle">Moved in</dt><dd className="text-ink">{t.moveInDate}</dd>
            <dt className="text-ink-subtle">Office</dt><dd className="text-ink">{t.officeId === 'HO' ? 'Head Office' : t.officeId}</dd>
            {can('tenant.viewSensitive', ctx) && (<><dt className="text-ink-subtle">National ID</dt><dd className="text-ink">{t.nationalId ?? 'Not recorded'}</dd></>)}
          </dl>
          {!can('tenant.viewSensitive', ctx) && <p className="mt-3 text-xs text-ink-subtle">ID and screening details are restricted for your access level.</p>}
        </Section>

        <Section title="Score">
          {calc.score.score === null ? <p className="text-sm text-ink-muted">No invoice has fallen due yet, so there is nothing to score.</p> : (
            <div className="space-y-2 text-sm">
              <p className="text-3xl font-bold tabular-nums text-ink">{calc.score.score}<span className="ml-2 text-base font-semibold text-ink-muted">{calc.score.band}</span></p>
              {calc.score.lowData && <Inline tone="warn">Low data: only {calc.score.invoices} invoice{calc.score.invoices === 1 ? '' : 's'} in the last 12 months.</Inline>}
              <ul className="space-y-0.5 text-ink-muted">
                <li>On-time payments: {pct(calc.score.parts.onTimeRate)}</li><li>Share still unpaid: {pct(calc.score.parts.arrearsRatio)}</li>
                <li>Average days late: {calc.score.parts.avgDaysLate.toFixed(1)}</li><li>Months as tenant: {calc.score.parts.tenureMonths}</li><li>Part-paid invoices: {pct(calc.score.parts.partialRate)}</li>
              </ul>
            </div>
          )}
        </Section>

        <Section title="Arrears">
          {ageingTotal(calc.ageing) === 0 ? <p className="text-sm text-ink-muted">Nothing overdue.</p> : (
            <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
              {([['0-30 days', calc.ageing.d0_30], ['31-60', calc.ageing.d31_60], ['61-90', calc.ageing.d61_90], ['90+', calc.ageing.d90p]] as const).map(([l, v]) => (
                <div key={l} className="rounded-xl bg-surface-sunken p-2"><dt className="text-xs text-ink-subtle">{l}</dt><dd className={`font-semibold tabular-nums ${v > 0 ? 'text-red-600 dark:text-red-400' : 'text-ink-muted'}`}>{KES(v)}</dd></div>
              ))}
            </dl>
          )}
        </Section>

        {can('tenant.viewSensitive', ctx) && (
          <Section title="Screening"><ScreeningChecklist tenantId={t.id} value={t.screening} canEdit={can('tenant.edit', ctx)} onSaved={reload} /></Section>
        )}
      </div>

      <Section title="Move-out"><MoveOutPanel tenantId={t.id} officeId={t.officeId} propertyId={t.propertyId} status={t.status} /></Section>

      {can('tenant.confirmMoveOut', ctx) && <Section title="Transfer to another organisation"><TransferOut tenantId={t.id} /></Section>}

      <Section title="Invoices and payments">
        {timeline.length === 0 ? <p className="text-sm text-ink-muted">No invoices yet.</p> : (
          <ol className="divide-y divide-line-soft">
            {timeline.map((e) => (<li key={e.key} className="flex items-center justify-between gap-3 py-2 text-sm"><div className="min-w-0"><p className="truncate font-medium text-ink">{e.text}</p><p className="truncate text-xs text-ink-subtle">{e.at} · {e.sub}</p></div><Chip tone={e.tone}>{e.label}</Chip></li>))}
          </ol>
        )}
      </Section>

      {editing && <AddTenant propertyId={t.propertyId} tenant={editing} onClose={() => setEditing(null)} onTenantAdded={() => { setEditing(null); reload(); }} />}
      {paying && <RecordPaymentModal tenantId={t.id} onClose={() => setPaying(false)} onDone={() => { setPaying(false); reload(); }} />}
      <ConfirmDialog open={deleting} danger title="Delete this tenant?" body={`${t.name} and their unpaid invoices will be removed. This is recorded in the audit log.`} confirmLabel="Delete tenant" busy={busy} error={err} onConfirm={remove} onCancel={() => setDeleting(false)} />
    </div>
  );
};
export default TenantDetail;
