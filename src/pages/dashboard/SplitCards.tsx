// Who takes what this month, straight from the accounting engine.
import React from 'react';
import { useAuth } from '../../components/auh/AuthWrapper';
import { KpiCard } from '../../components/ui/states';
import { KES, thisMonth, useAsync } from '../shared/data';
import { accountingScoped } from '../shared/ports';

const SplitCards: React.FC<{ officeId?: string }> = ({ officeId }) => {
  const { user } = useAuth();
  const { data } = useAsync(() => accountingScoped.getPortfolioMonth(Number(user?.id), thisMonth(), undefined, { officeId }), [user?.id, officeId]);
  if (!data) return null;
  return (
    <div className="grid grid-cols-2 gap-3">
      <KpiCard label="Due to landlords" value={KES(data.reduce((s, v) => s + v.funds.owedToLandlord, 0))} />
      <KpiCard label="Agency share" value={KES(data.reduce((s, v) => s + v.agent.totalIncome, 0))} sub="Net commission + fees and charges" />
    </div>
  );
};
export default SplitCards;
