import React from 'react';
import { DoorOpen } from 'lucide-react';
import PageHeader from '../../components/ui/PageHeader';
import { api, useAsync } from '../shared/data';
import { useOfficeFilter } from '../../components/shell/officeFilterCtx';
import { ErrorState, SkeletonList } from '../../components/ui/states';
import { EmptyMoveOuts, MoveOutCard } from './MoveOutPanel';

/** Move-out requests in scope: caretakers see what they raised, approvers see what needs a decision. */
const MoveOuts: React.FC = () => {
  const { officeId } = useOfficeFilter();
  const { data: all, loading, error, reload } = useAsync(() => api.moveOuts(), []);
  const data = all && officeId ? all.filter((m) => (m.officeId ?? 'HO') === officeId) : all;
  const pending = (data ?? []).filter((m) => m.status === 'pending'); const done = (data ?? []).filter((m) => m.status !== 'pending');
  return (
    <div className="space-y-4">
      <PageHeader title="Move-out requests" subtitle={`${pending.length} waiting`} icon={DoorOpen} />
      {loading && !data ? <SkeletonList rows={3} /> : error ? <ErrorState message={error} onRetry={reload} /> : (data ?? []).length === 0 ? <EmptyMoveOuts /> : (
        <>
          <ul className="space-y-2">{pending.map((m) => <MoveOutCard key={m.id} r={m} showTenant onChanged={reload} />)}</ul>
          {done.length > 0 && (<><h2 className="pt-2 text-sm font-bold text-ink-muted">Decided</h2><ul className="space-y-2">{done.map((m) => <MoveOutCard key={m.id} r={m} showTenant onChanged={reload} />)}</ul></>)}
        </>
      )}
    </div>
  );
};
export default MoveOuts;
