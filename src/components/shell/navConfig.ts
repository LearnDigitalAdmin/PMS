// Navigation is built from capabilities, never from role names (contract section 15). One table, per-item `show` predicate.
import { Home, Building, FileText, User as UserIcon, Banknote, Settings as SettingsIcon, FileCheck2, ShieldCheck, LifeBuoy, Users, Building2, ShieldAlert, BarChart3, Calculator, UserCog, DoorOpen, Contact, MessageSquare, FileSignature } from 'lucide-react';
import type { ElementType } from 'react';
import { usePermissions, useSession } from '../../pages/shared/ports';

export interface NavItem { path: string; icon: ElementType; label: string; color: string; restricted: boolean; sidebarOnly?: boolean; badge?: 'conflicts' }
interface Ctx { can: (c: string, ctx?: Record<string, unknown>) => boolean; agency: boolean }
interface Def { path: string; icon: ElementType; label: string | ((c: Ctx) => string); color: string; sidebarOnly?: boolean; badge?: 'conflicts'; show: (c: Ctx) => boolean }

/** The accountant gets ONLY the accounting dashboard shell: HO accounting without the right to create properties. */
export const isAccountingOnly = (can: (c: string) => boolean) => can('accounting.ho') && !can('property.create');

const DEFS: Def[] = [
  { path: '/', icon: Home, label: 'Dashboard', color: 'blue', show: () => true },
  { path: '/offices', icon: Building2, label: 'Offices', color: 'indigo', show: (c) => c.agency && c.can('office.manage') },
  { path: '/properties', icon: Building, label: 'Properties', color: 'indigo', show: (c) => c.can('property.view') },
  { path: '/tenants', icon: Contact, label: 'Tenants', color: 'green', show: (c) => c.can('tenant.view') },
  { path: '/leases', icon: FileSignature, label: 'Leases', color: 'purple', show: (c) => c.can('tenant.edit') },
  { path: '/communications', icon: MessageSquare, label: 'Communications', color: 'blue', show: (c) => c.can('comms.send') },
  { path: '/invoices', icon: FileText, label: 'Invoices', color: 'purple', show: (c) => c.can('invoice.editUnpaid') },
  { path: '/payments', icon: Banknote, label: (c) => (c.can('tenant.edit') ? 'Payments' : 'Pending'), color: 'black', show: (c) => c.can('payment.viewLog') || c.can('payment.viewMini') },
  { path: '/accounting', icon: Calculator, label: 'Accounting', color: 'purple', show: (c) => c.agency && c.can('accounting.ho') },
  { path: '/staff', icon: Users, label: 'Staff', color: 'green', show: (c) => c.can('staff.add', { targetRole: 'caretaker' }) || c.can('staff.add', { targetRole: 'manager' }) || c.can('staff.add', { targetRole: 'accountant' }) },
  { path: '/my-agents', icon: UserCog, label: 'My Agents', color: 'green', show: (c) => c.can('staff.add', { targetRole: 'agent' }) && !c.can('staff.add', { targetRole: 'office_admin' }) },
  { path: '/move-outs', icon: DoorOpen, label: 'Move-outs', color: 'green', show: (c) => c.can('tenant.requestMoveOut') && !c.can('tenant.edit') },
  { path: '/logs', icon: ShieldAlert, label: 'Logs', color: 'indigo', badge: 'conflicts', show: (c) => c.can('conflict.view') || c.can('audit.view') },
  { path: '/reports', icon: BarChart3, label: 'Reports', color: 'blue', show: (c) => c.agency && c.can('data.export') },
  { path: '/profile', icon: UserIcon, label: 'Profile', color: 'green', show: (c) => c.can('billing.manage') },
  { path: '/settings', icon: SettingsIcon, label: 'Settings', color: 'indigo', show: (c) => c.can('billing.manage') || c.can('office.ownPaystack') },
  { path: '/screening', icon: ShieldCheck, label: 'Tenant screening', color: 'purple', sidebarOnly: true, show: (c) => c.can('screening.use') },
  { path: '/compliance', icon: FileCheck2, label: 'Compliance', color: 'green', sidebarOnly: true, show: (c) => c.can('compliance.use') },
  { path: '/verify-receipt', icon: FileCheck2, label: 'Verify receipt', color: 'green', sidebarOnly: true, show: () => true },
  { path: '/desk-requests', icon: LifeBuoy, label: 'Support desk', color: 'green', sidebarOnly: true, show: (c) => c.can('desk.link') },
];

export function useNavItems(): NavItem[] {
  const { accountType } = useSession(); const { can } = usePermissions();
  const ctx: Ctx = { can: (c) => can(c), agency: accountType === 'agency' };
  return DEFS.filter((d) => d.show(ctx)).map((d) => ({ path: d.path, icon: d.icon, label: typeof d.label === 'function' ? d.label(ctx) : d.label, color: d.color, restricted: false, sidebarOnly: d.sidebarOnly, badge: d.badge }));
}
