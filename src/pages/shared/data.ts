// The ONE place where AI1's loosely-typed `scoped.*` ports are cast to the row shapes the screens use (contract section 14 types them `Promise<...>`).
import { useCallback, useEffect, useRef, useState } from 'react';
import { accountingScoped, conflictService, memberService, moneyPort, scoped } from './ports';
import type { InvoiceRow, MoveOutRow, PaymentRow, PropertyRow, TenantRow } from '../../services/analytics/rows.ts';
import type { AuditEntry, PmsMember, Rollup, StaffPay, SyncConflict } from '../../types/multiuser.ts';
import { SYNCED_EVENT } from '../../services/sync/SyncCoordinator';

const cast = <T,>(p: Promise<unknown>) => p as Promise<T>;
export const api = {
  properties: (f?: { officeId?: string }) => cast<PropertyRow[]>(scoped.properties(f)),
  tenants: (f?: { propertyId?: number; officeId?: string; status?: string; q?: string }) => cast<TenantRow[]>(scoped.tenants(f)),
  invoices: (f?: { tenantId?: number; propertyId?: number; officeId?: string; month?: string }) => cast<InvoiceRow[]>(scoped.invoices(f)),
  payments: (f?: { tenantId?: number; propertyId?: number; officeId?: string; status?: string; q?: string }) => cast<PaymentRow[]>(scoped.payments(f)),
  rollups: (period: string, kind: 'office' | 'agent') => cast<Rollup[]>(scoped.rollups(period, kind)),
  audit: (f?: { actor?: string; officeId?: string; entityKind?: string; from?: string; to?: string }) => cast<AuditEntry[]>(scoped.audit(f)),
  members: () => cast<PmsMember[]>(memberService.list()),
  staffPay: (uid?: string) => cast<StaffPay[]>(memberService.staffPay(uid)),
  openConflicts: () => cast<SyncConflict[]>(conflictService.listOpen()),
  moveOuts: (status?: 'pending' | 'confirmed' | 'rejected') => cast<MoveOutRow[]>(moveOutPort.list(status)),
};
import { moveOutPort } from './ports';
export { accountingScoped, moneyPort };

export interface AsyncState<T> { data: T | null; loading: boolean; error: string | null; reload: () => void }
/** Loads on mount and whenever `deps` change; reloads on SyncCoordinator's synced event. Stale responses are dropped. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[], opts: { refreshOnSync?: boolean } = { refreshOnSync: true }): AsyncState<T> {
  const [state, setState] = useState<{ data: T | null; loading: boolean; error: string | null }>({ data: null, loading: true, error: null });
  const seq = useRef(0); const fnRef = useRef(fn); fnRef.current = fn;
  const run = useCallback((silent = false) => {
    const mine = ++seq.current;
    if (!silent) setState((s) => ({ ...s, loading: true, error: null }));
    fnRef.current().then((data) => { if (mine === seq.current) setState({ data, loading: false, error: null }); })
      .catch((e) => { if (mine === seq.current) setState((s) => ({ ...s, loading: false, error: e instanceof Error && e.message ? 'Could not load this. Please try again.' : 'Could not load this.' })); });
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { run(); }, deps);
  useEffect(() => {
    if (!opts.refreshOnSync) return; const on = () => run(true);
    window.addEventListener(SYNCED_EVENT, on); return () => window.removeEventListener(SYNCED_EVENT, on);
  }, [run, opts.refreshOnSync]);
  return { ...state, reload: () => run() };
}

export const KES = (n: number | null | undefined) => `KES ${Math.round(n ?? 0).toLocaleString('en-KE')}`;
export const pct = (r: number) => `${Math.round(r * 100)}%`;
export const today = () => new Date().toISOString().slice(0, 10);
export const thisMonth = () => today().slice(0, 7);

/** Open conflicts for the banner, nav badge and dashboards, via the contract ports only (listOpen + subscribe). */
export function useOpenConflicts(enabled = true) {
  const [list, setList] = useState<SyncConflict[]>([]);
  useEffect(() => {
    if (!enabled) { setList([]); return; }
    let alive = true; const load = () => { conflictService.listOpen().then((l) => { if (alive) setList(l as SyncConflict[]); }).catch(() => {}); };
    load(); const off = conflictService.subscribe(load);
    return () => { alive = false; off(); };
  }, [enabled]);
  return list;
}
