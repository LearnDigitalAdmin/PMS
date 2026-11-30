// App.tsx - Updated with Enhanced User State Management, Sync Integration, and Exit Confirmation
import React, { useState, useEffect, Suspense, useCallback, useRef } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, NavLink } from 'react-router-dom';
import PWAPrompts from './pwa/PWAPrompts';
import InstallButton from './pwa/InstallButton';
import SyncChip from './components/ui/SyncChip';
import { Building, Crown, AlertCircle, MessageSquare, MoreHorizontal, X as CloseIcon } from 'lucide-react';
import { database } from './services/database/Database';
import { firebaseSyncService } from './services/database/FirebaseSync';
import Dashboard from './pages/Dashboard';
import AuthWrapper, { useAuth, AuthProvider } from './components/auh/AuthWrapper';
import Invoices from './pages/invoices/Invoices';
import Properties from './pages/properties/PropertyList';
import Profile from './pages/Profile';
import Settings from './pages/settings/Settings';
import DeskRequests from './pages/desk/DeskRequests';
import ComplianceReports from './pages/compliance/ComplianceReports';
import type { User } from './services/database/Database';

// Capacitor imports for platform detection and app handling
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import PaymentsHub from './pages/payments/PaymentsHub';
import { usePermissions, useSession } from './pages/shared/ports';
import { useOpenConflicts } from './pages/shared/data';
import { useNavItems, isAccountingOnly, type NavItem } from './components/shell/navConfig';
import { OfficeFilterProvider } from './components/shell/OfficeFilterContext';
import OfficeSwitcher from './components/shell/OfficeSwitcher';
import ConflictBanner from './components/shell/ConflictBanner';
import AccountantShell from './components/shell/AccountantShell';
import RoleDashboard from './pages/dashboard/RoleDashboard';
const TenantsPage = React.lazy(() => import('./pages/tenants/TenantsPage'));
const TenantDetail = React.lazy(() => import('./pages/tenants/TenantDetail'));
const MoveOuts = React.lazy(() => import('./pages/tenants/MoveOuts'));
const Offices = React.lazy(() => import('./pages/offices/Offices'));
const OfficeDetail = React.lazy(() => import('./pages/offices/OfficeDetail'));
const Staff = React.lazy(() => import('./pages/staff/Staff'));
const MyAgents = React.lazy(() => import('./pages/staff/MyAgents'));
const Logs = React.lazy(() => import('./pages/logs/Logs'));
const AgentPerformance = React.lazy(() => import('./pages/agents/AgentPerformance'));
const AccountantDashboard = React.lazy(() => import('./pages/accountant/AccountantDashboard'));
import { useSmsTokens } from './hooks/useSmsTokens';
import { useSubscriptionInfo } from './hooks/useSubscriptionInfo';
import { getDaysRemaining } from './utils/trial';
import PlanRibbon from './components/ui/PlanRibbon';

// Loading component with skeleton animation
const LoadingSpinner = () => (
  <div className="app-canvas min-h-screen">
    <div className="flex items-center justify-center h-screen">
      <div className="relative">
        <div className="w-12 h-12 rounded-full border-4 border-blue-200 dark:border-blue-800"></div>
        <div className="absolute top-0 left-0 w-12 h-12 rounded-full border-4 border-blue-500 border-t-transparent animate-spin"></div>
      </div>
    </div>
  </div>
);

