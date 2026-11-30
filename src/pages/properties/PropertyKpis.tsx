// Agency economics for one property: occupancy, vacancy loss, collection rate, ageing, days to pay, on-time rate, costs, profit.
// Cash is the accounting engine's (accountingScoped.getPropertyMonth); this file only derives the analytics around it.
import React, { useMemo } from 'react';
import { ErrorState, KpiCard, Section, SkeletonCards } from '../../components/ui/states';
import { api, KES, pct, today, useAsync } from '../shared/data';
import { accountingScoped, useSession } from '../shared/ports';
import { factsByTenant } from '../shared/tenantFacts';
import { arrearsAgeing } from '../../services/analytics/ageing.ts';
import { occupancyRate, vacancyLoss } from '../../services/analytics/occupancy.ts';
import { avgDaysToPay, dueInvoices, onTimeRate } from '../../services/analytics/paymentPattern.ts';
import { agencyProfit, allocateSalary, collectionRate } from '../../services/analytics/propertyEconomics.ts';
import { AgeingBars } from '../dashboard/AgencyDashboard';

const PropertyKpis: React.FC<{ propertyId: number; month: string }> = ({ propertyId, month }) => {
  const { accountType } = useSession();
  const { data, loading, error, reload } = useAsync(async () => {
    const [props, invoices, payments, tenants, pay, view] = await Promise.all([api.properties(), api.invoices({ propertyId }), api.payments({ propertyId }), api.tenants({ propertyId }), api.staffPay(), accountingScoped.getPropertyMonth(propertyId, month)]);
    return { props, invoices, payments, tenants, pay, view };
  }, [propertyId, month]);
  const k = useMemo(() => {
    if (!data) return null; const p = data.props.find((x) => x.id === propertyId); if (!p) return null;
    const facts = [...factsByTenant(data.invoices, data.payments).values()].flat(); const asOf = today();
    const cur = data.invoices.filter((i) => i.billingMonth === month); const invoiced = cur.reduce((s, i) => s + i.total, 0);
    const collected = data.view?.totals.collected ?? cur.reduce((s, i) => s + i.amountPaid, 0);
    const officeUnits = data.props.filter((x) => x.officeId === p.officeId).reduce((s, x) => s + x.units.length, 0);
    const salaryPool = data.pay.filter((s) => s.officeId === p.officeId && s.costCentre === 'office').reduce((s, x) => s + x.amount, 0);
    const salary = allocateSalary(salaryPool, p.units.length, officeUnits); const net = data.view?.agent.netCommission ?? 0; const collectionCost = data.view?.agent.collectionCost ?? 0;
    return { occ: occupancyRate(p.units), vacancy: vacancyLoss(p.units), rate: collectionRate(collected, invoiced), collected, invoiced, days: avgDaysToPay(dueInvoices(facts, asOf)), onTime: onTimeRate(facts, asOf),
      ageing: arrearsAgeing(data.invoices.map((i) => ({ balance: i.total - i.amountPaid, dueDate: i.dueDate })), asOf), salary, net, collectionCost, profit: agencyProfit({ netCommission: net, propertyCosts: 0, allocatedSalary: salary }), salaryVisible: data.pay.length > 0 };
  }, [data, propertyId, month]);
  if (accountType !== 'agency') return null;
  if (loading && !data) return <SkeletonCards />;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!k) return null;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard label="Occupancy" value={pct(k.occ)} sub={`${KES(k.vacancy)} vacancy loss / month`} />
        <KpiCard label="Collection rate" value={pct(k.rate)} sub={`${KES(k.collected)} of ${KES(k.invoiced)}`} tone={k.rate >= 0.9 ? 'good' : k.rate >= 0.6 ? 'warn' : 'bad'} />
        <KpiCard label="Avg days to pay" value={k.days.toFixed(1)} sub={`${pct(k.onTime)} on time`} />
        <KpiCard label="Profit" value={KES(k.profit)} sub={k.salaryVisible ? `After ${KES(k.salary)} salary share` : 'Before salaries'} tone={k.profit >= 0 ? 'good' : 'bad'} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Arrears by age"><AgeingBars a={k.ageing} /></Section>
        <Section title="Costs and profit">
          <dl className="space-y-1.5 text-sm">
            <div className="flex justify-between"><dt className="text-ink-muted">Net commission</dt><dd className="tabular-nums">{KES(k.net)}</dd></div>
            <div className="flex justify-between"><dt className="text-ink-muted">Collection cost (already in net)</dt><dd className="tabular-nums">{KES(k.collectionCost)}</dd></div>
            <div className="flex justify-between"><dt className="text-ink-muted">Allocated salary</dt><dd className="tabular-nums">{k.salaryVisible ? `− ${KES(k.salary)}` : 'Not visible'}</dd></div>
            <div className="flex justify-between border-t border-line pt-2 font-bold"><dt>Profit</dt><dd className="tabular-nums">{KES(k.profit)}</dd></div>
          </dl>
        </Section>
      </div>
    </div>
  );
};
export default PropertyKpis;
