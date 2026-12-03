// An agent's own dashboard (agency, assigned properties) and the caretaker's limited one (assigned properties, pending payments, move-outs).
import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Home, Receipt } from 'lucide-react';
import PageHeader from '../../components/ui/PageHeader';
import { btnPrimary, ErrorState, KpiCard, Section, SkeletonCards } from '../../components/ui/states';
import { api, KES, pct, thisMonth, today, useAsync } from '../shared/data';
import { usePermissions, useSession } from '../shared/ports';
import { arrearsAgeing } from '../../services/analytics/ageing.ts';
import { collectionRate } from '../../services/analytics/propertyEconomics.ts';
import PaymentsList from '../payments/PaymentsList';
import RecordPaymentModal from '../payments/RecordPaymentModal';
import { useRecordsAsPending } from '../payments/paymentModel';
import { AgeingBars } from './AgencyDashboard';
import SplitCards from './SplitCards';

const AgentDashboard: React.FC = () => {
  const { me } = useSession(); const { can } = usePermissions(); const pendingMode = useRecordsAsPending(); const [rec, setRec] = useState(false); const caretaker = !can('tenant.edit');
  const { data, loading, error, reload } = useAsync(async () => {
    const [props, tenants, invoices, payments, moveOuts] = await Promise.all([api.properties(), api.tenants(), caretaker ? Promise.resolve([]) : api.invoices({ month: thisMonth() }), api.payments(), api.moveOuts()]);
    return { props, tenants, invoices, payments, moveOuts };
  }, []);
  const k = useMemo(() => {
    if (!data) return null; const expected = data.invoices.reduce((s, i) => s + i.total, 0), collected = data.invoices.reduce((s, i) => s + i.amountPaid, 0);
    return { expected, collected, ageing: arrearsAgeing(data.invoices.map((i) => ({ balance: i.total - i.amountPaid, dueDate: i.dueDate })), today()), arrears: data.tenants.reduce((s, t) => s + t.balance, 0) };
  }, [data]);
  return (
    <div className="space-y-4">
      <PageHeader title={`Hello, ${me.name.split(' ')[0]}`} subtitle={caretaker ? 'Your properties' : 'Your portfolio'} icon={Home} />
      {(can('payment.record') || can('payment.recordPending')) && <button type="button" className={btnPrimary} onClick={() => setRec(true)}><Receipt className="h-4 w-4" />{pendingMode ? 'Record cash' : 'Record payment'}</button>}
      {loading && !data ? <SkeletonCards /> : error ? <ErrorState message={error} onRetry={reload} /> : !data || !k ? null : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiCard label="Properties" value={data.props.length} to="/properties" />
            <KpiCard label="Tenants" value={data.tenants.length} to="/tenants" />
            {!caretaker && <KpiCard label="Collected this month" value={KES(k.collected)} sub={`${pct(collectionRate(k.collected, k.expected))} of ${KES(k.expected)}`} to="/payments" tone="good" />}
            {!caretaker && <KpiCard label="Arrears" value={KES(k.arrears)} to="/tenants?status=arrears" tone={k.arrears > 0 ? 'bad' : 'good'} />}
            {caretaker && <KpiCard label="Pending payments" value={data.payments.filter((p) => p.status === 'pending_approval').length} to="/payments?status=pending_approval" tone="warn" />}
            {caretaker && <KpiCard label="Move-out requests" value={data.moveOuts.filter((m) => m.status === 'pending').length} to="/move-outs" />}
          </div>
          {!caretaker && <SplitCards />}
          <div className="grid gap-4 lg:grid-cols-2">
            {!caretaker && <Section title="Arrears by age"><AgeingBars a={k.ageing} /></Section>}
            <Section title="Recent payments" action={<Link to="/payments" className="text-xs text-brand-600 hover:underline">All</Link>}>
              {data.payments.length === 0 ? <p className="text-sm text-ink-muted">No payments yet.</p> : <PaymentsList rows={data.payments.slice(0, 5)} mini />}
            </Section>
          </div>
        </>
      )}
      {rec && <RecordPaymentModal onClose={() => setRec(false)} onDone={() => { setRec(false); reload(); }} />}
    </div>
  );
};
export default AgentDashboard;
