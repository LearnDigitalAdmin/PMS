// PMS MULTI-USER — shared types and constants. Source of truth: MULTIUSER_CONTRACT.md v1.0.0 (section 2, 3.2).
// Pure module: no imports, no runtime dependencies, erasable syntax only (runs under node --experimental-strip-types).

export const CONTRACT_VERSION = '1.0.3';
export const HO_OFFICE_ID = 'HO';

export type AccountType = 'landlord' | 'agency';
export type PmsRole = 'owner' | 'manager' | 'caretaker' | 'office_admin' | 'agent' | 'accountant';
export type MemberCollection = 'pms_staff' | 'pms_officers' | 'pms_agents';
export const ROLE_COLLECTION: Record<PmsRole, MemberCollection | null> = {
  owner: null,
  manager: 'pms_staff',
  caretaker: 'pms_staff',
  accountant: 'pms_staff',
  office_admin: 'pms_officers',
  agent: 'pms_agents',
};
export const PMS_ROLES: readonly PmsRole[] = ['owner', 'manager', 'caretaker', 'office_admin', 'agent', 'accountant'];
/** Roles that exist per account type (contract 3.1). */
export const ROLES_BY_ACCOUNT: Record<AccountType, readonly PmsRole[]> = {
  landlord: ['owner', 'manager', 'caretaker'],
  agency: ['owner', 'office_admin', 'agent', 'accountant'],
};

export type MemberStatus = 'invited' | 'active' | 'suspended' | 'removed';
export type ScopeMode = 'account' | 'office' | 'assigned';
export type PlanId = 'free' | 'low' | 'business' | 'solo' | 'pro' | 'enterprise' | 'custom';

export interface ActorRef {
  uid: string;
  role: PmsRole | 'desk' | 'system' | 'paystack';
  officeId: string;
  deviceId?: string;
}

/** Fields stamped on EVERY synced business doc. */
export interface Stamped {
  officeId: string;
  assignedAgentUids: string[];
  createdBy: ActorRef;
  updatedBy: ActorRef;
  rev: number;
  updatedAt: string;
}

export interface PmsMember {
  uid: string;
  rootId: string;
  role: Exclude<PmsRole, 'owner'>;
  officeId: string;
  scope: ScopeMode;
  status: MemberStatus;
  name: string;
  phone: string;
  email: string;
  nationalId: string;
  linkedExistingUser: boolean;
  invitedBy: ActorRef;
  permVer: number;
  createdAt: string;
  updatedAt: string;
  removedAt?: string;
}

export interface StaffPay {
  memberUid: string;
  officeId: string;
  memberRole?: PmsRole; // stamped by the server (contract 16.3)
  amount: number;
  payDay: number;
  costCentre: 'office' | 'ho';
  startDate: string;
  endDate?: string;
  updatedAt: string;
}

export interface Office {
  id: string;
  name: string;
  code: string;
  adminUid: string;
  status: 'active' | 'suspended' | 'closed';
  paystackMode: 'ho' | 'own';
  paymentInfo?: { accountId: string; businessName: string; settlementBank: string; accountLast4: string };
  smsTokenPolicy: 'shared' | { monthlyCap: number };
  createdAt: string;
  createdBy: ActorRef;
}

export interface PmsClaims {
  role: 'landlord' | 'member';
  agentId: string; // = rootId (legacy claim name, kept for back-compat)
  pmsRole: PmsRole;
  officeId: string;
  scope: ScopeMode;
  permVer: number;
}

// ---- Money ----
export type PaymentStatus = 'applied' | 'pending_approval' | 'held' | 'reversed';
export type PaymentSource = 'paystack' | 'manual' | 'desk' | 'import';

export interface PaymentDoc extends Stamped {
  uid: string;
  invoiceId: number;
  invoiceKey: string;
  propertyId: number;
  tenantId: number;
  amount: number;
  paymentDate: string;
  method: string;
  reference?: string;
  source: PaymentSource;
  status: PaymentStatus;
  fp: string;
  nfp: string;
  notes?: string;
  reversalOf?: string;
}

/** Extra field on invoice docs of a multi-user root: sha256(invoiceKey), the id of the invoiceKeys gate doc (contract 16.2). */
export interface InvoiceGateFields { invoiceKeyHash: string }

export type ConflictKind = 'payment_amount' | 'invoice_amount' | 'overpay' | 'paystack_vs_manual';
export interface Contender {
  actor: ActorRef;
  at: string;
  source: PaymentSource | 'invoice';
  amount: number;
  paymentDate?: string;
  method?: string;
  reference?: string;
  payload: Record<string, unknown>;
}
export interface SyncConflict {
  id: string;
  kind: ConflictKind;
  invoiceKey: string;
  propertyId: number;
  officeId: string;
  first: Contender;
  second: Contender;
  status: 'open' | 'resolved';
  createdAt: string;
  nag: { count: number; lastAt: string | null; level: 0 | 1 | 2; escalatedAt: string | null };
  resolution?: {
    kind: 'keep_first' | 'accept_second' | 'modify' | 'keep_both';
    amount?: number;
    note: string;
    by: ActorRef;
    at: string;
  };
}

