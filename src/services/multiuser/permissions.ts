// The permission matrix of MULTIUSER_CONTRACT.md section 4 as DATA. One table drives can(), the UI, the rules tests and the
// fixtures AI2/AI3 import. Pure module (no imports besides types).
import type { PmsRole, ScopeMode } from '../../types/multiuser.ts';

/**
 * all        full access across the account
 * office     only inside the member's own office
 * scope      follows the member's scope: whole office, or only assigned properties when scope === 'assigned'
 * assigned   only assigned properties
 * limited    reduced field set / reduced target set (see CAPABILITY_NOTES)
 * pending    creates a request/pending record that a higher role confirms
 * read       read-only
 * own        only records the member raised
 * delegated  only when the owner delegated it to the office
 */
export type Grant = 'all' | 'office' | 'scope' | 'assigned' | 'limited' | 'pending' | 'read' | 'own' | 'delegated';
export type GrantRow = Partial<Record<PmsRole, Grant>>;

const O = 'owner', M = 'manager', C = 'caretaker', A = 'office_admin', G = 'agent', X = 'accountant';

export const PERMISSION_TABLE: Record<string, GrantRow> = {
  // Properties
  'property.view': { [O]: 'all', [M]: 'all', [C]: 'assigned', [A]: 'office', [G]: 'scope', [X]: 'read' },
  'property.create': { [O]: 'all', [M]: 'all', [A]: 'office' },
  'property.edit': { [O]: 'all', [M]: 'all', [A]: 'office' },
  'property.editLimited': { [G]: 'scope' },
  'property.editEconomics': { [O]: 'all', [A]: 'office' },
  'property.delete': { [O]: 'all', [A]: 'office' },
  'property.assignAgents': { [O]: 'all', [A]: 'office' },
  'property.move': { [O]: 'all' },
  // Tenants
  'tenant.view': { [O]: 'all', [M]: 'all', [C]: 'limited', [A]: 'office', [G]: 'scope', [X]: 'read' },
  'tenant.viewSensitive': { [O]: 'all', [M]: 'all', [A]: 'office', [G]: 'scope', [X]: 'read' },
  'tenant.create': { [O]: 'all', [M]: 'all', [A]: 'office', [G]: 'scope' },
  'tenant.edit': { [O]: 'all', [M]: 'all', [A]: 'office', [G]: 'scope' },
  'tenant.requestMoveOut': { [O]: 'all', [M]: 'all', [C]: 'pending', [A]: 'office', [G]: 'pending' },
  'tenant.confirmMoveOut': { [O]: 'all', [M]: 'all', [A]: 'office' },
  'tenant.delete': { [O]: 'all', [M]: 'limited', [A]: 'office' },
  // Invoices
  'invoice.view': { [O]: 'all', [M]: 'all', [C]: 'limited', [A]: 'office', [G]: 'scope', [X]: 'read' },
  'invoice.create': { [O]: 'all', [M]: 'all', [A]: 'office', [G]: 'scope' },
  'invoice.editUnpaid': { [O]: 'all', [M]: 'all', [A]: 'office', [G]: 'scope' },
  'invoice.deleteUnpaid': { [O]: 'all', [M]: 'all', [A]: 'office' },
  // NEVER granted: paid invoices are reversed, not deleted. Kept as an explicit empty row so tests and UI can assert it.
  'invoice.deletePaid': {},
  'invoice.reverse': { [O]: 'all', [A]: 'office' },
  // Payments
  'payment.record': { [O]: 'all', [M]: 'all', [A]: 'office', [G]: 'scope' },
  'payment.recordPending': { [C]: 'assigned' },
  'payment.viewLog': { [O]: 'all', [M]: 'all', [A]: 'office', [X]: 'read' },
  'payment.viewMini': { [C]: 'assigned', [G]: 'scope' },
  'payment.approve': { [O]: 'all', [M]: 'all', [A]: 'office' },
  // Money and reports
  'expense.write': { [O]: 'all', [M]: 'all', [A]: 'office', [X]: 'all' },
  'transcript.view': { [O]: 'all', [M]: 'all', [A]: 'office', [X]: 'all' },
  'transcript.finalize': { [O]: 'all', [M]: 'all', [A]: 'office', [X]: 'all' },
  'accounting.officePnl': { [O]: 'all', [A]: 'office', [X]: 'all' },
  'accounting.ho': { [O]: 'all', [X]: 'all' },
  'accounting.adjust': { [O]: 'all', [X]: 'all' },
  'data.export': { [O]: 'all', [M]: 'all', [A]: 'office', [X]: 'all' },
  // Staff
  'staff.view': { [O]: 'all', [M]: 'limited', [A]: 'limited', [X]: 'read' },
  'staff.add': { [O]: 'all', [M]: 'limited', [A]: 'limited' },
  'staff.remove': { [O]: 'all', [M]: 'limited', [A]: 'limited' },
  'staffPay.view': { [O]: 'all', [A]: 'limited', [X]: 'read' },
  'staffPay.edit': { [O]: 'all' },
  // Offices
  'office.manage': { [O]: 'all' },
  'office.delegatePaystack': { [O]: 'all' },
  'office.ownPaystack': { [A]: 'delegated' },
  // Account
  'billing.manage': { [O]: 'all' },
  'payout.edit': { [O]: 'all', [A]: 'delegated' },
  'sms.single': { [O]: 'all', [M]: 'all', [A]: 'office', [G]: 'scope' },
  'sms.bulk': { [O]: 'all', [M]: 'all', [A]: 'office' },
  // Conflicts and audit
  'conflict.view': { [O]: 'all', [M]: 'all', [A]: 'office', [G]: 'own', [X]: 'read' },
  'conflict.resolve': { [O]: 'all', [A]: 'office' },
  'audit.view': { [O]: 'all', [M]: 'limited', [A]: 'office', [X]: 'read' },
  // financial audit entries (payments, reversals, accounting adjustments, staff pay). Manager's audit.view is 'limited' to non-financial.
  'audit.financial': { [O]: 'all', [A]: 'office', [X]: 'read' },
  // Communications (one-way SMS from the HO credit pool; recipients are narrowed to the member's scope)
  'comms.send': { [O]: 'all', [M]: 'all', [A]: 'office', [G]: 'scope' },
  // Integrations
  'desk.link': { [O]: 'all' },
  'compliance.use': { [O]: 'all', [M]: 'all', [A]: 'office', [X]: 'read' },
  // Tenant credit screening (KES 100 per screening, every plan). The PAY callables re-check the role: owner, manager, office admin.
  'screening.use': { [O]: 'all', [M]: 'all', [A]: 'office' },
};

