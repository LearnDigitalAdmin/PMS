import React from 'react';
import { Link } from 'react-router-dom';
import { Chip } from '../../components/ui/states';
import { KES } from '../shared/data';
import type { PaymentRow } from '../../services/analytics/rows.ts';

import { STATUS_CHIP } from './paymentModel';

/** Full log rows show everything; mini rows show ONLY reference, tenant, unit, amount, date, method, status (agent / caretaker view). */
const PaymentsList: React.FC<{ rows: PaymentRow[]; mini?: boolean; showConflictLink?: boolean; actions?: (p: PaymentRow) => React.ReactNode }> = ({ rows, mini, showConflictLink, actions }) => (
  <ul className="divide-y divide-line-soft overflow-hidden rounded-2xl border border-line-soft bg-surface">
    {rows.map((p) => {
      const s = STATUS_CHIP[p.status];
      return (
        <li key={p.uid} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-sm">
          <div className="min-w-0 flex-1 basis-44">
            <p className="truncate font-semibold text-ink">{p.tenantName} <span className="font-normal text-ink-subtle">· Unit {p.unit}</span></p>
            <p className="truncate text-xs text-ink-subtle">{p.paymentDate} · {p.method}{p.reference ? ` · ${p.reference}` : ''}{!mini ? ` · ${p.propertyName}` : ''}</p>
          </div>
          <p className="w-28 text-right font-semibold tabular-nums text-ink">{KES(p.amount)}</p>
          <Chip tone={s.tone}>{s.label}</Chip>
          {!mini && p.hasOpenConflict && (showConflictLink ? <Link to="/logs"><Chip tone="bad">Conflict</Chip></Link> : <Chip tone="bad">Conflict</Chip>)}
          {actions?.(p)}
        </li>
      );
    })}
  </ul>
);
export default PaymentsList;
