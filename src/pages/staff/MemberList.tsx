// Members grouped by role with suspend / reactivate / remove (each confirmed). Salary is shown only when staffPay returns it (staff.pay.view).
import React, { useState } from 'react';
import { memberService } from '../shared/ports';
import { api, KES, useAsync } from '../shared/data';
import { btnGhost, Chip, ConfirmDialog, EmptyState, ErrorState, SkeletonList } from '../../components/ui/states';
import { ROLE_LABEL } from './roles';
import type { PmsMember, PmsRole } from '../../types/multiuser.ts';

const MemberList: React.FC<{ roles: PmsRole[]; officeId?: string; refreshKey?: number; emptyHint?: string; canManage?: boolean }> = ({ roles, officeId, refreshKey, emptyHint, canManage = true }) => {
  const { data, loading, error, reload } = useAsync(async () => {
    const [members, pay, props] = await Promise.all([api.members(), api.staffPay(), api.properties()]);
    return { members, pay, props };
  }, [refreshKey]);
  const [target, setTarget] = useState<{ m: PmsMember; to: 'suspended' | 'removed' | 'active' } | null>(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const go = async () => { if (!target) return; setBusy(true); setErr(null); try { await memberService.setStatus(target.m.uid, target.to); setTarget(null); reload(); } catch { setErr('Could not change this member. Please try again.'); } finally { setBusy(false); } };
  if (loading && !data) return <SkeletonList rows={3} />;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  const rows = (data?.members ?? []).filter((m) => roles.includes(m.role) && (!officeId || m.officeId === officeId));
  if (rows.length === 0) return <EmptyState title="No one here yet" hint={emptyHint ?? 'Add a team member to get started.'} />;
  return (
    <>
      <ul className="divide-y divide-line-soft overflow-hidden rounded-2xl border border-line-soft bg-surface">
        {rows.map((m) => {
          const pay = data?.pay.find((p) => p.memberUid === m.uid); const assigned = (data?.props ?? []).filter((p) => p.assignedAgentUids.includes(m.uid));
          return (
            <li key={m.uid} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-sm">
              <div className="min-w-0 flex-1 basis-48">
                <p className="truncate font-semibold text-ink">{m.name} <Chip tone="brand">{ROLE_LABEL[m.role]}</Chip></p>
                <p className="truncate text-xs text-ink-subtle">{m.phone} · {m.email}{m.officeId !== 'HO' ? ` · ${m.officeId}` : ''}</p>
                {assigned.length > 0 && <p className="mt-1 flex flex-wrap gap-1">{assigned.map((p) => <Chip key={p.id}>{p.name}</Chip>)}</p>}
              </div>
              {pay && <p className="text-xs text-ink-muted">{KES(pay.amount)} / month · day {pay.payDay}</p>}
              <Chip tone={m.status === 'active' ? 'good' : 'warn'}>{m.status}</Chip>
              {canManage && (
                <span className="flex gap-2">
                  {m.status === 'active' ? <button type="button" className={btnGhost} onClick={() => setTarget({ m, to: 'suspended' })}>Suspend</button> : <button type="button" className={btnGhost} onClick={() => setTarget({ m, to: 'active' })}>Reactivate</button>}
                  <button type="button" className={btnGhost} onClick={() => setTarget({ m, to: 'removed' })}>Remove</button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <ConfirmDialog open={!!target} busy={busy} error={err} danger={target?.to !== 'active'} confirmLabel={target?.to === 'removed' ? 'Remove member' : target?.to === 'suspended' ? 'Suspend member' : 'Reactivate'}
        title={target?.to === 'removed' ? `Remove ${target.m.name}?` : target?.to === 'suspended' ? `Suspend ${target.m.name}?` : `Reactivate ${target?.m.name}?`}
        body={target?.to === 'removed' ? 'They lose access immediately and are taken off every property. Their past work stays in the audit log.' : target?.to === 'suspended' ? 'They are signed out and cannot use the app until you reactivate them.' : 'They can use the app again.'}
        onConfirm={go} onCancel={() => setTarget(null)} />
    </>
  );
};
export default MemberList;
