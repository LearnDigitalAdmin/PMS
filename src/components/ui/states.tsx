// Shared building blocks for the multi-user screens: loading, empty, error, confirm and KPI states.
import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Inbox, Loader2 } from 'lucide-react';

export const inputCls = 'w-full rounded-xl border border-line bg-surface px-3 py-2.5 text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:ring-2 focus:ring-brand-500 disabled:opacity-60';
export const btnPrimary = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50';
export const btnGhost = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-line bg-surface px-4 py-2 text-sm font-semibold text-ink-muted hover:bg-surface-sunken disabled:opacity-50';
export const btnDanger = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50';
export const cardCls = 'rounded-2xl border border-line-soft bg-surface p-4 sm:p-5';

export const Skeleton: React.FC<{ className?: string }> = ({ className = 'h-4 w-full' }) => <div aria-hidden="true" className={`animate-pulse rounded-lg bg-surface-sunken ${className}`} />;
export const SkeletonList: React.FC<{ rows?: number }> = ({ rows = 5 }) => (
  <div role="status" aria-label="Loading" className="space-y-3">{Array.from({ length: rows }, (_, i) => <Skeleton key={i} className="h-16 w-full rounded-2xl" />)}</div>
);
export const SkeletonCards: React.FC<{ n?: number }> = ({ n = 4 }) => (
  <div role="status" aria-label="Loading" className="grid grid-cols-2 gap-3 lg:grid-cols-4">{Array.from({ length: n }, (_, i) => <Skeleton key={i} className="h-24 rounded-2xl" />)}</div>
);

export const EmptyState: React.FC<{ title: string; hint?: string; action?: React.ReactNode; icon?: React.ElementType }> = ({ title, hint, action, icon: Icon = Inbox }) => (
  <div className="rounded-2xl border border-dashed border-line p-8 text-center sm:p-10">
    <Icon className="mx-auto mb-2 h-8 w-8 text-ink-faint" aria-hidden="true" />
    <p className="font-semibold text-ink">{title}</p>
    {hint && <p className="mx-auto mt-1 max-w-md text-sm text-ink-muted">{hint}</p>}
    {action && <div className="mt-4 flex justify-center">{action}</div>}
  </div>
);

export const ErrorState: React.FC<{ message: string; onRetry?: () => void }> = ({ message, onRetry }) => (
  <div role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-500/25 dark:bg-red-500/10 dark:text-red-300">
    <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" /><span className="min-w-0 flex-1">{message}</span>
    {onRetry && <button type="button" onClick={onRetry} className={btnGhost}>Try again</button>}
  </div>
);