// Exit Confirmation Dialog Component
const ExitConfirmationDialog = ({ isOpen, onConfirm, onCancel }: {
  isOpen: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) => {
  if (!isOpen) return null;

  return (
    <div className="ui-modal-backdrop z-[9999]" role="dialog" aria-modal="true" aria-label="Exit application">
      <div className="ui-modal ui-modal-sm">
        <div className="ui-modal-body">
          <div className="flex items-center justify-center w-12 h-12 mx-auto mb-4 bg-red-100 dark:bg-red-900 rounded-full">
            <AlertCircle className="w-6 h-6 text-red-600 dark:text-red-400" />
          </div>
          <h3 className="text-lg font-semibold text-ink text-center mb-2">
            Exit Application?
          </h3>
          <p className="text-ink-muted text-center mb-6">
            Are you sure you want to close the application? Any unsaved changes may be lost.
          </p>
          <div className="flex space-x-3">
            <button
              onClick={onCancel}
              className="flex-1 px-4 py-2 text-ink-soft bg-surface-sunken rounded-lg hover:bg-track transition-colors duration-200"
            >
              Cancel
            </button>
            <button
              onClick={onConfirm}
              className="flex-1 px-4 py-2 text-white bg-red-500 rounded-lg hover:bg-red-600 transition-colors duration-200"
            >
              Exit
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

// Enhanced Status Bar Component
const StatusBar = () => {
  const { user } = useAuth();
  const { tokens: smsCredits } = useSmsTokens(user!.id);
  const { info } = useSubscriptionInfo(user?.id);

  if (!user) return null;

  const getTierBadgeClasses = (tier: string) => {
    // Mobile/tablet bar is a brand gradient (translucent chips); md+ bar is a light/dark surface (tinted chips).
    switch (tier) {
      case 'enterprise': return 'bg-purple-500/40 md:bg-purple-100 md:text-purple-700 dark:md:bg-purple-500/20 dark:md:text-purple-300';
      case 'pro': return 'bg-blue-500/40 md:bg-blue-100 md:text-blue-700 dark:md:bg-blue-500/20 dark:md:text-blue-300';
      case 'business': return 'bg-blue-500/40 md:bg-blue-100 md:text-blue-700 dark:md:bg-blue-500/20 dark:md:text-blue-300';
      case 'low': return 'bg-green-500/40 md:bg-green-100 md:text-green-700 dark:md:bg-green-500/20 dark:md:text-green-300';
      case 'solo': return 'bg-indigo-500/40 md:bg-indigo-100 md:text-indigo-700 dark:md:bg-indigo-500/20 dark:md:text-indigo-300';
      case 'free': return 'bg-white/15 md:bg-surface-sunken md:text-ink-soft';
      default: return 'bg-white/15 md:bg-surface-sunken md:text-ink-soft';
    }
  };

  const getTierIcon = (tier: string) => {
    return tier !== 'free' ? <Crown className="w-3 h-3" /> : null;
  };

  const daysRemaining = getDaysRemaining(info?.subscriptionExpiry);
  const trialUrgent = info?.isTrial && daysRemaining !== null && daysRemaining <= 7;

  return (
    <div className="app-chrome fixed top-0 left-0 right-0 z-50 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 bg-gradient-to-r from-brand-600 to-indigo-600 px-3 pb-1.5 pt-[calc(0.375rem+env(safe-area-inset-top,0px))] text-xs text-white md:left-[var(--rail-width)] md:min-h-[calc(var(--topbar-height)+env(safe-area-inset-top,0px))] md:flex-nowrap md:border-b md:border-line md:bg-surface/80 md:bg-none md:px-6 md:pb-0 md:pt-[env(safe-area-inset-top,0px)] md:text-ink-soft md:backdrop-blur-xl lg:left-[var(--nav-width)]">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 md:flex-nowrap md:gap-3">
        <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium capitalize md:px-3 md:py-1 ${getTierBadgeClasses(user.tier)}`}>
          {getTierIcon(user.tier)}
          {user.tier} Plan
        </span>

        <span className="inline-flex items-center gap-1 opacity-90 md:text-ink-muted md:opacity-100">
          <MessageSquare className="w-3 h-3 md:h-3.5 md:w-3.5" />
          {smsCredits ?? '—'} SMS credits
        </span>

        {!user.storage && user.tier !== 'business' && user.tier !== 'solo' && user.tier !== 'pro' && user.tier !== 'enterprise' && (
          <AlertCircle className="w-3 h-3 text-yellow-300 md:text-amber-500 flex-shrink-0" />
        )}

        {info?.isTrial && daysRemaining !== null && (
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold md:px-3 md:py-1 ${
              trialUrgent
                ? 'bg-red-500/40 text-white md:bg-red-100 md:text-red-700 dark:md:bg-red-500/20 dark:md:text-red-300'
                : 'bg-white/15 md:bg-surface-sunken md:text-ink-soft'
            }`}
          >
            Trial: {daysRemaining === 0 ? 'ends today' : `${daysRemaining} day${daysRemaining === 1 ? '' : 's'} left`}
          </span>
        )}
      </div>
      
      <div className="flex items-center gap-3 flex-shrink-0 md:gap-4">
        <InstallButton tone="bar" />
        <OfficeSwitcher />
        <SyncChip />
      </div>
    </div>
  );
};

// Primary navigation entries come from src/components/shell/navConfig.ts (built from capabilities, shared by the bottom bar and the sidebar/rail)

// Active-state colours for the sidebar (mirrors the per-item hues the bottom bar already uses)
const SIDEBAR_ACTIVE: { [key: string]: string } = {
  blue: 'bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300',
  indigo: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300',
  purple: 'bg-purple-50 text-purple-700 dark:bg-purple-500/15 dark:text-purple-300',
  green: 'bg-green-50 text-green-700 dark:bg-green-500/15 dark:text-green-300',
  black: 'bg-surface-sunken text-ink',
};

