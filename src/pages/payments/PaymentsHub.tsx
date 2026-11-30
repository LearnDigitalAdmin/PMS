// /payments: picks the right payments view for the member. Full log for approvers and readers, mini-dash for agents and caretakers.
// The existing rent-collection page (Paystack / STK settings and collection) stays reachable for the account owner.
import React, { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Banknote, Plus } from 'lucide-react';
import PageHeader, { HeaderAction } from '../../components/ui/PageHeader';
import { useOfficeFilter } from '../../components/shell/officeFilterCtx';
import { EmptyState, ErrorState, inputCls, SkeletonList } from '../../components/ui/states';
import { api, useAsync } from '../shared/data';
import { moneyPort, usePermissions } from '../shared/ports';
import { ConfirmDialog } from '../../components/ui/states';
import LegacyPayments from './Payments';
import PaymentsList from './PaymentsList';
import PaymentsMiniDash from './PaymentsMiniDash';
import ApprovalsQueue from './ApprovalsQueue';
import RecordPaymentModal from './RecordPaymentModal';
import { btnGhost } from '../../components/ui/states';
import type { PaymentRow } from '../../services/analytics/rows.ts';

type Tab = 'log' | 'approvals' | 'collect';

const FullLog: React.FC = () => {
  const { can } = usePermissions(); const { officeId } = useOfficeFilter(); const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? ''; const q = params.get('q') ?? ''; const conflictOnly = params.get('conflict') === '1';
  const set = (k: string, v: string) => { const n = new URLSearchParams(params); if (v) n.set(k, v); else n.delete(k); setParams(n, { replace: true }); };
  const [rec, setRec] = useState(false); const [rev, setRev] = useState<PaymentRow | null>(null); const [revErr, setRevErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const { data, loading, error, reload } = useAsync(() => api.payments({ status: status || undefined, q: q || undefined, officeId }), [status, q, officeId]);
  const rows = (data ?? []).filter((p) => !conflictOnly || p.hasOpenConflict);
  const reverse = async (note: string) => { if (!rev) return; setBusy(true); setRevErr(null); try { await moneyPort.reversePayment(rev.uid, note); setRev(null); reload(); } catch { setRevErr('Could not reverse the payment. Please try again.'); } finally { setBusy(false); } };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <input aria-label="Search payments" placeholder="Search tenant, unit or reference" value={q} onChange={(e) => set('q', e.target.value)} className={`${inputCls} sm:max-w-xs`} />
        <select aria-label="Status" className={`${inputCls} sm:w-44`} value={status} onChange={(e) => set('status', e.target.value)}>
          <option value="">All statuses</option><option value="applied">Applied</option><option value="pending_approval">Pending approval</option><option value="held">Held</option><option value="reversed">Reversed</option>
        </select>
        <label className="flex items-center gap-2 text-sm text-ink"><input type="checkbox" className="h-4 w-4" checked={conflictOnly} onChange={(e) => set('conflict', e.target.checked ? '1' : '')} />With open conflict</label>
        {(can('payment.record') || can('payment.recordPending')) && <span className="ml-auto"><HeaderAction icon={Plus} label="Record payment" variant="primary" showLabel onClick={() => setRec(true)} /></span>}
      </div>
      {loading && !data ? <SkeletonList /> : error ? <ErrorState message={error} onRetry={reload} /> : rows.length === 0 ? <EmptyState title="No payments match" hint="Change the filters or record a payment." /> : (
        <PaymentsList rows={rows} showConflictLink actions={(p) => can('invoice.reverse', { officeId: p.officeId }) && p.status === 'applied' ? <button type="button" className={btnGhost} onClick={() => setRev(p)}>Reverse</button> : null} />
      )}
      {rec && <RecordPaymentModal onClose={() => setRec(false)} onDone={() => { setRec(false); reload(); }} />}
      <ConfirmDialog open={!!rev} danger noteMin={5} title="Reverse this payment?" body="Paid invoices are never deleted: the payment is reversed and the balance returns. A note is required and goes in the audit log." confirmLabel="Reverse payment" busy={busy} error={revErr} onConfirm={reverse} onCancel={() => setRev(null)} />
    </div>
  );
};

const PaymentsHub: React.FC = () => {
  const { can } = usePermissions(); const [params] = useSearchParams();
  const full = can('payment.viewLog'); const approvals = can('payment.approve'); const collect = can('billing.manage');
  const [tab, setTab] = useState<Tab>(params.get('tab') === 'approvals' ? 'approvals' : collect ? 'collect' : 'log');
  if (!full) return <PaymentsMiniDash initialStatus={params.get('status') ?? ''} />;
  const tabs: Array<[Tab, string]> = [['log', 'Payment log'], ...(approvals ? ([['approvals', 'Approvals']] as Array<[Tab, string]>) : []), ...(collect ? ([['collect', 'Rent collection']] as Array<[Tab, string]>) : [])];
  return (
    <div className="space-y-4">
      {tab !== 'collect' && <PageHeader title="Payments" icon={Banknote} />}
      {tabs.length > 1 && (
        <div role="tablist" aria-label="Payments" className="flex gap-1 overflow-x-auto rounded-xl bg-surface-sunken p-1">
          {tabs.map(([k, label]) => <button key={k} role="tab" type="button" aria-selected={tab === k} onClick={() => setTab(k)} className={`min-h-10 shrink-0 rounded-lg px-3 text-sm font-semibold ${tab === k ? 'bg-surface text-ink shadow-sm' : 'text-ink-muted'}`}>{label}</button>)}
        </div>
      )}
      {tab === 'log' && <FullLog />}
      {tab === 'approvals' && <ApprovalsQueue />}
      {tab === 'collect' && <LegacyPayments />}
    </div>
  );
};
export default PaymentsHub;
