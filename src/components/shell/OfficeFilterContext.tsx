import React, { useMemo, useState } from 'react';
import { OfficeFilterCtx as C, type OfficeFilterValue as Ctx } from './officeFilterCtx';
const KEY = 'officeFilter';

/** Header office switcher state. `undefined` = all offices. Screens pass it to scoped reads. */
export const OfficeFilterProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [officeId, set] = useState<string | undefined>(() => { try { return sessionStorage.getItem(KEY) || undefined; } catch { return undefined; } });
  const value = useMemo<Ctx>(() => ({ officeId, setOfficeId: (id) => { set(id); try { if (id) sessionStorage.setItem(KEY, id); else sessionStorage.removeItem(KEY); } catch { /* private mode */ } } }), [officeId]);
  return <C.Provider value={value}>{children}</C.Provider>;
};