export type Capability = keyof typeof PERMISSION_TABLE | (string & {});

/** What 'limited' means per capability. Documentation + the strings the UI shows; rules/callables enforce the real thing. */
export const CAPABILITY_NOTES: Record<string, string> = {
  'tenant.view': 'caretaker: name, unit, phone and rent status only',
  'invoice.view': 'caretaker: assigned properties, status only',
  'tenant.delete': 'manager: only tenants with no arrears',
  'staff.view': 'manager: caretakers; office_admin: agents of own office; accountant: names and roles',
  'staff.add': 'manager: caretakers only; office_admin: agents of own office only',
  'staff.remove': 'manager: caretakers only; office_admin: agents of own office only',
  'staffPay.view': 'office_admin: agents of own office',
  'audit.view': 'manager: non-financial entries only',
};

export interface Me {
  role: PmsRole;
  officeId: string;
  scope: ScopeMode;
  /** Optional: property ids the member is assigned to (agents with scope 'assigned', caretakers). */
  assignedPropertyIds?: readonly number[];
}
export interface Ctx {
  officeId?: string;
  propertyId?: number;
  /** For 'delegated' grants: the office the action targets has been delegated by the owner. */
  delegated?: boolean;
  /** For 'own' grants: the record was raised by this member. */
  ownedByMe?: boolean;
  /** For 'limited' staff capabilities: the role of the person acted upon. */
  targetRole?: PmsRole;
  /** For 'limited' tenant.delete: tenant has arrears. */
  hasArrears?: boolean;
}

export function grantOf(role: PmsRole, capability: string): Grant | undefined {
  return PERMISSION_TABLE[capability]?.[role];
}

/** Roles a given role may add, remove or view in `staff.*` (the meaning of 'limited'). */
export function manageableRoles(role: PmsRole): readonly PmsRole[] {
  if (role === 'owner') return ['manager', 'caretaker', 'office_admin', 'agent', 'accountant'];
  if (role === 'manager') return ['caretaker'];
  if (role === 'office_admin') return ['agent'];
  return [];
}

function inOffice(me: Me, ctx?: Ctx): boolean {
  return !ctx?.officeId || ctx.officeId === me.officeId;
}
function inAssigned(me: Me, ctx?: Ctx): boolean {
  if (ctx?.propertyId === undefined || !me.assignedPropertyIds) return true; // unknown: the data layer filters, rules enforce
  return me.assignedPropertyIds.includes(ctx.propertyId);
}

/** Can this member perform `capability` in this context? Fail closed on anything unknown. */
export function can(me: Me, capability: Capability, ctx?: Ctx): boolean {
  const grant = grantOf(me.role, capability);
  if (!grant) return false;
  switch (grant) {
    case 'all':
    case 'read':
      return true;
    case 'pending':
      return inOffice(me, ctx) && inAssigned(me, ctx);
    case 'office':
      return inOffice(me, ctx);
    case 'assigned':
      return inOffice(me, ctx) && inAssigned(me, ctx);
    case 'scope':
      return me.scope === 'assigned' ? inOffice(me, ctx) && inAssigned(me, ctx) : inOffice(me, ctx);
    case 'own':
      return ctx?.ownedByMe === true;
    case 'delegated':
      return ctx?.delegated === true && inOffice(me, ctx);
    case 'limited': {
      if (capability.startsWith('staff.') || capability === 'staffPay.view') {
        if (!ctx?.targetRole) return true; // list-level visibility; the data layer narrows the rows
        if (!manageableRoles(me.role).includes(ctx.targetRole)) return false;
        return me.role === 'office_admin' ? inOffice(me, ctx) : true;
      }
      if (capability === 'tenant.delete') return ctx?.hasArrears === false;
      return true; // field-level reductions are applied by the data layer (CAPABILITY_NOTES)
    }
    default:
      return false;
  }
}

/** All capabilities a role holds at all (any grant), for building navigation and tests. */
export function capabilitiesOf(role: PmsRole): string[] {
  return Object.keys(PERMISSION_TABLE).filter((c) => PERMISSION_TABLE[c][role]);
}

/** True when the role may only READ the capability (accountant on operational data). */
export function isReadOnlyGrant(role: PmsRole, capability: string): boolean {
  return grantOf(role, capability) === 'read';
}