export interface AuditEntry {
  id: string;
  at: string;
  actor: ActorRef;
  officeId: string;
  action: string;
  entity: { kind: string; id: string };
  summary: string;
  before?: unknown;
  after?: unknown;
}

export interface MoveOutRequest {
  id: string;
  tenantId: number;
  propertyId: number;
  officeId: string;
  requestedBy: ActorRef;
  requestedAt: string;
  moveOutDate: string;
  reason?: string;
  status: 'pending' | 'confirmed' | 'rejected';
  decidedBy?: ActorRef;
  decidedAt?: string;
}

export interface NotificationDoc {
  id: string;
  toUid: string;
  kind: 'conflict' | 'conflict_escalated' | 'move_out' | 'pending_payment' | 'salary' | 'general';
  title: string;
  body: string;
  link?: string;
  createdAt: string;
  readAt?: string;
  persistent: boolean;
}

export interface Rollup {
  period: string;
  subjectKind: 'office' | 'agent';
  subjectId: string;
  officeId?: string; // stamped on agent rollups (contract 16.4)
  properties: number;
  units: number;
  occupiedUnits: number;
  tenants: number;
  invoiced: number;
  collected: number;
  arrears: number;
  arrearsAgeing: { d0_30: number; d31_60: number; d61_90: number; d90p: number };
  collectionRate: number;
  commissionNet: number;
  collectionCost: number;
  salaryCost: number;
  expenses: number;
  profit: number;
  openConflicts: number;
  generatedAt: string;
}

// ---- Error codes (contract 9) ----
export const MU_ERRORS = {
  alreadyRegistered: 'already-registered',
  ownsPmsAccount: 'owns-pms-account',
  alreadyMemberElsewhere: 'already-member-elsewhere',
  planLimit: 'plan-limit',
  forbiddenRole: 'forbidden-role',
  officeRequired: 'office-required',
  adminRequired: 'admin-required',
  idLeaseExhausted: 'ID_LEASE_EXHAUSTED',
} as const;

// ---- Plans (contract 3.2) ----
export type PlanFeature = 'landlordStaff' | 'agency' | 'offices' | 'agents' | 'accountants';
export interface PlanLimits {
  landlordStaff: number;
  agency: boolean;
  offices: number;
  agents: number;
  accountants: number;
}
export interface Entitlements {
  maxStaff?: number;
  maxOffices?: number;
  maxAgents?: number;
  maxAccountants?: number;
}

const NONE: PlanLimits = { landlordStaff: 0, agency: false, offices: 0, agents: 0, accountants: 0 };
export const PLAN_MATRIX: Record<PlanId, PlanLimits> = {
  free: NONE,
  low: NONE,
  solo: NONE,
  business: { landlordStaff: 3, agency: false, offices: 0, agents: 0, accountants: 0 },
  pro: { landlordStaff: 10, agency: true, offices: 1, agents: 10, accountants: 0 },
  enterprise: { landlordStaff: 25, agency: true, offices: 3, agents: 50, accountants: 2 },
  // custom: numbers come from entitlements; this row is the fallback when entitlements are missing (= enterprise).
  custom: { landlordStaff: 25, agency: true, offices: 3, agents: 50, accountants: 2 },
};

export function planLimits(plan: PlanId, entitlements?: Entitlements | null): PlanLimits {
  const base = PLAN_MATRIX[plan] ?? NONE;
  if (plan !== 'custom' || !entitlements) return base;
  return {
    landlordStaff: entitlements.maxStaff ?? base.landlordStaff,
    agency: true,
    offices: entitlements.maxOffices ?? base.offices,
    agents: entitlements.maxAgents ?? base.agents,
    accountants: entitlements.maxAccountants ?? base.accountants,
  };
}

/** True when the plan allows the feature. With `have`, true only while `have < limit` (room for one more). */
export function planCan(plan: PlanId, feature: PlanFeature, have?: number, entitlements?: Entitlements | null): boolean {
  const limits = planLimits(plan, entitlements);
  if (feature === 'agency') return limits.agency;
  const limit = limits[feature];
  if (have === undefined) return limit > 0;
  return have < limit;
}

// ---- Keys (contract 8.1) ----
export function invoiceKey(propertyId: number, tenantId: number, billingMonth: string): string {
  return `${propertyId}:${tenantId}:${billingMonth}`;
}
export function toMinor(amount: number): number {
  return Math.round(amount * 100);
}