export const Inline: React.FC<{ tone: 'error' | 'ok' | 'warn' | 'info'; children: React.ReactNode }> = ({ tone, children }) => {
  const c = { error: 'border-red-200 bg-red-50 text-red-700 dark:border-red-500/25 dark:bg-red-500/10 dark:text-red-300', ok: 'border-green-200 bg-green-50 text-green-800 dark:border-green-500/25 dark:bg-green-500/10 dark:text-green-300',
    warn: 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/25 dark:bg-amber-500/10 dark:text-amber-300', info: 'border-line bg-surface-sunken text-ink-muted' }[tone];
  return <div role={tone === 'error' ? 'alert' : 'status'} className={`rounded-xl border p-3 text-sm ${c}`}>{children}</div>;
};

export const Chip: React.FC<{ tone?: 'good' | 'bad' | 'warn' | 'muted' | 'brand'; children: React.ReactNode; title?: string }> = ({ tone = 'muted', children, title }) => {
  const c = { good: 'bg-green-100 text-green-800 dark:bg-green-500/15 dark:text-green-300', bad: 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300', warn: 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300',
    muted: 'bg-surface-sunken text-ink-muted', brand: 'bg-brand-50 text-brand-700 dark:bg-brand-500/15 dark:text-brand-300' }[tone];
  return <span title={title} className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${c}`}>{children}</span>;
};

export const Field: React.FC<{ id: string; label: string; hint?: string; error?: string; children: React.ReactNode }> = ({ id, label, hint, error, children }) => (
  <div>
    <label htmlFor={id} className="mb-1 block text-xs font-semibold text-ink-muted">{label}</label>
    {children}
    {hint && !error && <p className="mt-1 text-xs text-ink-subtle">{hint}</p>}
    {error && <p role="alert" className="mt-1 text-xs text-red-600">{error}</p>}
  </div>
);

/** Every number on a dashboard is a link to the filtered list behind it. */
export const KpiCard: React.FC<{ label: string; value: React.ReactNode; sub?: string; to?: string; tone?: 'default' | 'good' | 'bad' | 'warn' }> = ({ label, value, sub, to, tone = 'default' }) => {
  const color = { default: 'text-ink', good: 'text-green-600 dark:text-green-400', bad: 'text-red-600 dark:text-red-400', warn: 'text-amber-600 dark:text-amber-400' }[tone];
  const body = (<><p className="truncate text-xs font-medium text-ink-subtle">{label}</p><p className={`mt-1 truncate text-xl font-bold tabular-nums sm:text-2xl ${color}`}>{value}</p>{sub && <p className="mt-0.5 truncate text-xs text-ink-subtle">{sub}</p>}</>);
  const cls = 'block min-w-0 rounded-2xl border border-line-soft bg-surface p-3 sm:p-4';
  return to ? <Link to={to} className={`${cls} transition-colors hover:bg-surface-sunken focus:outline-none focus:ring-2 focus:ring-brand-500`}>{body}</Link> : <div className={cls}>{body}</div>;
};

export const Section: React.FC<{ title: string; action?: React.ReactNode; children: React.ReactNode }> = ({ title, action, children }) => (
  <section className={cardCls} aria-label={title}>
    <div className="mb-3 flex items-center justify-between gap-2"><h2 className="text-base font-bold text-ink">{title}</h2>{action}</div>{children}
  </section>
);

/** Confirmation dialog. With `noteMin` the confirm button stays disabled until a note of that length is typed. */
export const ConfirmDialog: React.FC<{
  open: boolean; title: string; body?: React.ReactNode; confirmLabel?: string; danger?: boolean; noteMin?: number; noteLabel?: string; busy?: boolean; error?: string | null;
  onConfirm: (note: string) => void; onCancel: () => void; children?: React.ReactNode;
}> = ({ open, title, body, confirmLabel = 'Confirm', danger, noteMin, noteLabel = 'Note (required)', busy, error, onConfirm, onCancel, children }) => {
  const [note, setNote] = useState(''); const first = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (open) { setNote(''); setTimeout(() => first.current?.focus(), 0); } }, [open]);
  useEffect(() => { if (!open) return; const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onCancel(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [open, busy, onCancel]);
  if (!open) return null;
  const blocked = busy || (noteMin !== undefined && note.trim().length < noteMin);
  return (
    <div className="ui-modal-backdrop z-[9998]" role="dialog" aria-modal="true" aria-label={title}>
      <div className="ui-modal ui-modal-sm"><div className="ui-modal-body space-y-3">
        <h3 className="text-lg font-semibold text-ink">{title}</h3>
        {body && <div className="text-sm text-ink-muted">{body}</div>}
        {children}
        {noteMin !== undefined && (<Field id="confirm-note" label={noteLabel} hint={`At least ${noteMin} characters.`}><textarea id="confirm-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} className={inputCls} /></Field>)}
        {error && <Inline tone="error">{error}</Inline>}
        <div className="flex justify-end gap-2 pt-1">
          <button ref={first} type="button" className={btnGhost} onClick={onCancel} disabled={busy}>Cancel</button>
          <button type="button" className={danger ? btnDanger : btnPrimary} disabled={blocked} onClick={() => onConfirm(note.trim())}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}{confirmLabel}</button>
        </div>
      </div></div>
    </div>
  );
};

export const Modal: React.FC<{ title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }> = ({ title, onClose, children, wide }) => {
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return (
    <div className="ui-modal-backdrop z-[9997]" role="dialog" aria-modal="true" aria-label={title}>
      <div className={`ui-modal ${wide ? '' : 'ui-modal-sm'} max-h-[92vh] overflow-y-auto`}><div className="ui-modal-body space-y-3">
        <div className="flex items-center justify-between gap-2"><h3 className="text-lg font-semibold text-ink">{title}</h3><button type="button" onClick={onClose} aria-label="Close" className="rounded-lg px-2 py-1 text-ink-muted hover:bg-surface-sunken">✕</button></div>
        {children}
      </div></div>
    </div>
  );
};
