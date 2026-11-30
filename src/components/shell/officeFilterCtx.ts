import { createContext, useContext } from 'react';

export interface OfficeFilterValue { officeId: string | undefined; setOfficeId: (id: string | undefined) => void }
export const OfficeFilterCtx = createContext<OfficeFilterValue>({ officeId: undefined, setOfficeId: () => {} });
export const useOfficeFilter = () => useContext(OfficeFilterCtx);
