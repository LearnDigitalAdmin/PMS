import React from 'react';
import { Chip } from '../../components/ui/states';
import type { TenantScore } from '../../services/analytics/tenantScore.ts';

const TONE = { Excellent: 'good', Good: 'brand', Watch: 'warn', 'At risk': 'bad' } as const;

/** Score + band chip. "Low data" is shown when fewer than 3 invoices back the score; "No score" when nothing is due yet. */
const ScoreBadge: React.FC<{ score: TenantScore }> = ({ score }) => {
  if (score.score === null || score.band === null) return <Chip tone="muted" title="No invoice has fallen due yet">No score</Chip>;
  return (
    <Chip tone={TONE[score.band]} title={score.lowData ? `Based on only ${score.invoices} invoice${score.invoices === 1 ? '' : 's'}` : `Based on ${score.invoices} invoices`}>
      {score.score} · {score.band}{score.lowData ? ' (low data)' : ''}
    </Chip>
  );
};
export default ScoreBadge;
