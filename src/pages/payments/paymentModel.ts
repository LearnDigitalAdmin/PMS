import { usePermissions } from '../shared/ports';
import type { PaymentRow } from '../../services/analytics/rows.ts';

export const STATUS_CHIP: Record<PaymentRow['status'], { tone: 'good' | 'warn' | 'bad' | 'muted'; label: string }> = {
  applied: { tone: 'good', label: 'Applied' }, pending_approval: { tone: 'warn', label: 'Pending' }, held: { tone: 'bad', label: 'Held' }, reversed: { tone: 'muted', label: 'Reversed' },
};
/** Caretakers record cash that waits for approval. Derived from capabilities: can record, cannot approve, cannot edit tenants. */
export const useRecordsAsPending = () => { const { can } = usePermissions(); return can('payment.recordPending') && !can('payment.record'); };
