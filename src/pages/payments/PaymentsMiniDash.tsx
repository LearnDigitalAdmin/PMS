// Agent / caretaker payments view: reference, tenant, unit, amount, date, method, status only. Caretakers "Record cash" (pending).
import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import PageHeader, { HeaderAction } from '../../components/ui/PageHeader';
import { EmptyState, ErrorState, inputCls, SkeletonList } from '../../components/ui/states';
import { api, useAsync } from '../shared/data';
import { usePermissions } from '../shared/ports';
import PaymentsList from './PaymentsList';
import RecordPaymentModal from './RecordPaymentModal';
import { useRecordsAsPending } from './paymentModel';

const PaymentsMiniDash: React.FC<{ initialStatus?: string }> = ({ initialStatus = '' }) => {
  const { can } = usePermissions(); const pendingMode = useRecordsAsPending(); const [status, setStatus] = useState(initialStatus); const [rec, setRec] = useState(false);
  const { data, loading, error, reload } = useAsync(() => api.payments({ status: status || undefined }), [status]);
  return (
    <div className="space-y-4">
      <PageHeader title={pendingMode ? 'Pending payments' : 'Payments'} subtitle={data ? `${data.length} shown` : undefined}
        actions={(can('payment.record') || can('payment.recordPending')) ? <HeaderAction icon={Plus} label={pendingMode ? 'Record cash' : 'Record payment'} variant="primary" showLabel onClick={() => setRec(true)} /> : undefined} />
      <select aria-label="Status" className={`${inputCls} sm:w-56`} value={status} onChange={(e) => setStatus(e.target.value)}>
        <option value="">All statuses</option><option value="pending_approval">Pending</option><option value="applied">Applied</option><option value="reversed">Reversed</option>
      </select>
      {loading && !data ? <SkeletonList /> : error ? <ErrorState message={error} onRetry={reload} /> : !data || data.length === 0 ? <EmptyState title="No payments yet" hint={pendingMode ? 'Cash you record shows here until it is approved.' : 'Payments on your properties show here.'} /> : <PaymentsList rows={data} mini />}
      {rec && <RecordPaymentModal onClose={() => setRec(false)} onDone={() => { setRec(false); reload(); }} />}
    </div>
  );
};
export default PaymentsMiniDash;