// Desktop / tablet navigation: icon rail on md, full sidebar on lg+
const SidebarNavigation = () => {
  const { user } = useAuth();
  const NAV_ITEMS = useNavItems();
  const openConflicts = useOpenConflicts(NAV_ITEMS.some((i) => i.badge === 'conflicts')).length;
  const initial = (user?.name || user?.email || '?').trim().charAt(0).toUpperCase();

  return (
    <aside className="app-chrome fixed inset-y-0 left-0 z-40 hidden w-[var(--rail-width)] flex-col border-r border-line bg-surface/80 pt-[env(safe-area-inset-top,0px)] backdrop-blur-xl md:flex lg:w-[var(--nav-width)]">
      {/* Brand */}
      <div className="flex h-[var(--topbar-height)] shrink-0 items-center justify-center gap-3 border-b border-line px-3 lg:justify-start lg:px-5">
        <span className="ui-chip ui-chip-brand h-9 w-9">
          <Building className="h-5 w-5" />
        </span>
        <div className="hidden min-w-0 lg:block">
          <p className="truncate text-sm font-bold leading-tight text-ink">Plot Yangu</p>
          <p className="truncate text-[11px] leading-tight text-ink-subtle">Property management</p>
        </div>
      </div>

      {/* Links */}
      <nav aria-label="Primary" className="flex-1 space-y-1 overflow-y-auto px-2.5 py-4 lg:px-3">
        <p className="hidden px-3.5 pb-2 text-[11px] font-semibold uppercase tracking-wider text-ink-faint lg:block">Menu</p>
        {NAV_ITEMS.map(({ path, icon: Icon, label, color, restricted, badge }) => {
          // Check if user can access this feature
          const canAccess = !restricted || (user && (
            user.tier === 'business' || 
            user.tier === 'solo' ||
            user.tier === 'pro' || 
            user.tier === 'enterprise' || 
            user.type === 'paid'
          ));

          return (
            <NavLink
              key={path}
              to={path}
              end={path === '/'}
              title={label}
              className={({ isActive }) =>
                `group relative flex flex-col items-center gap-1 rounded-xl px-2 py-2.5 text-[11px] font-medium transition-colors duration-200 lg:flex-row lg:gap-3 lg:px-3.5 lg:text-sm ${
                  isActive && canAccess ? SIDEBAR_ACTIVE[color] : 'text-ink-subtle hover:bg-surface-sunken hover:text-ink'
                } ${!canAccess ? 'cursor-not-allowed opacity-50' : ''}`
              }
              onClick={(e) => {
                if (!canAccess) {
                  e.preventDefault();
                  // Could show upgrade modal here
                }
              }}
            >
              {({ isActive }) => (
                <>
                  <Icon className={`h-5 w-5 shrink-0 transition-transform duration-200 ${isActive ? 'scale-110' : 'group-hover:scale-105'}`} />
                  <span className="truncate">{label}</span>
                  {badge === 'conflicts' && openConflicts > 0 && (
                    <span aria-label={`${openConflicts} open conflicts`} className="absolute right-1.5 top-1.5 min-w-[1.1rem] rounded-full bg-red-600 px-1 text-center text-[10px] font-bold leading-[1.1rem] text-white lg:static lg:ml-auto">{openConflicts}</span>
                  )}
                  {isActive && canAccess && (
                    <span aria-hidden="true" className="absolute left-0 top-1/2 hidden h-6 w-1 -translate-y-1/2 rounded-r-full bg-current lg:block" />
                  )}
                  {restricted && !canAccess && (
                    <Crown className="absolute right-3 top-1/2 hidden h-3 w-3 -translate-y-1/2 text-yellow-500 lg:block" />
                  )}
                </>
              )}
            </NavLink>
          );
        })}
      </nav>

      {/* Account */}
      <div className="shrink-0 border-t border-line p-2.5 lg:p-3">
        <div className="flex items-center justify-center gap-3 rounded-xl p-1.5 lg:justify-start lg:bg-surface-muted lg:p-3">
          <span className="ui-chip ui-chip-brand h-9 w-9 text-sm font-bold">{initial}</span>
          <div className="hidden min-w-0 lg:block">
            <p className="truncate text-sm font-semibold text-ink">{user?.name || 'Account'}</p>
            <p className="truncate text-xs capitalize text-ink-subtle">{user?.tier} plan</p>
          </div>
        </div>
      </div>
    </aside>
  );
};

// Enhanced Navigation with Tier Restrictions (phones: bottom bar)
const BottomNavigation = () => {
  const { user } = useAuth();
  const [moreOpen, setMoreOpen] = useState(false);
  const all = useNavItems().filter((item) => !item.sidebarOnly);
  const openConflicts = useOpenConflicts(all.some((i) => i.badge === 'conflicts')).length;
  // Phones fit 5 slots: when there are more items the 5th becomes "More" and opens a sheet with the rest.
  const overflow = all.length > 5;
  const navItems: NavItem[] = overflow ? all.slice(0, 4) : all;
  const rest: NavItem[] = overflow ? all.slice(4) : [];
  const activeColorClasses: { [key: string]: string } = {
    blue: 'text-blue-600 dark:text-blue-400',
    indigo: 'text-indigo-600 dark:text-indigo-400',
    purple: 'text-purple-600 dark:text-purple-400',
    green: 'text-green-600 dark:text-green-400',
    black: 'text-ink'
  };

  return (
    <nav
      aria-label="Primary"
      className="app-chrome fixed inset-x-0 bottom-0 z-50 border-t border-line bg-surface/95 backdrop-blur-xl md:hidden"
    >
      {moreOpen && (
        <div className="absolute inset-x-0 bottom-full border-t border-line bg-surface p-3 shadow-2xl" role="dialog" aria-label="More">
          <div className="mx-auto grid max-w-xl grid-cols-3 gap-2">
            {rest.map(({ path, icon: Icon, label, badge }) => (
              <NavLink key={path} to={path} onClick={() => setMoreOpen(false)} className="relative flex flex-col items-center gap-1 rounded-xl border border-line-soft p-3 text-xs font-medium text-ink-muted active:bg-surface-sunken">
                <Icon className="h-5 w-5" aria-hidden="true" /><span className="w-full truncate text-center">{label}</span>
                {badge === 'conflicts' && openConflicts > 0 && <span className="absolute right-2 top-2 min-w-[1.1rem] rounded-full bg-red-600 px-1 text-center text-[10px] font-bold leading-[1.1rem] text-white">{openConflicts}</span>}
              </NavLink>
            ))}
          </div>
        </div>
      )}
      {/* Equal-width columns: 6 items fit any phone width; labels truncate instead of overflowing */}
      <div
        className="mx-auto grid max-w-xl pb-[env(safe-area-inset-bottom,0px)]"
        style={{ gridTemplateColumns: `repeat(${navItems.length + (overflow ? 1 : 0)}, minmax(0, 1fr))` }}
      >
        {navItems.map(({ path, icon: Icon, label, color, restricted, badge }) => {
          const canAccess = !restricted || (user && (
            user.tier === 'business' ||
            user.tier === 'solo' ||
            user.tier === 'pro' ||
            user.tier === 'enterprise' ||
            user.type === 'paid'
          ));

          return (
            <NavLink
              key={path}
              to={path}
              end={path === '/'}
              className={() => `relative flex h-[4.25rem] min-w-0 flex-col items-center justify-center gap-1 px-0.5 transition-colors active:bg-surface-sunken ${!canAccess ? 'opacity-50 cursor-not-allowed' : ''}`}
              onClick={(e) => {
                if (!canAccess) {
                  e.preventDefault();
                  // Could show upgrade modal here
                }
              }}
            >
              {({ isActive }) => {
                const tone = isActive && canAccess ? activeColorClasses[color] : 'text-ink-faint';
                return (
                  <>
                    {isActive && canAccess && <span className={`absolute top-0 h-0.5 w-8 rounded-b-full bg-current ${tone}`} />}
                    <Icon className={`h-[22px] w-[22px] shrink-0 transition-transform duration-200 ${isActive ? 'scale-110' : ''} ${tone}`} />
                    <span className={`w-full truncate text-center text-[10px] font-medium leading-none min-[380px]:text-[11px] ${tone}`}>
                      {label}
                    </span>
                    {badge === 'conflicts' && openConflicts > 0 && <span aria-label={`${openConflicts} open conflicts`} className="absolute right-3 top-1.5 min-w-[1rem] rounded-full bg-red-600 px-1 text-center text-[9px] font-bold leading-4 text-white">{openConflicts}</span>}
                    {restricted && !canAccess && (
                      <Crown className="absolute right-2 top-2 h-2.5 w-2.5 text-yellow-500" />
                    )}
                  </>
                );
              }}
            </NavLink>
          );
        })}
        {overflow && (
          <button type="button" onClick={() => setMoreOpen((v) => !v)} aria-expanded={moreOpen} aria-label="More"
            className="relative flex h-[4.25rem] min-w-0 flex-col items-center justify-center gap-1 px-0.5 text-ink-faint active:bg-surface-sunken">
            {moreOpen ? <CloseIcon className="h-[22px] w-[22px]" /> : <MoreHorizontal className="h-[22px] w-[22px]" />}
            <span className="w-full truncate text-center text-[10px] font-medium leading-none min-[380px]:text-[11px]">More</span>
            {!moreOpen && openConflicts > 0 && rest.some((r) => r.badge === 'conflicts') && <span className="absolute right-3 top-1.5 h-2.5 w-2.5 rounded-full bg-red-600" />}
          </button>
        )}
      </div>
    </nav>
  );
};

