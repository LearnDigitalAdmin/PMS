// The accountant's own layout: HO accounting only, no property or tenant screens, no sidebar.
import React from 'react';
import { Route, Routes, Navigate } from 'react-router-dom';
import { Calculator, LogOut } from 'lucide-react';
import { useAuth } from '../auh/AuthWrapper';
import { useSession } from '../../pages/shared/ports';
import OfficeSwitcher from './OfficeSwitcher';
import AccountantDashboard from '../../pages/accountant/AccountantDashboard';

const AccountantShell: React.FC = () => {
  const { logout } = useAuth(); const { me } = useSession();
  return (
    <div className="app-canvas min-h-screen text-ink">
      <header className="sticky top-0 z-40 flex items-center justify-between gap-3 border-b border-line bg-surface/95 px-4 py-3 pt-[calc(0.75rem+env(safe-area-inset-top,0px))] backdrop-blur-xl">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="ui-chip ui-chip-brand h-9 w-9"><Calculator className="h-5 w-5" aria-hidden="true" /></span>
          <div className="min-w-0"><p className="truncate text-sm font-bold leading-tight">Accounting</p><p className="truncate text-xs text-ink-subtle">{me.name}</p></div>
        </div>
        <div className="flex items-center gap-2"><OfficeSwitcher />
          <button type="button" onClick={() => logout()} aria-label="Sign out" className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-line text-ink-muted hover:bg-surface-sunken"><LogOut className="h-5 w-5" /></button>
        </div>
      </header>
      <main className="mx-auto w-full max-w-[1480px] px-4 py-6 pb-12 sm:px-6 lg:px-10">
        <Routes><Route path="/" element={<AccountantDashboard />} /><Route path="*" element={<Navigate to="/" replace />} /></Routes>
      </main>
    </div>
  );
};
export default AccountantShell;
