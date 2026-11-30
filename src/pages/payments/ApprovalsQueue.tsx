// Pending payments recorded by caretakers, waiting for a manager / owner / office admin.
import React, { useState } from 'react';
import { Check, X } from 'lucide-react';
import { moneyPort, usePermissions } from '../shared/ports';
import { api, useAsync } from '../shared/data';
import { btnGhost, btnPrimary, ConfirmDialog, EmptyState, ErrorState, SkeletonList } from '../../components/ui/states';
import PaymentsList from './PaymentsList';
import type { PaymentRow } from '../../services/analytics/rows.ts';

const ApprovalsQueue: React.FC<{ onChanged?: () => void }> = ({ onChanged }) => {
  const { can } = usePermissions(); const { data, loading, error, reload } = useAsync(() => api.payments({ status: 'pending_approval' }), []);
  const [busyId, setBusyId] = useState<string | null>(null); const [msg, setMsg] = useState<string | null>(null); const [rejecting, setRejecting] = useState<PaymentRow | null>(null); const [rejErr, setRejErr] = useState<string | null>(null);
  const done = () => { reload(); onChanged?.(); };
  const approve = async (p: PaymentRow) => { setBusyId(p.uid); setMsg(null); try { await moneyPort.approvePending(p.uid); done(); } catch { setMsg('Could not approve. Please try again.'); } finally { setBusyId(null); } };
  const reject = async (note: string) => { if (!rejecting) return; setBusyId(rejecting.uid); setRejErr(null); try { await moneyPort.reversePayment(rejecting.uid, note); setRejecting(null); done(); } catch { setRejErr('Could not reject. Please try again.'); } finally { setBusyId(null); } };
  if (loading && !data) return <SkeletonList rows={3} />;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data || data.length === 0) return <EmptyState title="Nothing waiting" hint="Cash recorded by caretakers appears here for approval." />;
  return (
    <div className="space-y-3">
      {msg && <ErrorState message={msg} />}
      <PaymentsList rows={data} actions={(p) => (
        <span className="ml-auto flex gap-2">
          {can('payment.approve', { officeId: p.officeId, propertyId: p.propertyId }) && <button type="button" className={btnPrimary} disabled={busyId === p.uid} onClick={() => approve(p)}><Check className="h-4 w-4" />Approve</button>}
          {can('invoice.reverse', { officeId: p.officeId, propertyId: p.propertyId }) && <button type="button" className={btnGhost} disabled={busyId === p.uid} onClick={() => setRejecting(p)}><X className="h-4 w-4" />Reject</button>}
        </span>
      )} />
      <ConfirmDialog open={!!rejecting} danger noteMin={5} noteLabel="Why is it rejected?" title="Reject this payment?" body="It will be reversed and will not count toward the invoice." confirmLabel="Reject payment" busy={!!busyId} error={rejErr} onConfirm={reject} onCancel={() => setRejecting(null)} />
    </div>
  );
};
export default ApprovalsQueue;