// Error Boundary Component
class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; error?: Error }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('App Error:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-gradient-to-br from-red-50 to-red-100 dark:from-red-900 dark:to-red-800 flex items-center justify-center p-4">
          <div className="text-center bg-surface rounded-xl shadow-xl p-8 max-w-md">
            <div className="w-16 h-16 bg-red-100 dark:bg-red-800 rounded-full flex items-center justify-center mx-auto mb-4">
              <span className="text-2xl">⚠️</span>
            </div>
            <h2 className="text-xl font-bold text-ink mb-2">Something went wrong</h2>
            <p className="text-ink-muted mb-4">
              The app encountered an unexpected error. Please try refreshing the page.
            </p>
            <button
              onClick={() => window.location.reload()}
              className="bg-red-500 hover:bg-red-600 text-white px-6 py-2 rounded-lg transition-colors duration-200"
            >
              Refresh App
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

// Main Layout Component with Status Bar and Exit Handling
const AppLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [showExitDialog, setShowExitDialog] = useState(false);
  const [exitMethod, setExitMethod] = useState<'dialog' | 'doubleclick'>('dialog');
  const lastBackPressRef = useRef<number>(0);
  const backPressTimeoutRef = useRef<NodeJS.Timeout>(null);
  const platform = Capacitor.getPlatform();

  // Handle exit confirmation
  const handleExitConfirm = useCallback(() => {
    setShowExitDialog(false);
    if (platform === 'android' || platform === 'ios') {
      CapacitorApp.exitApp();
    } else if (platform === 'electron') {
      // For Electron, we can use window.close() or send a message to the main process
      if ((window as any).electronAPI?.closeApp) {
        (window as any).electronAPI.closeApp();
      } else {
        window.close();
      }
    } else {
      // For web, we can't actually close the tab, but we can navigate away or show a message
      window.location.href = 'about:blank';
    }
  }, [platform]);

  const handleExitCancel = useCallback(() => {
    setShowExitDialog(false);
  }, []);

  // Show toast message for double-click exit
  const showDoubleClickToast = useCallback(() => {
    // Create a temporary toast notification
    const toast = document.createElement('div');
    toast.className = 'fixed bottom-24 left-1/2 transform -translate-x-1/2 bg-gray-800 text-white px-4 py-2 rounded-lg z-[9998] text-sm';
    toast.textContent = 'Press back again to exit';
    document.body.appendChild(toast);
    
    setTimeout(() => {
      if (document.body.contains(toast)) {
        document.body.removeChild(toast);
      }
    }, 2000);
  }, []);

  // Handle back button press with different strategies
  const handleBackButton = useCallback(() => {
    const now = Date.now();
    
    if (exitMethod === 'dialog') {
      setShowExitDialog(true);
    } else if (exitMethod === 'doubleclick') {
      if (now - lastBackPressRef.current < 2000) {
        // Double click detected within 2 seconds
        if (backPressTimeoutRef.current) {
          clearTimeout(backPressTimeoutRef.current);
        }
        handleExitConfirm();
      } else {
        // First click
        lastBackPressRef.current = now;
        showDoubleClickToast();
        
        // Reset the double-click timer after 2 seconds
        if (backPressTimeoutRef.current) {
          clearTimeout(backPressTimeoutRef.current);
        }
        backPressTimeoutRef.current = setTimeout(() => {
          lastBackPressRef.current = 0;
        }, 2000);
      }
    }
  }, [exitMethod, handleExitConfirm, showDoubleClickToast]);

  // Set up platform-specific exit handling
  useEffect(() => {
    let backButtonListener: any;

    // Determine exit method based on platform and user preference
    const storedMethod = localStorage.getItem('exitMethod') as 'dialog' | 'doubleclick' | null;
    if (storedMethod) {
      setExitMethod(storedMethod);
    } else {
      // Default: dialog for desktop/electron, double-click for mobile
      const defaultMethod = (platform === 'android' || platform === 'ios') ? 'doubleclick' : 'dialog';
      setExitMethod(defaultMethod);
      localStorage.setItem('exitMethod', defaultMethod);
    }

    if (platform === 'android' || platform === 'ios') {
      // Handle hardware back button on mobile
      backButtonListener = CapacitorApp.addListener('backButton', (data) => {
        if (data.canGoBack) {
          // If we can go back in the web history, do that
          window.history.back();
        } else {
          // Otherwise, handle app exit
          handleBackButton();
        }
      });
    } else if (platform === 'electron') {
      // Handle window close attempt on Electron
      const handleBeforeUnload = (e: BeforeUnloadEvent) => {
        e.preventDefault();
        handleBackButton();
        return false;
      };

      window.addEventListener('beforeunload', handleBeforeUnload);
      
      // Also listen for custom electron events if available
      if ((window as any).electronAPI?.onAppClose) {
        (window as any).electronAPI.onAppClose(() => {
          handleBackButton();
        });
      }

      return () => {
        window.removeEventListener('beforeunload', handleBeforeUnload);
      };
    } else {
      // For web, handle the beforeunload event
      const handleBeforeUnload = (e: BeforeUnloadEvent) => {
        if (showExitDialog) return; // Don't show browser dialog if our dialog is already showing
        
        e.preventDefault();
        e.returnValue = ''; // This will show the browser's default confirmation dialog
        return '';
      };

      window.addEventListener('beforeunload', handleBeforeUnload);
      
      return () => {
        window.removeEventListener('beforeunload', handleBeforeUnload);
      };
    }

    // Cleanup function for mobile listeners
    return () => {
      if (backButtonListener) {
        backButtonListener.remove();
      }
      if (backPressTimeoutRef.current) {
        clearTimeout(backPressTimeoutRef.current);
      }
    };
  }, [platform, handleBackButton, showExitDialog]);

  return (
    <div className="app-canvas min-h-screen text-ink transition-colors duration-300">
      {/* Sidebar (lg) / icon rail (md) — hidden on phones */}
      <SidebarNavigation />

      <div className="md:pl-[var(--rail-width)] lg:pl-[var(--nav-width)]">
        {/* Enhanced Status bar */}
        <StatusBar />

        {/* Main content: padded for the status bar on phones, for the top bar on md+ */}
        <main className="app-main min-h-screen pt-[calc(3.5rem+env(safe-area-inset-top,0px))] pb-20 sm:pt-[calc(2rem+env(safe-area-inset-top,0px))] md:pt-[calc(var(--topbar-height)+0.5rem+env(safe-area-inset-top,0px))] md:pb-10">
          {/* Plan-expiry and low-SMS ribbons: sticky under the status bar */}
          <PlanRibbon />
          <div className="mx-auto w-full max-w-[1480px] px-4 py-6 sm:px-6 lg:px-10 lg:py-8">
            <ConflictBanner />
            {children}
          </div>
        </main>
      </div>

      {/* Bottom Navigation (phones only) */}
      <BottomNavigation />

      {/* Exit Confirmation Dialog */}
      <ExitConfirmationDialog
        isOpen={showExitDialog}
        onConfirm={handleExitConfirm}
        onCancel={handleExitCancel}
      />
    </div>
  );
};

