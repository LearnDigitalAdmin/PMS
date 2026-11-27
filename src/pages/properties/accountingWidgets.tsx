// Small shared pieces of the property accounting screens (economics tab, transcript tab, customize dialog), so the same
// number is always presented the same way: the landlord's payout, the bills switch, the month switcher.
import React from 'react';
import { ChevronLeft, ChevronRight, Info } from 'lucide-react';
import Money from '../../components/ui/Money';
import { formatKES } from '../../utils/FormatUtils';
import type { PropertyMonthResult } from '../../services/accounting/rentAccounting';
import { monthLabel, shiftMonth } from './monthUtils';

export const MonthSwitcher: React.FC<{ month: string; onChange: (m: string) => void; className?: string }> = ({ month, onChange, className }) => (
  <div className={`inline-flex items-center gap-1 rounded-xl border border-line bg-surface p-1 ${className ?? ''}`}>
    <button type="button" aria-label="Previous month" onClick={() => onChange(shiftMonth(month, -1))}
      className="p-1.5 rounded-lg text-ink-muted hover:bg-surface-muted"><ChevronLeft className="w-4 h-4" /></button>
    <span className="min-w-[8.5rem] text-center text-sm font-semibold text-ink" aria-live="polite">{monthLabel(month)}</span>
    <button type="button" aria-label="Next month" onClick={() => onChange(shiftMonth(month, 1))}
      className="p-1.5 rounded-lg text-ink-muted hover:bg-surface-muted"><ChevronRight className="w-4 h-4" /></button>
  </div>
);

/** On/off switch: are the bills collected from tenants added to what the landlord receives? */
export const BillsSwitch: React.FC<{
  checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; billsCollected: number; hint?: string;
}> = ({ checked, onChange, disabled, billsCollected, hint }) => (
  <div className={`rounded-xl border border-line bg-surface p-3 sm:p-4 ${disabled ? 'opacity-70' : ''}`}>
    <div className="flex items-start gap-3">
      <button
        type="button" role="switch" aria-checked={checked} aria-label="Include bills in the landlord's payout" disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${checked ? 'bg-green-600' : 'bg-surface-sunken border border-line'}`}
      >
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${checked ? 'left-[1.375rem]' : 'left-0.5'}`} />
      </button>
      <div className="min-w-0">
        <p className="text-sm font-semibold text-ink">Include bills in the landlord's payout</p>
        <p className="text-xs text-ink-muted mt-0.5">
          {billsCollected > 0
            ? (checked
              ? `The ${formatKES(billsCollected)} of water, power and other bills collected is added to what the landlord receives.`
              : `The ${formatKES(billsCollected)} of bills collected is not paid to the landlord: they receive the rent less commission and agreed costs only.`)
            : 'No bills were collected this month. This choice applies when they are.'}
        </p>
        <p className="text-xs font-semibold text-brand-600 dark:text-brand-400 mt-1">Commission is never charged on bills.</p>
        {hint && <p className="text-xs text-ink-subtle mt-1">{hint}</p>}
      </div>
    </div>
  </div>
);

/** The amount to pay the landlord, and exactly how it is made up. Never shows a transaction or platform fee: they are the agent's. */
export const PayToLandlordCard: React.FC<{ view: PropertyMonthResult; compact?: boolean }> = ({ view, compact }) => {
  const s = view.statement;
  return (
    <div className="rounded-2xl bg-gradient-to-br from-emerald-600 to-teal-700 text-white p-4 sm:p-6 shadow-sm">
      <p className="text-xs sm:text-sm font-semibold uppercase tracking-wide text-emerald-100">Pay to landlord</p>
      <div className={`${compact ? 'text-3xl' : 'text-3xl sm:text-5xl'} font-bold mt-1`} aria-label={`Pay to landlord ${formatKES(s.netPayable)}`}>
        <Money value={s.netPayable} />
      </div>
      <p className="text-xs sm:text-sm text-emerald-100 mt-1">
        Rent collected − commission − agreed costs{view.includeBills ? ' + bills collected' : ''}
      </p>
      <dl className="mt-4 divide-y divide-white/15 rounded-xl bg-white/10 text-sm">
        {s.lines.map((l) => (
          <div key={l.key} className="flex items-start justify-between gap-3 px-3 py-2">
            <dt className="min-w-0">
              <span className="block">{l.label}</span>
              {l.type === 'rent' && view.commissionRatePct > 0 && <span className="block text-[11px] text-emerald-100/80">Commission is charged on this</span>}
              {(l.type === 'water' || l.type === 'power' || l.type === 'other') && <span className="block text-[11px] text-emerald-100/80">No commission on bills</span>}
              {l.type === 'agreed' && <span className="block text-[11px] text-emerald-100/80">{l.retainedByAgent ? 'Agent fee' : 'Paid to a third party for the landlord'}</span>}
            </dt>
            <dd className="shrink-0 tabular-nums font-semibold">{l.kind === 'deduction' ? '−' : '+'} {formatKES(l.amount)}</dd>
          </div>
        ))}
      </dl>
      {!compact && (
        <p className="mt-3 flex items-start gap-1.5 text-[11px] text-emerald-100/90">
          <Info className="w-3.5 h-3.5 shrink-0 mt-px" />
          Transaction and platform fees are never taken from the landlord. They come out of the agent's commission.
        </p>
      )}
    </div>
  );
};

export const Stat: React.FC<{ label: string; value: React.ReactNode; tone?: 'default' | 'good' | 'bad' | 'muted'; sub?: string }> = ({ label, value, tone = 'default', sub }) => {
  const color = tone === 'good' ? 'text-green-600 dark:text-green-400' : tone === 'bad' ? 'text-red-600 dark:text-red-400' : tone === 'muted' ? 'text-ink-muted' : 'text-ink';
  return (
    <div className="rounded-xl border border-line-soft bg-surface p-3 sm:p-4">
      <p className="text-xs text-ink-muted">{label}</p>
      <p className={`text-lg sm:text-xl font-bold mt-0.5 tabular-nums ${color}`}>{value}</p>
      {sub && <p className="text-[11px] text-ink-subtle mt-0.5">{sub}</p>}
    </div>
  );
};