// Wrapper components for pages with enhanced user checking
const PropertiesWrapper = () => {
  const { user } = useAuth();
  
  const handleNavigateToProperty = (property: any) => {
    console.log('Navigate to property:', property);
  };

  // Check user limits and show appropriate message
  const [limits, setLimits] = useState<{
    properties: { current: number; max: number; exceeded: boolean };
    tenants: { current: number; max: number; exceeded: boolean };
    canSync: boolean;
  } | null>(null);

  useEffect(() => {
    const checkLimits = async () => {
      if (user) {
        try {
          const userLimits = await database.checkUserLimits(user.id);
          setLimits(userLimits);
        } catch (error) {
          console.error('Failed to check user limits:', error);
        }
      }
    };

    checkLimits();
  }, [user]);

  if (limits && limits.properties.exceeded) {
    return (
      <div className="p-4">
        <div className="bg-yellow-50 dark:bg-yellow-500/10 border border-yellow-200 dark:border-yellow-500/25 rounded-xl p-6 text-center">
          <Crown className="w-12 h-12 text-yellow-600 dark:text-yellow-400 mx-auto mb-4" />
          <h3 className="text-lg font-semibold text-yellow-800 dark:text-yellow-300 mb-2">Property Limit Reached</h3>
          <p className="text-yellow-700 dark:text-yellow-300 mb-4">
            You've reached the maximum number of properties for your {user?.tier} plan.
            You can view your existing {limits.properties.max} properties, but to add more, please upgrade your plan.
          </p>
          <button className="bg-yellow-600 hover:bg-yellow-700 text-white px-6 py-2 rounded-lg transition-colors duration-200">
            Upgrade Plan
          </button>
        </div>
      </div>
    );
  }

  return (
    <Properties 
      onNavigateToProperty={handleNavigateToProperty}
      currentUserId={user?.id || 1}
      user={user}
    />
  );
};

const InvoicesWrapper = () => {
  const {user} = useAuth();
  const {company} = useAuth();
  
  const handleNavigate = (page: string, params?: any) => {
    console.log('Navigate to:', page, params);
  };

  return <Invoices onNavigate={handleNavigate} user = {user} userCompany = {company} />;
};

const DashboardWrapper = () => {
  const { user } = useAuth();

  return <RoleDashboard userData={user} LegacyDashboard={Dashboard} />;
};

// Enhanced Profile Wrapper with Sync Management
const ProfileWrapper = () => {
  const { user } = useAuth();
  const [_syncStatus, setSyncStatus] = useState<any>(null);

  useEffect(() => {
    const loadSyncStatus = async () => {
      if (user) {
        try {
          const status = await firebaseSyncService.getSyncStatus(user.id);
          setSyncStatus(status);
        } catch (error) {
          console.error('Failed to load sync status:', error);
        }
      }
    };

    loadSyncStatus();
  }, [user]);

  return <Profile/>;// syncStatus={syncStatus} 
};

// App Content Component with Enhanced Routing
// Route guard: members who lack the capability are sent home instead of seeing a screen whose actions would all fail.
type GuardCap = string | [string, Record<string, unknown>];
const Guard: React.FC<{ any: GuardCap[]; children: React.ReactNode }> = ({ any, children }) => {
  const { can } = usePermissions();
  return any.some((c) => (typeof c === 'string' ? can(c) : can(c[0], c[1]))) ? <>{children}</> : <Navigate to="/" replace />;
};
const Lazy: React.FC<{ children: React.ReactNode }> = ({ children }) => <Suspense fallback={<LoadingSpinner />}>{children}</Suspense>;

// Picks the shell: the accountant gets the accounting-only layout, everyone else the standard layout with capability-built navigation.
const ShellRouter: React.FC = () => {
  const { ready } = useSession();
  const { can } = usePermissions();
  if (!ready) return <LoadingSpinner />;
  if (isAccountingOnly((c) => can(c))) return <AccountantShell />;
  return (
    <AppLayout>
      <Routes>
        <Route path="/" element={<Lazy><DashboardWrapper /></Lazy>} />
        <Route path="/properties" element={<Guard any={['property.view']}><Lazy><PropertiesWrapper /></Lazy></Guard>} />
        <Route path="/tenants" element={<Guard any={['tenant.view']}><Lazy><TenantsPage /></Lazy></Guard>} />
        <Route path="/tenants/:id" element={<Guard any={['tenant.view']}><Lazy><TenantDetail /></Lazy></Guard>} />
        <Route path="/move-outs" element={<Guard any={['tenant.requestMoveOut', 'tenant.confirmMoveOut']}><Lazy><MoveOuts /></Lazy></Guard>} />
        <Route path="/invoices" element={<Guard any={['invoice.editUnpaid']}><Lazy><InvoicesWrapper /></Lazy></Guard>} />
        <Route path="/profile" element={<Guard any={['billing.manage']}><Lazy><ProfileWrapper /></Lazy></Guard>} />
        <Route path="/payments" element={<Guard any={['payment.viewLog', 'payment.viewMini']}><Lazy><PaymentsHub /></Lazy></Guard>} />
        <Route path="/settings" element={<Guard any={['billing.manage', 'office.ownPaystack']}><Lazy><Settings /></Lazy></Guard>} />
        <Route path="/compliance" element={<Guard any={['compliance.use']}><Lazy><ComplianceReports /></Lazy></Guard>} />
        <Route path="/desk-requests" element={<Guard any={['desk.link']}><Lazy><DeskRequests /></Lazy></Guard>} />
        <Route path="/offices" element={<Guard any={['office.manage']}><Lazy><Offices /></Lazy></Guard>} />
        <Route path="/offices/:officeId" element={<Guard any={['office.manage']}><Lazy><OfficeDetail /></Lazy></Guard>} />
        <Route path="/staff" element={<Guard any={[['staff.add', { targetRole: 'caretaker' }], ['staff.add', { targetRole: 'manager' }], ['staff.add', { targetRole: 'accountant' }], ['staff.add', { targetRole: 'agent' }]]}><Lazy><Staff /></Lazy></Guard>} />
        <Route path="/my-agents" element={<Guard any={[['staff.add', { targetRole: 'agent' }]]}><Lazy><MyAgents /></Lazy></Guard>} />
        <Route path="/logs" element={<Guard any={['conflict.view', 'audit.view']}><Lazy><Logs /></Lazy></Guard>} />
        <Route path="/reports" element={<Guard any={['data.export']}><Lazy><AgentPerformance /></Lazy></Guard>} />
        <Route path="/accounting" element={<Guard any={['accounting.ho']}><Lazy><AccountantDashboard /></Lazy></Guard>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AppLayout>
  );
};

// App Content Component with Enhanced Routing
const AppContent: React.FC = () => {
  return (
    <AuthWrapper>
      <Router>
        <OfficeFilterProvider>
          <ShellRouter />
        </OfficeFilterProvider>
      </Router>
    </AuthWrapper>
  );
};

// Enhanced Main App Component with Sync Initialization
// Enhanced Main App Component with FIXED Sync Initialization
const App: React.FC = () => {
  const [isLoading, setIsLoading] = useState(true);
  const [isDarkMode, setIsDarkMode] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const isInitializingRef = useRef(false); // Prevent concurrent initializations
  const listenersActiveRef = useRef(false); // Track if listeners are currently active

  // Helper function to initialize sync and listeners
  const initializeSyncService = async (userId: number, reason: string) => {
    // Prevent concurrent initializations
    if (isInitializingRef.current) {
      console.log(`⏳ Sync initialization already in progress, skipping ${reason}`);
      return;
    }

    // Skip if listeners are already active
    if (listenersActiveRef.current) {
      console.log(`✅ Listeners already active, skipping ${reason}`);
      return;
    }

    try {
      isInitializingRef.current = true;
      console.log(`🔄 Initializing sync service (${reason})...`);

      // Wait a bit to ensure database is ready
      await new Promise(resolve => setTimeout(resolve, 500));

      // Initialize sync service (this will handle user listener and scheduling)
      await firebaseSyncService.initializeForUser(userId);
      
      listenersActiveRef.current = true;
      console.log(`✅ Sync service initialized successfully (${reason})`);
    } catch (syncError) {
      console.error(`❌ Sync initialization failed (${reason}):`, syncError);
      listenersActiveRef.current = false;
      throw syncError;
    } finally {
      isInitializingRef.current = false;
    }
  };

  const appInitStartedRef = useRef(false);

  useEffect(() => {
    // Initialize app with PROPER SEQUENCE
    const initializeApp = async () => {
      try {
        // STEP 1: Initialize database FIRST and WAIT for completion
        console.log('📊 Step 1/3: Initializing database...');
        await database.initializeDatabase(); // shared promise: safe to call again
        console.log('✅ Database initialized');
        
        // STEP 2: Wait for database to settle
        console.log('⏳ Step 2/3: Waiting for database to settle...');
        await new Promise(resolve => setTimeout(resolve, 1000));
        
        // Check for dark mode preference
        const darkMode = localStorage.getItem('darkMode') === 'true' || 
          (!localStorage.getItem('darkMode') && window.matchMedia('(prefers-color-scheme: dark)').matches);
        setIsDarkMode(darkMode);

        // STEP 3: Check for saved user and initialize sync
        console.log('👤 Step 3/3: Checking for saved user...');
        const savedUser = localStorage.getItem('currentUser');
        
        if (savedUser) {
          try {
            const userData = JSON.parse(savedUser);
            let dbUser = await database.getUserById(userData.id);
            
            if (dbUser) {
              console.log('Found local user:', {
                email: dbUser.email,
                tier: dbUser.tier,
                type: dbUser.type,
                storage: dbUser.storage
              });
              
              // Check if we're online before trying Firestore
              if (navigator.onLine) {
                console.log('🌐 Online - checking Firestore for user updates...');
                try {
                  // downloadUserUpdates now returns the updated user data
                  const firestoreUpdate = await firebaseSyncService.downloadUserUpdates(dbUser.id);
                  
                  if (firestoreUpdate) {
                    console.log('✅ User data updated from Firestore:', firestoreUpdate);
                    
                    // Refresh user from database (it was already updated by downloadUserUpdates)
                    dbUser = await database.getUserById(dbUser.id);
                    
                    if (dbUser) {
                      console.log('Updated local user:', {
                        email: dbUser.email,
                        tier: dbUser.tier,
                        type: dbUser.type,
                        storage: dbUser.storage
                      });
                      localStorage.setItem('currentUser', JSON.stringify(dbUser));
                    }
                  }
                } catch (firestoreError) {
                  console.warn('⚠️ Could not check Firestore (will use local data):', firestoreError);
                  // Continue with local user data - app should work offline
                }
              } else {
                console.log('📴 Offline - using local user data');
              }
              
              // Set user state
              if (dbUser) {
                setUser(dbUser);
                
                // Check if user has sync permissions
                const canSync = dbUser.tier === 'business' || 
                               dbUser.tier === 'pro' || 
                               dbUser.tier === 'solo' || 
                               dbUser.tier === 'enterprise' || 
                               dbUser.storage === true;
                
                if (canSync && navigator.onLine) {
                  console.log('🔄 User has sync permissions, initializing sync service...');
                  
                  try {
                    // ALWAYS initialize sync on app start (sets up listeners)
                    await initializeSyncService(dbUser.id, 'app start');
                  } catch (syncError) {
                    console.error('❌ Sync initialization failed:', syncError);
                    // Continue without sync - app should work offline
                  }
                } else if (!canSync) {
                  console.log('ℹ️ User has no sync permissions:', {
                    email: dbUser.email,
                    tier: dbUser.tier,
                    type: dbUser.type,
                    storage: dbUser.storage
                  });
                } else {
                  console.log('📴 Offline - sync will initialize when online');
                }
              }
            }
          } catch (error) {
            console.error('❌ Failed to initialize saved user:', error);
            localStorage.removeItem('currentUser');
          }
        } else {
          console.log('ℹ️ No saved user found');
        }
        
        // Allow UI to render
        await new Promise(resolve => setTimeout(resolve, 500));
        
      } catch (error) {
        console.error('❌ Failed to initialize app:', error);
      } finally {
        setIsLoading(false);
        console.log('✅ App initialization complete');
      }
    };

    // React StrictMode runs effects twice in dev; only start init once.
    if (!appInitStartedRef.current) {
      appInitStartedRef.current = true;
      initializeApp();
    }

    // Cleanup sync listeners on unmount
    return () => {
      if (user) {
        console.log('🧹 Cleaning up sync listeners...');
        firebaseSyncService.cleanup(user.id);
        listenersActiveRef.current = false;
        isInitializingRef.current = false;
      }
    };
  }, []); // Empty dependency array - only run once on mount

  useEffect(() => {
    // Apply dark mode class to html element
    if (isDarkMode) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    localStorage.setItem('darkMode', isDarkMode.toString());
  }, [isDarkMode]);

  // Handle app state changes for better sync management
  useEffect(() => {
    const handleVisibilityChange = async () => {
      if (!document.hidden && user && navigator.onLine) {
        // App became visible and we're online
        try {
          console.log('👁️ App became visible, checking for updates...');
          
          // Re-initialize listeners if they're not active (e.g., after app was backgrounded for long time)
          const canSync = user.tier === 'business' || 
                         user.tier === 'pro' || 
                         user.tier === 'solo' || 
                         user.tier === 'enterprise' || 
                         user.storage;
          
          if (canSync && !listenersActiveRef.current) {
            console.log('🔄 Listeners not active, re-initializing...');
            try {
              await initializeSyncService(user.id, 'visibility change');
            } catch (error) {
              console.error('❌ Failed to re-initialize sync:', error);
            }
          }
          
          // Check for user updates
          const firestoreUpdate = await firebaseSyncService.downloadUserUpdates(user.id);
          
          if (firestoreUpdate) {
            // Get fresh user from database
            const updatedUser = await database.getUserById(user.id);
            
            if (updatedUser) {
              const tierChanged = updatedUser.tier !== user.tier;
              const typeChanged = updatedUser.type !== user.type;
              const storageChanged = updatedUser.storage !== user.storage;
              
              if (tierChanged || typeChanged || storageChanged) {
                console.log('🔄 User permissions changed:', {
                  old: { tier: user.tier, type: user.type, storage: user.storage },
                  new: { tier: updatedUser.tier, type: updatedUser.type, storage: updatedUser.storage }
                });
                
                // Update React state
                setUser(updatedUser);
                localStorage.setItem('currentUser', JSON.stringify(updatedUser));
                
                // If user now has sync permissions and wasn't syncing before
                const nowCanSync = updatedUser.tier === 'business' || 
                                  updatedUser.tier === 'pro' || 
                                  updatedUser.tier === 'solo' || 
                                  updatedUser.tier === 'enterprise' || 
                                  updatedUser.storage;
                
                const couldSyncBefore = user.tier === 'business' || 
                                       user.tier === 'pro' || 
                                       user.tier === 'solo' || 
                                       user.tier === 'enterprise' || 
                                       user.storage;
                
                if (nowCanSync && !couldSyncBefore) {
                  console.log('🚀 Setting up sync for newly upgraded user');
                  
                  try {
                    // Clean up old listeners first
                    firebaseSyncService.cleanup(user.id);
                    listenersActiveRef.current = false;
                    
                    // Initialize new listeners with updated permissions
                    await initializeSyncService(updatedUser.id, 'user upgrade');
                  } catch (error) {
                    console.error('❌ Failed to initialize sync for upgraded user:', error);
                  }
                } else if (!nowCanSync && couldSyncBefore) {
                  // User was downgraded, clean up listeners
                  console.log('⬇️ User downgraded, cleaning up sync');
                  firebaseSyncService.cleanup(user.id);
                  listenersActiveRef.current = false;
                }
              }
            }
          }
          
          // Perform catch-up sync if user has permissions and listeners are active
          if (canSync && listenersActiveRef.current) {
            try {
              const status = await firebaseSyncService.getSyncStatus(user.id);
              const timeSinceLastSync = status.lastUploadTime === 'Never' ? 
                Infinity : Date.now() - new Date(status.lastUploadTime).getTime();
              
              // Sync if more than 12 hours since last upload
              if (timeSinceLastSync > 12 * 60 * 60 * 1000) {
                console.log('⏰ Performing catch-up sync (12+ hours since last sync)...');
                await firebaseSyncService.forceUpload(user.id);
              }
            } catch (error) {
              console.error('❌ Catch-up sync failed:', error);
            }
          }
        } catch (error) {
          console.error('❌ Visibility change handler failed:', error);
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [user]);

  // Handle online/offline status changes
  useEffect(() => {
    const handleOnline = async () => {
      console.log('🌐 App came online');
      
      if (user) {
        const canSync = user.tier === 'business' || 
                       user.tier === 'pro' || 
                       user.tier === 'solo' || 
                       user.tier === 'enterprise' || 
                       user.storage;
        
        if (canSync) {
          console.log('🚀 Initializing sync now that we\'re online...');
          
          try {
            // ALWAYS re-initialize when coming online (ensures listeners are set up)
            // Clean up any stale listeners first
            firebaseSyncService.cleanup(user.id);
            listenersActiveRef.current = false;
            
            // Initialize fresh listeners
            await initializeSyncService(user.id, 'came online');
          } catch (error) {
            console.error('❌ Failed to initialize sync when coming online:', error);
          }
        }
      }
    };

    const handleOffline = () => {
      console.log('📴 App went offline');
      // Note: We keep listeners active even when offline
      // They'll reconnect automatically when online
      // But we mark that we might need to re-initialize
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [user]);

  // Additional: Handle page focus/blur for web platform
  useEffect(() => {
    const handleFocus = async () => {
      if (user && navigator.onLine) {
        const canSync = user.tier === 'business' || 
                       user.tier === 'pro' || 
                       user.tier === 'solo' || 
                       user.tier === 'enterprise' || 
                       user.storage;
        
        // Re-initialize listeners if needed when tab regains focus
        if (canSync && !listenersActiveRef.current) {
          console.log('👁️ Tab focused, re-initializing listeners...');
          try {
            await initializeSyncService(user.id, 'tab focus');
          } catch (error) {
            console.error('❌ Failed to re-initialize on focus:', error);
          }
        }
      }
    };

    window.addEventListener('focus', handleFocus);
    return () => window.removeEventListener('focus', handleFocus);
  }, [user]);

  if (isLoading) {
    return <LoadingSpinner />;
  }

  return (
    <AppErrorBoundary>
      <AuthProvider>
        <AppContent />
        <PWAPrompts />
      </AuthProvider>
    </AppErrorBoundary>
  );
};

export default App;