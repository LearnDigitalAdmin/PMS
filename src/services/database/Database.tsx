// Database.tsx - Complete SQLite Database Implementation with Transaction Fixes
import { defaultDueDate, describeLines, emptyUnitConfig, otherChargeLines, sumLines } from '../billing/billing';
import { parsePropertyConfig, parseUnitConfig, stringifyConfig, type PropertyConfig, type UnitConfig } from '../billing/billing';
import { idHighWater } from './idHighWater';
import { isEnterpriseTier } from '../tier';
import { type capSQLiteChanges } from '@capacitor-community/sqlite';
import { leaseNext, currentSession, officeCodeOf } from '../multiuser/runtime';
import { stampFor, paymentIdentity, officeInvoiceNumber, movesInvoice, APPLIED_SQL } from '../multiuser/stamp';

/** Thrown when the plan's tenant cap is reached; the UI shows its message as is. */
/** Called after any invoice's payment state changes, so the local tenant screening can refresh at once (registered by TenantScreeningService). */
let invoicePaymentHook: ((tenantId: number) => void) | null = null;
export const setInvoicePaymentHook = (fn: ((tenantId: number) => void) | null): void => { invoicePaymentHook = fn; };
export class TenantLimitError extends Error { constructor(message: string) { super(message); this.name = 'TenantLimitError'; } }
import { invoiceKey as muInvoiceKey } from '../../types/multiuser';
import { invoiceKeyHash } from '../multiuser/fingerprint';
import { newUid } from '../multiuser/audit.logic';
import { writeAudit } from '../multiuser/audit';
//import SQLiteConnectionManager from './Initializer';SQLiteDBConnection, t
import { USER_LIMITS, type UserTier, type UserType } from './FirebaseSync';
import { syncCoordinator } from '../sync/SyncCoordinator';
import { tables } from './Tables';
import { checkSafaricomPhone } from '../../utils/safaricom';
import {
  MAX_UNITS_PER_PROPERTY, unitSizeCode, validateUnitSpecs,
  normalizeUnitType, normalizeUnitSize, normalizeUnitCondition, normalizeUnitStatus,
  type UnitType, type UnitSize, type UnitCondition, type UnitStatus, type UnitSpec
} from './Units';
export type { UnitType, UnitSize, UnitCondition, UnitStatus, UnitSpec } from './Units';
import { argon2id, argon2Verify } from 'hash-wasm';
import { 
  UniversalConnectionManager as SQLiteConnectionManager,
  type UniversalSQLiteConnection  // Import the interface
} from './UniversalSQLiteAdapter';

/** SQLite expression for "now" as an ISO-8601 UTC string, so unit timestamps compare correctly with cloud timestamps. */
const NOW_ISO = `strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`;

// ==================== TYPE INTERFACES ====================
export interface User {
  id: number;
  name: string;
  email?: string;
  phone?: number;
  passwordHash?: string;
  isPremium: boolean;
  type: UserType; // New field for user type
  tier: UserTier; // 'free' | 'low' | 'business' | 'enterprise'
  storage: boolean; // Cloud storage and multi-device sync permission
  revenuekatUserId?: string; // RevenueCat user identifier
  selectedPropertyIds?: number[]; // For restricted users
  restrictedAccess: boolean; // When user exceeds limits
  createdAt: string;
  updatedAt: string;
}

// Keep existing interfaces but add access control fields where needed
export interface Property {
  id: number;
  userId: number;
  /** Multi-user: the office this property belongs to (undefined = head office). */
  officeId?: string;
  companyId?: number;
  name: string;
  address?: string;
  description?: string;
  image?: string;
  agentCommissionRate: number;
  maxUnits: number;
  billingMode: 'rent_only' | 'full'; // 'rent_only': invoices are rent-only, no water/power metering. 'full': itemized billing (default).
  isRestricted?: boolean; // Added for access control
  /** PYP-NNNN: unique owner id, allocated server-side the first time the property reaches Firestore. */
  ownerId?: string | null;
  /** The property owner's Safaricom number, stored as +2547XXXXXXXX. */
  ownerPhone?: string | null;
  ownerEmail?: string | null;
  /** Fixed fees (e.g. garbage collection) and other per-property billing settings. */
  config?: PropertyConfig;
  createdAt: string;
  updatedAt: string;
}

export interface Tenant {
  id: number;
  propertyId: number;
  name: string;
  phone?: string;
  email?: string;
  /** The leased unit's id (units.unit_number), e.g. BS-01. Copied from the unit. */
  unitNumber?: string;
  /** units.id of the leased unit. */
  unitId?: number | null;
  rentAmount: number;
  standingFees: number;
  depositAmount: number;
  leaseStart?: string;
  leaseEnd?: string;
  isActive: boolean;
  isRestricted?: boolean; // Added for access control
  createdAt: string;
  updatedAt: string;
}

// Enhanced input interface with validation
export interface UserWithCompanyInput {
  user: {
    id: number;
    name: string;
    email: string;
    phone?: number;
    password: string;
    type?: "free" | "paid";
    tier?: UserTier;
  };
  company?: CompanyInput;
}

// export interface User {
//   id: number;
//   name: string;
//   email?: string;
//   phone?: string;
//   passwordHash?: string;
//   isPremium: boolean;
//   createdAt: string;
//   updatedAt: string;
// }

// // export interface Property {
// //   id: number;
// //   userId: number;
// //   name: string;
// //   address?: string;
// //   description?: string;
// //   agentCommissionRate: number;
// //   createdAt: string;
// //   updatedAt: string;
// // }


// export interface Property {
//   id: number;
//   userId: number;
//   companyId?: number;
//   name: string;
//   address?: string;
//   description?: string;
//   image?: string; // Base64 encoded image
//   agentCommissionRate: number;
//   maxUnits: number;
//   createdAt: string;
//   updatedAt: string;
// }

export interface Unit {
  id: number;
  propertyId: number;
  /** Human unit id inside the property (BS-01, 1B-03, SH-02 ...). Passed to tenants as their unit number. */
  unitNumber: string;
  rentAmount: number;
  depositAmount: number;
  unitType: UnitType;
  unitSize: UnitSize;
  condition: UnitCondition;
  /** Meters, rates and fixed fees for billing (see services/billing). */
  config: UnitConfig;
  status: UnitStatus;
  /** Kept in step with status === 'occupied' for older queries. */
  isOccupied: boolean;
  createdAt: string;
  updatedAt: string;
}

// Updated input interfaces
export interface PropertyInput {
  userId: number;
  /** Multi-user: the office the property belongs to. Defaults to the creator's office (HO for owner/manager). */
  officeId?: string;
  companyId?: number;
  name: string;
  address?: string;
  description?: string;
  image?: string;
  agentCommissionRate?: number;
  maxUnits?: number;
  billingMode?: 'rent_only' | 'full';
  isRestricted?: boolean; // Added for access control
  /** Owner's Safaricom number. REQUIRED when creating a property; validated and stored as +2547XXXXXXXX. */
  ownerPhone?: string;
  /** Owner email (optional); a valid email lets the owner skip the Safaricom number. */
  ownerEmail?: string;
  /** Fixed fees (e.g. garbage collection) and other per-property billing settings. */
  config?: PropertyConfig;
  /** Units to create with the property (required on create). maxUnits becomes the total count. */
  units?: UnitSpec[];
}

export interface UnitInput {
  propertyId: number;
  /** Optional: generated from the size (BS-01, BS-02 ...) when omitted. */
  unitNumber?: string;
  rentAmount: number;
  depositAmount?: number;
  unitType?: UnitType;
  unitSize?: UnitSize;
  condition?: UnitCondition;
  config?: UnitConfig;
  status?: UnitStatus;
}

export interface PropertyWithUnits {
  id: number;
  userId: number;
  /** Multi-user: the office this property belongs to (undefined = head office). */
  officeId?: string;
  companyId?: number;
  name: string;
  address?: string;
  description?: string;
  image?: string; //extends Property  Base64 encoded image
  agentCommissionRate: number;
  maxUnits: number;
  billingMode: 'rent_only' | 'full';
  ownerId?: string | null;
  ownerPhone?: string | null;
  ownerEmail?: string | null;
  /** Fixed fees (e.g. garbage collection) and other per-property billing settings. */
  config?: PropertyConfig;
  createdAt: string;
  updatedAt: string;
  units: Unit[];
  monthlyRevenue: number;
  occupancyRate: number;
}


// export interface Tenant {
//   id: number;
//   propertyId: number;
//   name: string;
//   phone?: string;
//   email?: string;
//   unitNumber?: string;
//   rentAmount: number;
//   standingFees: number;
//   depositAmount: number;
//   leaseStart?: string;
//   leaseEnd?: string;
//   isActive: boolean;
//   createdAt: string;
//   updatedAt: string;
// }

export type Settlement = 'commission' | 'full' | 'agency';

export interface Invoice {
  rentSettlement?: Settlement | null;
  otherSettlement?: Settlement | null;
  id: number;
  tenantId: number;
  propertyId: number;
  invoiceNumber: string;
  billingMonth: string; // YYYY-MM format
  rentAmount: number;
  waterCurrentReading: number;
  waterPreviousReading: number;
  waterStandingFee: number;
  waterUnitPrice: number;
  powerCurrentReading: number;
  powerPreviousReading: number;
  powerUnitPrice: number;
  otherCharges: number;
  otherChargesDescription?: string;
  totalAmount: number;
  amountPaid: number;
  arrears: number;
  isPaid: boolean;
  dueDate?: string;
  paidDate?: string;
  createdAt: string;
  updatedAt: string;
}

export interface InvoiceInput {
  rentSettlement?: Settlement | null;
  otherSettlement?: Settlement | null;
  id: number; 
  tenantId: number;
  propertyId: number;
  billingMonth: string;
  rentAmount: number;
  waterCurrentReading?: number;
  waterPreviousReading?: number;
  waterStandingFee?: number;
  waterUnitPrice?: number;
  powerCurrentReading?: number;
  powerPreviousReading?: number;
  powerUnitPrice?: number;
  otherCharges?: number;
  otherChargesDescription?: string;
  dueDate?: string;
  isPaid?: string;
  invoiceNumber?: string;
  totalAmount?: number;
}

export interface Payment {
  id: number;
  invoiceId: number;
  amount: number;
  paymentDate: string;
  paymentMethod?: string;
  notes?: string;
  createdAt: string;
  // Multi-user (MULTIUSER_CONTRACT 2, 8, 18). Optional: rows from before multi-user are 'applied' manual payments.
  uid?: string;
  status?: 'applied' | 'pending_approval' | 'held' | 'reversed';
  source?: 'paystack' | 'manual' | 'desk' | 'import';
  reference?: string;
  reversalOf?: string;
  officeId?: string;
  hasOpenConflict?: boolean;
}

// Input interfaces for creation
// export interface PropertyInput {
//   userId: number;
//   name: string;
//   address?: string;
//   description?: string;
//   agentCommissionRate?: number;
// }

export interface TenantInput {
  id?: number; // Optional for creation
  propertyId: number;
  name: string;
  phone?: string;
  email?: string;
  unitNumber?: string;
  /** The unit to lease (must be vacant). Rent and unit number are taken from it. */
  unitId?: number | null;
  rentAmount: number;
  standingFees?: number;
  depositAmount?: number;
  leaseStart?: string;
  leaseEnd?: string;
  isRestricted?: boolean;
  /** Same person, another unit: the ID is already on a row here, so this lease gets its own row id and remembers the person's ID as holderId. */
  additionalUnit?: boolean;
}

// Dashboard and analytics interfaces
export interface DashboardData {
  totalProperties: number;
  totalTenants: number;
  monthlyRevenue: number;
  totalArrears: number;
  paidInvoices: number;
  unpaidInvoices: number;
  occupancyRate: number;
  /**
   * Base rent of the invoices that have been paid or part-paid (the same rule the landlord transcript uses).
   * Agent commission is charged on THIS, never on water/power/other charges.
   */
  rentCollected: number;
  /** Total unit capacity (sum of max_units) across the properties in scope. */
  totalUnits: number;
  /** Units currently occupied: distinct active, unrestricted tenants across the properties in scope. */
  occupiedUnits: number;
}

export interface MonthlyStats {
  month: string;
  revenue: number;
  expenses: number;
  profit: number;
  paidCount: number;
  unpaidCount: number;
}

export interface InvoiceFilters {
  propertyId?: number;
  tenantId?: number;
  billingMonth?: string;
  /** Header office switcher: only invoices of this office ('HO' = head office). */
  officeId?: string;
  isPaid?: boolean;
  startDate?: string;
  endDate?: string;
}

export interface PropertyWithTenants extends Property {
  tenants: Tenant[];
  monthlyRevenue: number;
  agentIncome: number;
  occupancyRate: number;
}

export interface TenantWithInvoices extends Tenant {
  currentInvoice?: Invoice;
  totalArrears: number;
  lastPaymentDate?: string;
}

export interface InvoiceWithDetails extends Invoice {
  tenantName: string;
  propertyName: string;
  tenantPhone?: string;
  tenantEmail?: string;
}

export interface Company {
  id: number;
  userId: number;
  name: string;
  address?: string;
  phone?: string;
  email?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CompanyInput {
  //id: number;
  name: string;
  address?: string;
  phone?: string;
  email?: string;
}

// export interface UserWithCompanyInput {
//   user: {
//     id: number;
//     name: string;
//     email: string;
//     phone?: string;
//     password: string;
//   };
//   company?: CompanyInput;
// }

export interface AuthResult {
  user: User;
  company?: Company;
}



// ==================== DATABASE MANAGER ====================

export class DatabaseManager {
  private connectionManager: SQLiteConnectionManager;
  //public db: SQLiteDBConnection | null = null;
  public db: UniversalSQLiteConnection | null = null;
  private readonly DB_NAME = 'Plot';
  // 2. FIX: Add missing USER_LIMITS constant
USER_LIMITS: any = USER_LIMITS;

  constructor() {
    this.connectionManager = SQLiteConnectionManager.getInstance();
  }

  // Shared in-flight/completed promise so every caller (AuthWrapper, App,
  // React StrictMode's double effects) awaits the SAME initialization instead
  // of racing it and touching `this.db` while it is still null.
  private initPromise: Promise<void> | null = null;

  initializeDatabase(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = this.runInitializeDatabase().catch((error) => {
        this.initPromise = null; // allow a retry after a failure
        throw error;
      });
    }
    return this.initPromise;
  }

  private async runInitializeDatabase(): Promise<void> {
    try {
      console.log('Initializing Database...');
      
      this.db = await this.connectionManager.getConnection(this.DB_NAME);
      
      await tables.initializeDatabase();

      //await this.cleanupStaleCache();
      await this.optimizeAgentSummaryTables();
      
      console.log('Database initialized successfully');
    } catch (error) {
      console.error('Error initializing database:', error);
      throw error;
    }
  }

  // ==================== INITIALIZATION ====================
  // ==================== ADDITIONAL DATABASE.TSX SECURITY PATCHES ====================

// 1. FIX: Secure getPropertiesWithUnits (prevents data leakage)
async getPropertiesWithUnits(userId: number): Promise<PropertyWithUnits[]> {
  try {
    const user = await this.getUserById(userId);
    if (!user) return [];

    // CRITICAL: Only get accessible properties
    let query = `
      SELECT 
        p.*,
        COUNT(u.id) as unit_count,
        COUNT(CASE WHEN u.is_occupied = 1 THEN 1 END) as occupied_units,
        SUM(CASE WHEN u.is_occupied = 1 THEN u.rent_amount ELSE 0 END) as monthly_revenue
      FROM properties p
      LEFT JOIN units u ON p.id = u.property_id
      WHERE p.user_id = ? AND p.is_restricted = 0
      GROUP BY p.id
      ORDER BY p.created_at DESC
    `;
    
    const result = await this.db!.query(query, [userId]);
    const properties = result.values || [];
    
    const propertiesWithUnits: PropertyWithUnits[] = [];
    
    for (const prop of properties) {
      const units = await this.getUnitsByProperty(prop.id);
      propertiesWithUnits.push({
        ...this.mapToProperty(prop),
        units,
        monthlyRevenue: prop.monthly_revenue || 0,
        occupancyRate: prop.unit_count > 0 ? (prop.occupied_units / prop.unit_count) * 100 : 0
      });
    }
    
    return propertiesWithUnits;
  } catch (error) {
    console.error('Error getting properties with units:', error);
    return [];
  }
}

// 2. FIX: Secure getPropertiesWithTenants (prevents data leakage)
async getPropertiesWithTenants(userId: number): Promise<PropertyWithTenants[]> {
  try {
    const user = await this.getUserById(userId);
    if (!user) return [];

    // CRITICAL: Only accessible properties and tenants
    const query = `
      SELECT 
        p.*,
        COUNT(CASE WHEN t.is_restricted = 0 THEN t.id END) as tenant_count,
        SUM(CASE WHEN t.is_restricted = 0 THEN t.rent_amount ELSE 0 END) as monthly_revenue,
        COUNT(CASE WHEN t.is_active = 1 AND t.is_restricted = 0 THEN 1 END) as active_tenants
      FROM properties p
      LEFT JOIN tenants t ON p.id = t.property_id
      WHERE p.user_id = ? AND p.is_restricted = 0
      GROUP BY p.id
      ORDER BY p.created_at DESC
    `;
    
    const result = await this.db!.query(query, [userId]);
    const properties = result.values || [];
    
    const propertiesWithTenants: PropertyWithTenants[] = [];
    
    for (const prop of properties) {
      const tenants = await this.getTenantsByProperty(prop.id);
      const monthlyRevenue = prop.monthly_revenue || 0;
      
      propertiesWithTenants.push({
        ...this.mapToProperty(prop),
        tenants,
        monthlyRevenue,
        agentIncome: monthlyRevenue * (prop.agent_commission_rate || 0) / 100,
        occupancyRate: prop.max_units > 0 ? (prop.active_tenants / prop.max_units) * 100 : 0
      });
    }
    
    return propertiesWithTenants;
  } catch (error) {
    console.error('Error getting properties with tenants:', error);
    return [];
  }
}

/** Plan limit: a plan's tenant total is also its unit total (e.g. 300 tenants = 300 units). Counts all the user's properties. */
private async assertUnitCapacity(propertyId: number, adding: number): Promise<void> {
  const property = await this.getPropertyById(propertyId);
  if (!property) throw new Error('Property not found');
  const user = await this.getUserById(property.userId);
  if (!user) return;
  const limit = (USER_LIMITS[user.tier as keyof typeof USER_LIMITS] || USER_LIMITS.free).totalTenants;
  if (limit === -1) return;
  const result = await this.db!.query(
    'SELECT COUNT(*) AS n FROM units WHERE property_id IN (SELECT id FROM properties WHERE user_id = ?)',
    [property.userId]
  );
  const current = result.values?.[0]?.n || 0;
  if (current + adding > limit) {
    throw new Error(`Your plan allows ${limit} units in total (you have ${current}). Upgrade to add more.`);
  }
}

/**
 * Live sync, online first: the change is saved locally, remembered in the outbox, and pushed right away when online. If the
 * push cannot happen (offline, a failed request) it stays in the outbox and is retried until it succeeds, so nothing is lost
 * and nothing waits for a timer. Plans without cloud storage stay on the device.
 */
/** Public handle for the multi-user ports: queue a live push after a change they made through SQL. */
queueLiveSync(propertyId: number, only: { unitIds?: number[]; tenantId?: number; invoiceId?: number } = {}): void {
  this.liveSync(propertyId, only);
}

private liveSync(propertyId: number, only: { unitIds?: number[]; tenantId?: number; invoiceId?: number } = {}): void {
  void (async () => {
    try {
      const property = await this.getPropertyById(propertyId);
      if (!property) return;
      await syncCoordinator.submit(property.userId, {
        kind: 'live',
        key: `${propertyId}:t${only.tenantId ?? ''}:i${only.invoiceId ?? ''}:u${(only.unitIds ?? []).join(',')}`,
        propertyId,
        payload: only,
      });
    } catch (error) {
      console.warn('Live sync could not be queued:', error);
    }
  })();
}

// 3. FIX: Secure createUnit with property validation
async createUnit(unit: UnitInput): Promise<Unit> {
  // CRITICAL: Validate property access before creating unit
  const property = await this.getPropertyById(unit.propertyId);
  if (!property) {
    throw new Error('Property not found');
  }
  
  if (property.isRestricted) {
    throw new Error('Cannot create unit for restricted property. Upgrade your plan to access.');
  }

  // Check if property has reached max units
  const existingUnits = await this.getUnitsByProperty(unit.propertyId);
  if (existingUnits.length >= property.maxUnits) {
    throw new Error(`Property has reached maximum units limit (${property.maxUnits})`);
  }
  if (!(unit.rentAmount > 0)) {
    throw new Error('A unit needs a rent amount greater than 0');
  }
  await this.assertUnitCapacity(unit.propertyId, 1);

  const unitSize = normalizeUnitSize(unit.unitSize);
  const unitNumber = unit.unitNumber?.trim() || await this.nextUnitNumber(unit.propertyId, unitSize);
  const status = normalizeUnitStatus(unit.status);
  const id = await this.nextUnitId(unit.propertyId);

  await this.db!.run(`
    INSERT INTO units (
      id, property_id, unit_number, rent_amount, deposit_amount,
      unit_type, unit_size, unit_condition, status, is_occupied, created_at, updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${NOW_ISO}, ${NOW_ISO})
  `, [
    id,
    unit.propertyId,
    unitNumber,
    unit.rentAmount,
    unit.depositAmount || 0,
    normalizeUnitType(unit.unitType),
    unitSize,
    normalizeUnitCondition(unit.condition),
    status,
    status === 'occupied' ? 1 : 0
  ]);

  await this.stampRow('units', id, unit.propertyId);
  this.liveSync(unit.propertyId, { unitIds: [id] });
  const createdUnit = await this.getUnitById(id);
  if (!createdUnit) {
    throw new Error('Failed to retrieve created unit');
  }
  return createdUnit;
}

/** Unit ids are propertyId * 1000 + n, so a unit keeps the same id on every device and in Firestore. */
private async nextUnitId(propertyId: number): Promise<number> {
  const base = propertyId * 1000;
  const result = await this.db!.query(
    'SELECT MAX(id) AS max_id FROM units WHERE id > ? AND id <= ?',
    [base, base + MAX_UNITS_PER_PROPERTY]
  );
  const next = (result.values?.[0]?.max_id || base) + 1;
  if (next > base + MAX_UNITS_PER_PROPERTY) {
    throw new Error(`A property can have at most ${MAX_UNITS_PER_PROPERTY} units`);
  }
  return next;
}

/** BS-01, BS-02 ... the first free number for this size inside the property. */
private async nextUnitNumber(propertyId: number, size: UnitSize): Promise<string> {
  const code = unitSizeCode(size);
  const result = await this.db!.query('SELECT unit_number FROM units WHERE property_id = ?', [propertyId]);
  const taken = new Set((result.values || []).map((r: any) => String(r.unit_number).toUpperCase()));
  for (let n = 1; n <= MAX_UNITS_PER_PROPERTY; n++) {
    const candidate = `${code}-${String(n).padStart(2, '0')}`;
    if (!taken.has(candidate)) return candidate;
  }
  throw new Error('No free unit number left for this size');
}

/**
 * Creates the units chosen in the "add units" builder (each row = `count` identical units).
 * Raises the property's max_units when needed so max_units never drops below the number of units.
 */
async createUnitsFromSpecs(propertyId: number, specs: UnitSpec[]): Promise<Unit[]> {
  const problem = validateUnitSpecs(specs);
  if (problem) throw new Error(problem);

  const property = await this.getPropertyById(propertyId);
  if (!property) throw new Error('Property not found');
  if (property.isRestricted) {
    throw new Error('Cannot create unit for restricted property. Upgrade your plan to access.');
  }

  const total = specs.reduce((sum, spec) => sum + spec.count, 0);
  await this.assertUnitCapacity(propertyId, total);
  const existing = (await this.getUnitsByProperty(propertyId)).length;
  if (existing + total > MAX_UNITS_PER_PROPERTY) {
    throw new Error(`A property can have at most ${MAX_UNITS_PER_PROPERTY} units`);
  }
  if (existing + total > property.maxUnits) {
    await this.db!.run(`UPDATE properties SET max_units = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [existing + total, propertyId]);
  }

  const created: Unit[] = [];
  for (const spec of specs) {
    for (let i = 0; i < spec.count; i++) {
      created.push(await this.createUnit({
        propertyId,
        rentAmount: spec.rentAmount,
        depositAmount: spec.depositAmount,
        unitType: spec.unitType,
        unitSize: spec.unitSize,
        condition: spec.condition
      }));
    }
  }
  this.liveSync(propertyId, { unitIds: created.map(u => u.id) });
  return created;
}

// 4. FIX: Secure getUnitsByProperty (prevents access to restricted properties)
async getUnitsByProperty(propertyId: number): Promise<Unit[]> {
  try {
    const property = await this.getPropertyById(propertyId);
    if (!property || property.isRestricted) {
      return []; // Return empty for restricted properties
    }

    const query = `
      SELECT * FROM units 
      WHERE property_id = ? 
      ORDER BY unit_number ASC
    `;
    
    const result = await this.db!.query(query, [propertyId]);
    return this.mapToUnits(result.values || []);
  } catch (error) {
    console.error('Error getting units by property:', error);
    return [];
  }
}

// 5. FIX: Secure updateUnit with validation
async updateUnit(id: number, unit: Partial<UnitInput>): Promise<void> {
  // CRITICAL: Validate unit access through property
  const existingUnit = await this.getUnitById(id);
  if (!existingUnit) {
    throw new Error('Unit not found');
  }
  
  const property = await this.getPropertyById(existingUnit.propertyId);
  if (!property || property.isRestricted) {
    throw new Error('Cannot update unit for restricted property. Upgrade your plan to access.');
  }

  const fields = [];
  const values = [];
  
  if (unit.unitNumber !== undefined) {
    fields.push('unit_number = ?');
    values.push(unit.unitNumber);
  }
  if (unit.rentAmount !== undefined) {
    fields.push('rent_amount = ?');
    values.push(unit.rentAmount);
  }
  if (unit.depositAmount !== undefined) {
    fields.push('deposit_amount = ?');
    values.push(unit.depositAmount);
  }
  if (unit.unitType !== undefined) {
    fields.push('unit_type = ?');
    values.push(normalizeUnitType(unit.unitType));
  }
  if (unit.unitSize !== undefined) {
    fields.push('unit_size = ?');
    values.push(normalizeUnitSize(unit.unitSize));
  }
  if (unit.condition !== undefined) {
    fields.push('unit_condition = ?');
    values.push(normalizeUnitCondition(unit.condition));
  }
  if (unit.config !== undefined) {
    fields.push('unit_config = ?');
    values.push(stringifyConfig(unit.config));
  }
  // Occupancy is owned by the tenant flow; here a unit can only be marked vacant or under maintenance.
  if (unit.status !== undefined) {
    await this.setUnitStatus(id, unit.status);
  }
  
  fields.push(`updated_at = ${NOW_ISO}`);
  values.push(id);
  
  const query = `UPDATE units SET ${fields.join(', ')} WHERE id = ?`;
  await this.db!.run(query, values);
  this.liveSync(existingUnit.propertyId, { unitIds: [id] });
}

// 6. FIX: Secure deleteUnit with validation
async deleteUnit(id: number): Promise<void> {
  const unit = await this.getUnitById(id);
  if (!unit) {
    throw new Error('Unit not found');
  }
  
  const property = await this.getPropertyById(unit.propertyId);
  if (!property || property.isRestricted) {
    throw new Error('Cannot delete unit for restricted property. Upgrade your plan to access.');
  }
  
  if (unit.status === 'occupied') {
    throw new Error(`Unit ${unit.unitNumber} is occupied. Remove its tenant first.`);
  }
  
  await this.db!.run('DELETE FROM units WHERE id = ?', [id]);
  await this.queueDelete(property.userId, `units:${id}`, unit.propertyId, { unitId: id });
}

/** Units a new tenant can be given: vacant and not already leased. In edit mode the tenant's own unit stays selectable. */
async getAvailableUnits(propertyId: number, includeUnitId?: number | null): Promise<Unit[]> {
  try {
    const property = await this.getPropertyById(propertyId);
    if (!property || property.isRestricted) return [];

    const result = await this.db!.query(
      `SELECT * FROM units
       WHERE property_id = ?
         AND (
           (status = 'vacant' AND id NOT IN (SELECT unit_id FROM tenants WHERE unit_id IS NOT NULL))
           OR id = ?
         )
       ORDER BY unit_number ASC`,
      [propertyId, includeUnitId ?? -1]
    );
    return this.mapToUnits(result.values || []);
  } catch (error) {
    console.error('Error getting available units:', error);
    return [];
  }
}

/**
 * Marks a vacant unit occupied. Throws when the unit is not in this property, is under maintenance, or already has a
 * tenant, so two tenants can never lease the same unit. The conditional UPDATE also guards two quick submits.
 */
private async claimUnit(unitId: number, propertyId: number): Promise<Unit> {
  const unit = await this.getUnitById(unitId);
  if (!unit || unit.propertyId !== propertyId) {
    throw new Error('The selected unit does not belong to this property');
  }
  if (unit.status === 'maintenance') {
    throw new Error(`Unit ${unit.unitNumber} is under maintenance`);
  }
  const leased = await this.db!.query('SELECT id FROM tenants WHERE unit_id = ? LIMIT 1', [unitId]);
  if (unit.status !== 'vacant' || (leased.values?.length ?? 0) > 0) {
    throw new Error(`Unit ${unit.unitNumber} is already occupied`);
  }
  const result = await this.db!.run(
    `UPDATE units SET status = 'occupied', is_occupied = 1, updated_at = ${NOW_ISO} WHERE id = ? AND status = 'vacant'`,
    [unitId]
  );
  if (!result.changes?.changes) {
    throw new Error(`Unit ${unit.unitNumber} is already occupied`);
  }
  return { ...unit, status: 'occupied', isOccupied: true };
}

/** Occupied -> vacant. A unit marked as under maintenance is left alone. */
private async releaseUnit(unitId: number): Promise<void> {
  await this.db!.run(
    `UPDATE units SET status = 'vacant', is_occupied = 0, updated_at = ${NOW_ISO} WHERE id = ? AND status = 'occupied'`,
    [unitId]
  );
}

/** Manual tracking: vacant <-> maintenance. Occupied is only ever set by leasing the unit to a tenant. */
async setUnitStatus(id: number, status: UnitStatus): Promise<void> {
  const unit = await this.getUnitById(id);
  if (!unit) throw new Error('Unit not found');
  const next = normalizeUnitStatus(status);
  if (next === 'occupied') {
    throw new Error('A unit becomes occupied when a tenant is added to it');
  }
  if (unit.status === 'occupied') {
    throw new Error(`Unit ${unit.unitNumber} is occupied. Remove its tenant first.`);
  }
  await this.db!.run(
    `UPDATE units SET status = ?, is_occupied = 0, updated_at = ${NOW_ISO} WHERE id = ?`,
    [next, id]
  );
  this.liveSync(unit.propertyId, { unitIds: [id] });
}

/** A unit that has a tenant is occupied (repairs a unit whose status lagged behind a synced tenant). */
async reconcileUnitOccupancy(): Promise<void> {
  await this.db!.run(`
    UPDATE units SET status = 'occupied', is_occupied = 1, updated_at = ${NOW_ISO}
    WHERE status != 'occupied' AND id IN (SELECT unit_id FROM tenants WHERE unit_id IS NOT NULL)
  `);
}

/**
 * One-off, idempotent: tenants created before units existed have a free-text unit number. Give each a real unit
 * (rent and deposit taken from the tenant) and link it, so existing properties start tracking units too.
 */
async backfillUnitsFromTenants(): Promise<void> {
  await this.db!.run(`UPDATE units SET status = 'occupied' WHERE is_occupied = 1 AND status = 'vacant'`);

  const legacy = await this.db!.query(
    `SELECT id, property_id, unit_number, rent_amount, deposit_amount, is_active
     FROM tenants
     WHERE unit_id IS NULL AND TRIM(COALESCE(unit_number, '')) <> ''`
  );
  for (const t of (legacy.values || [])) {
    try {
      const label = String(t.unit_number).trim();
      const found = await this.db!.query(
        'SELECT id FROM units WHERE property_id = ? AND unit_number = ?',
        [t.property_id, label]
      );
      let unitId: number | undefined = found.values?.[0]?.id;
      if (unitId === undefined) {
        unitId = await this.nextUnitId(t.property_id);
        await this.db!.run(`
          INSERT INTO units (
            id, property_id, unit_number, rent_amount, deposit_amount,
            unit_type, unit_size, unit_condition, status, is_occupied, created_at, updated_at
          )
          VALUES (?, ?, ?, ?, ?, 'residential', 'other', 'maintained', ?, ?, ${NOW_ISO}, ${NOW_ISO})
        `, [unitId, t.property_id, label, t.rent_amount || 0, t.deposit_amount || 0,
            t.is_active ? 'occupied' : 'vacant', t.is_active ? 1 : 0]);
      } else if (t.is_active) {
        await this.db!.run(`UPDATE units SET status = 'occupied', is_occupied = 1 WHERE id = ? AND status = 'vacant'`, [unitId]);
      }
      await this.db!.run('UPDATE tenants SET unit_id = ? WHERE id = ?', [unitId, t.id]);
    } catch (error) {
      console.warn(`Unit backfill skipped for tenant ${t.id}:`, error);
    }
  }

  // max_units must never be lower than the number of units.
  await this.db!.run(`
    UPDATE properties
    SET max_units = (SELECT COUNT(*) FROM units WHERE units.property_id = properties.id)
    WHERE max_units < (SELECT COUNT(*) FROM units WHERE units.property_id = properties.id)
  `);
}

// 7. FIX: Secure getTenantsWithInvoices (prevents data leakage)
async getTenantsWithInvoices(propertyId: number, billingMonth?: string): Promise<TenantWithInvoices[]> {
  try {
    const property = await this.getPropertyById(propertyId);
    if (!property || property.isRestricted) {
      return []; // Return empty for restricted properties
    }

    const query = `
      SELECT 
        t.*,
        i.id as current_invoice_id,
        i.total_amount as current_invoice_total,
        i.is_paid as current_invoice_paid,
        SUM(i.arrears) as total_arrears,
        MAX(p.payment_date) as last_payment_date
      FROM tenants t
      LEFT JOIN invoices i ON t.id = i.tenant_id ${billingMonth ? 'AND i.billing_month = ?' : ''}
      LEFT JOIN payments p ON i.id = p.invoice_id
      WHERE t.property_id = ? AND t.is_restricted = 0
      GROUP BY t.id
      ORDER BY t.name ASC
    `;
    
    const params = billingMonth ? [billingMonth, propertyId] : [propertyId];
    const result = await this.db!.query(query, params);
    
    const tenantsWithInvoices: TenantWithInvoices[] = [];
    
    for (const row of result.values || []) {
      const tenant = this.mapToTenant(row);
      const currentInvoice = row.current_invoice_id ? 
        await this.getInvoiceById(row.current_invoice_id) : undefined;
      
      tenantsWithInvoices.push({
        ...tenant,
        currentInvoice: currentInvoice || undefined,
        totalArrears: row.total_arrears || 0,
        lastPaymentDate: row.last_payment_date
      });
    }
    
    return tenantsWithInvoices;
  } catch (error) {
    console.error('Error getting tenants with invoices:', error);
    return [];
  }
}

// 8. FIX: Secure searchTenants (respects restrictions)
async searchTenants(propertyId: number, searchTerm: string): Promise<Tenant[]> {
  try {
    const property = await this.getPropertyById(propertyId);
    if (!property || property.isRestricted) {
      return []; // Return empty for restricted properties
    }

    const query = `
      SELECT * FROM tenants 
      WHERE property_id = ? AND is_restricted = 0 AND (
        name LIKE ? OR 
        unit_number LIKE ? OR 
        phone LIKE ?
      )
      ORDER BY name ASC
    `;
    
    const searchPattern = `%${searchTerm}%`;
    const result = await this.db!.query(query, [
      propertyId, searchPattern, searchPattern, searchPattern
    ]);
    
    return this.mapToTenants(result.values || []);
  } catch (error) {
    console.error('Error searching tenants:', error);
    return [];
  }
}

// 9. FIX: Secure getMonthlyStats (only accessible data)
async getMonthlyStats(propertyId: number, year: number): Promise<MonthlyStats[]> {
  try {
    const property = await this.getPropertyById(propertyId);
    if (!property || property.isRestricted) {
      return []; // Return empty for restricted properties
    }

    const query = `
      SELECT 
        i.billing_month as month,
        SUM(CASE WHEN i.is_paid = 1 THEN i.total_amount WHEN i.amount_paid > 0 THEN i.amount_paid ELSE 0 END) as revenue,
        0 as expenses,
        SUM(CASE WHEN i.is_paid = 1 THEN i.total_amount WHEN i.amount_paid > 0 THEN i.amount_paid ELSE 0 END) as profit,
        COUNT(CASE WHEN i.is_paid = 1 THEN 1 END) as paid_count,
        COUNT(CASE WHEN i.is_paid = 0 THEN 1 END) as unpaid_count
      FROM invoices i
      JOIN tenants t ON i.tenant_id = t.id AND t.is_restricted = 0
      WHERE i.property_id = ? AND i.billing_month LIKE ?
      GROUP BY i.billing_month
      ORDER BY i.billing_month ASC
    `;
    
    const result = await this.db!.query(query, [propertyId, `${year}-%`]);
    
    return (result.values || []).map(row => ({
      month: row.month,
      revenue: row.revenue || 0,
      expenses: row.expenses || 0,
      profit: row.profit || 0,
      paidCount: row.paid_count || 0,
      unpaidCount: row.unpaid_count || 0
    }));
  } catch (error) {
    console.error('Error getting monthly stats:', error);
    return [];
  }
}

// 10. FIX: Add offline capability check method
async checkOfflineCapabilities(userId: number): Promise<{
  canWorkOffline: boolean;
  localDataCount: {
    properties: number;
    tenants: number;
    invoices: number;
    payments: number;
  };
  syncStatus: 'online' | 'offline' | 'sync_available' | 'sync_restricted';
}> {
  const user = await this.getUserById(userId);
  if (!user) {
    return {
      canWorkOffline: false,
      localDataCount: { properties: 0, tenants: 0, invoices: 0, payments: 0 },
      syncStatus: 'offline'
    };
  }

  // Count local accessible data
  const propertiesQuery = `SELECT COUNT(*) as count FROM properties WHERE user_id = ? AND is_restricted = 0`;
  const propResult = await this.db!.query(propertiesQuery, [userId]);
  const propertyCount = propResult.values?.[0]?.count || 0;

  const tenantsQuery = `
    SELECT COUNT(*) as count FROM tenants t 
    JOIN properties p ON t.property_id = p.id 
    WHERE p.user_id = ? AND t.is_restricted = 0 AND p.is_restricted = 0
  `;
  const tenantResult = await this.db!.query(tenantsQuery, [userId]);
  const tenantCount = tenantResult.values?.[0]?.count || 0;

  const invoicesQuery = `
    SELECT COUNT(*) as count FROM invoices i
    JOIN tenants t ON i.tenant_id = t.id AND t.is_restricted = 0
    JOIN properties p ON i.property_id = p.id AND p.is_restricted = 0
    WHERE p.user_id = ?
  `;
  const invoiceResult = await this.db!.query(invoicesQuery, [userId]);
  const invoiceCount = invoiceResult.values?.[0]?.count || 0;

  const paymentsQuery = `
    SELECT COUNT(*) as count FROM payments pay
    JOIN invoices i ON pay.invoice_id = i.id
    JOIN tenants t ON i.tenant_id = t.id AND t.is_restricted = 0
    JOIN properties p ON i.property_id = p.id AND p.is_restricted = 0
    WHERE p.user_id = ?
  `;
  const paymentResult = await this.db!.query(paymentsQuery, [userId]);
  const paymentCount = paymentResult.values?.[0]?.count || 0;

  // Determine sync status
  let syncStatus: 'online' | 'offline' | 'sync_available' | 'sync_restricted';
  if (!navigator.onLine) {
    syncStatus = 'offline';
  } else if (!this.canUserSync(user)) {
    syncStatus = 'sync_restricted';
  } else {
    syncStatus = 'sync_available';
  }

  return {
    canWorkOffline: true, // App ALWAYS works offline
    localDataCount: {
      properties: propertyCount,
      tenants: tenantCount,
      invoices: invoiceCount,
      payments: paymentCount
    },
    syncStatus
  };
}

// 11. FIX: Batch operations with proper validation
async createMultipleInvoicesForProperty(
  propertyId: number, 
  billingMonth: string,
  invoiceData: Partial<InvoiceInput>[]
): Promise<{ created: Invoice[]; errors: string[] }> {
  const property = await this.getPropertyById(propertyId);
  if (!property || property.isRestricted) {
    throw new Error('Cannot create invoices for restricted property. Upgrade your plan to access.');
  }

  const tenants = await this.getTenantsByProperty(propertyId);
  const created: Invoice[] = [];
  const errors: string[] = [];

  for (const tenant of tenants) {
    if (tenant.isRestricted) {
      errors.push(`Skipped restricted tenant: ${tenant.name}`);
      continue;
    }

    try {
      const invoice = await this.createInvoice({
        id: 0, // Will be auto-generated
        tenantId: tenant.id,
        propertyId: propertyId,
        billingMonth,
        rentAmount: tenant.rentAmount,
        ...invoiceData[0] // Apply default invoice data
      });
      created.push(invoice);
    } catch (error) {
      errors.push(`Failed to create invoice for ${tenant.name}: ${error}`);
    }
  }

  return { created, errors };
}

// 12. FIX: Enhanced updateUser method with tier validation
async updateUser(id: number, user: Partial<{
  name: string;
  email: string;
  phone: string;
  password: string;
  isPremium: boolean;
}>): Promise<void> {
  // CRITICAL: Get current user to preserve tier/type restrictions
  const currentUser = await this.getUserById(id);
  if (!currentUser) {
    throw new Error('User not found');
  }

  const fields = [];
  const values = [];
  
  if (user.name !== undefined) {
    fields.push('name = ?');
    values.push(user.name);
  }
  if (user.email !== undefined) {
    fields.push('email = ?');
    values.push(user.email.toLowerCase().trim());
  }
  if (user.phone !== undefined) {
    fields.push('phone = ?');
    values.push(user.phone);
  }
  if (user.password !== undefined) {
    const passwordHash = await this.hashPassword(user.password);
    fields.push('password_hash = ?');
    values.push(passwordHash);
  }
  if (user.isPremium !== undefined) {
    fields.push('is_premium = ?');
    values.push(user.isPremium ? 1 : 0);
  }
  
  fields.push('updated_at = CURRENT_TIMESTAMP');
  values.push(id);
  
  const query = `UPDATE users SET ${fields.join(', ')} WHERE id = ?`;
  await this.db!.run(query, values);

  // CRITICAL: Re-enforce limits after any user update
  await this.enforceTierLimitsImmediate(id);
}

// 13. FIX: Secure deletion with cascade validation


// 14. FIX: Secure payment operations with validation
/**
 * Record a payment received outside Paystack (cash, bank, M-Pesa to the landlord). The payment row is the ledger entry;
 * the invoice is then re-derived from the ledger: a part-payment leaves the invoice "partial" (is_paid stays 0, the balance
 * is its arrears and it is reminded when overdue); only a payment that covers the total marks it paid and clears arrears.
 */
async recordInvoicePayment(invoiceId: number, payment: {
  amount: number;
  paymentDate: string;
  paymentMethod?: string;
  notes?: string;
  reference?: string;
}): Promise<Payment> {
  const invoice = await this.getInvoiceById(invoiceId);
  if (!invoice) throw new Error('Invoice not found');
  if (!(payment.amount > 0)) throw new Error('Payment amount must be greater than zero');

  const tenant = await this.getTenantById(invoice.tenantId);
  const property = await this.getPropertyById(invoice.propertyId);
  if (!tenant || !property || tenant.isRestricted || property.isRestricted) {
    throw new Error('Cannot update invoice for restricted tenant/property. Upgrade your plan to access.');
  }

  // What was already collected through Paystack = amount_paid less the manual ledger (kept while offline, re-derived on sync).
  const manualBefore = await this.sumInvoicePayments(invoiceId);
  const paystackPart = Math.max(0, invoice.amountPaid - manualBefore);
  const created = await this.createPayment({ invoiceId, ...payment });
  // A caretaker's cash is a pending record until an approver confirms it: it must not move the invoice yet.
  if (!movesInvoice(created.status ?? 'applied')) return created;
  // The date the tenant actually paid (may be back-dated) is what the invoice records once it is settled
  await this.applyInvoiceTotals(invoiceId, paystackPart + manualBefore + payment.amount, payment.paymentDate);
  return created;
}

/**
 * Re-derive an invoice from everything collected through Paystack (summed from the server's successful transactions)
 * plus the manual payment ledger. Idempotent: running it again changes nothing.
 */
async applyInvoiceCollection(invoiceId: number, paystackCollected: number, paidDate?: string | null): Promise<void> {
  const manual = await this.sumInvoicePayments(invoiceId);
  await this.applyInvoiceTotals(invoiceId, paystackCollected + manual, paidDate);
}

private async sumInvoicePayments(invoiceId: number): Promise<number> {
  const result = await this.db!.query(`SELECT COALESCE(SUM(amount), 0) AS total FROM payments WHERE invoice_id = ? AND ${APPLIED_SQL}`, [invoiceId]);
  return Number(result.values?.[0]?.total) || 0;
}

/** The single place invoice payment state is written: amount_paid, arrears, is_paid and paid_date always move together. */
private async applyInvoiceTotals(invoiceId: number, collected: number, paidDate?: string | null): Promise<void> {
  const invoice = await this.getInvoiceById(invoiceId);
  if (!invoice) throw new Error('Invoice not found');
  const total = invoice.totalAmount || 0;
  const paid = Math.min(Math.max(0, Math.round(collected * 100) / 100), total);
  const arrears = Math.max(0, Math.round((total - paid) * 100) / 100);
  const full = paid >= total - 0.005 && paid > 0;
  await this.db!.run(
    `UPDATE invoices
     SET amount_paid = ?, arrears = ?, is_paid = ?,
         paid_date = CASE WHEN ? = 1 THEN COALESCE(paid_date, ?, CURRENT_DATE) ELSE NULL END,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`,
    [paid, arrears, full ? 1 : 0, full ? 1 : 0, paidDate ?? null, invoiceId]
  );
  try { invoicePaymentHook?.(Number(invoice.tenantId)); } catch { /* screening must never break a payment */ }
}

/** Applied payments (date + amount) for a set of invoices: the dated events the screening judges timing by. */
async getAppliedPaymentsForInvoices(invoiceIds: number[]): Promise<Array<{ invoiceId: number; amount: number; paymentDate: string }>> {
  if (!this.db || invoiceIds.length === 0) return [];
  const out: Array<{ invoiceId: number; amount: number; paymentDate: string }> = [];
  for (let i = 0; i < invoiceIds.length; i += 400) {
    const chunk = invoiceIds.slice(i, i + 400);
    const r = await this.db.query(`SELECT invoice_id, amount, payment_date FROM payments WHERE invoice_id IN (${chunk.map(() => '?').join(',')}) AND ${APPLIED_SQL}`, chunk);
    for (const row of (r.values ?? []) as any[]) out.push({ invoiceId: Number(row.invoice_id), amount: Number(row.amount) || 0, paymentDate: String(row.payment_date) });
  }
  return out;
}

// 15. FIX: Enhanced offline data export (for user data portability)
async exportUserDataOffline(userId: number): Promise<{
  user: User;
  companies: Company[];
  properties: Property[];
  units: Unit[];
  tenants: Tenant[];
  invoices: Invoice[];
  payments: Payment[];
  exportDate: string;
}> {
  const user = await this.getUserById(userId);
  if (!user) {
    throw new Error('User not found');
  }

  // Export only accessible data (respects tier limits)
  const companies = user.type === 'paid' ? 
    [await this.getCompanyByUserId(userId)].filter(Boolean) as Company[] : [];
  
  const properties = await this.getProperties(userId);
  const units: Unit[] = [];
  const tenants: Tenant[] = [];
  const invoices: Invoice[] = [];
  const payments: Payment[] = [];

  // Collect all related data for accessible properties only
  for (const property of properties) {
    if (!property.isRestricted) {
      // Get units
      const propertyUnits = await this.getUnitsByProperty(property.id);
      units.push(...propertyUnits);

      // Get tenants
      const propertyTenants = await this.getTenantsByProperty(property.id);
      tenants.push(...propertyTenants);

      // Get invoices and payments for each tenant
      for (const tenant of propertyTenants) {
        if (!tenant.isRestricted) {
          const tenantInvoices = await this.getInvoices({ tenantId: tenant.id });
          invoices.push(...tenantInvoices);

          for (const invoice of tenantInvoices) {
            const invoicePayments = await this.getPaymentsByInvoice(invoice.id);
            payments.push(...invoicePayments);
          }
        }
      }
    }
  }

  return {
    user,
    companies,
    properties,
    units,
    tenants,
    invoices,
    payments,
    exportDate: new Date().toISOString()
  };
}
  
  

  

  async cleanupStaleCache(): Promise<void> {
  if (!this.db) throw new Error('Database not initialized');

  try {
    const query = `
      DELETE FROM monthly_business_summaries 
      WHERE is_stale = 1 
      AND last_calculated < datetime('now', '-7 days')
    `;
    
    const result = await this.db.run(query);
    console.log(`Cleaned up ${result.changes} stale cache entries`);
  } catch (error) {
    console.error('Error cleaning up stale cache:', error);
    throw error;
  }
}

// Method to get database statistics for monitoring
async getAgentSummaryStats(): Promise<{
  businessExpenses: number;
  commissionSummaries: number;
  otherIncomeSummaries: number;
  businessSummaries: number;
  kpiHistory: number;
  staleCacheEntries: number;
}> {
  if (!this.db) throw new Error('Database not initialized');

  try {
    const queries = [
      'SELECT COUNT(*) as count FROM business_expenses',
      'SELECT COUNT(*) as count FROM agent_commission_summaries',
      'SELECT COUNT(*) as count FROM agent_other_income_summaries',
      'SELECT COUNT(*) as count FROM monthly_business_summaries',
      'SELECT COUNT(*) as count FROM agent_kpi_history',
      'SELECT COUNT(*) as count FROM monthly_business_summaries WHERE is_stale = 1'
    ];

    const results = await Promise.all(
      queries.map(query => this.db!.query(query))
    );

    return {
      businessExpenses: results[0].values?.[0]?.count || 0,
      commissionSummaries: results[1].values?.[0]?.count || 0,
      otherIncomeSummaries: results[2].values?.[0]?.count || 0,
      businessSummaries: results[3].values?.[0]?.count || 0,
      kpiHistory: results[4].values?.[0]?.count || 0,
      staleCacheEntries: results[5].values?.[0]?.count || 0
    };
  } catch (error) {
    console.error('Error getting agent summary stats:', error);
    throw error;
  }
}

// Method to vacuum and optimize the database
async optimizeAgentSummaryTables(): Promise<void> {
  if (!this.db) throw new Error('Database not initialized');

  try {
    // Analyze tables to update query planner statistics
    const tables = [
      'business_expenses',
      'agent_commission_summaries', 
      'agent_other_income_summaries',
      'monthly_business_summaries',
      'agent_kpi_history'
    ];

    for (const table of tables) {
      await this.db.run(`ANALYZE ${table}`);
    }

    console.log('Agent summary tables optimized successfully');
  } catch (error) {
    console.error('Error optimizing agent summary tables:', error);
    throw error;
  }
}

  // ==================== ENHANCED USER OPERATIONS ====================

  // ==================== CRITICAL FIXES FOR DATABASE.TSX ====================

// 1. FIX: Missing updateUserTierAndType implementation
async updateUserTierAndType(userId: number, tier: UserTier, type: UserType, storage: boolean = false): Promise<void> {
  const query = `
    UPDATE users 
    SET tier = ?, type = ?, storage = ?, is_premium = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `;
  
  const isPremium = type === 'paid' ? 1 : 0;
  await this.db!.run(query, [tier, type, storage ? 1 : 0, isPremium, userId]);
  
  await this.enforceTierLimitsImmediate(userId);
}

// 3. FIX: Immediate limit enforcement (no bypasses)
private async enforceTierLimitsImmediate(userId: number): Promise<void> {
  const user = await this.getUserById(userId);
  if (!user) return;

  const limits = this.USER_LIMITS[user.tier] || this.USER_LIMITS.free;
  const properties = await this.getProperties(userId);
  
  // CRITICAL: Enforce property limits immediately
  if (limits.properties !== -1 && properties.length > limits.properties) {
    // Select allowed properties (oldest first to maintain user's core data)
    const allowedProperties = properties
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
      .slice(0, limits.properties);
    
    const allowedIds = allowedProperties.map(p => p.id);
    
    // Update user restrictions
    await this.db!.run(`
      UPDATE users 
      SET selected_property_ids = ?, restricted_access = 1, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `, [JSON.stringify(allowedIds), userId]);
    
    // Mark properties as restricted/unrestricted
    await this.db!.run(`UPDATE properties SET is_restricted = 1 WHERE user_id = ?`, [userId]);
    if (allowedIds.length > 0) {
      const placeholders = allowedIds.map(() => '?').join(',');
      await this.db!.run(
        `UPDATE properties SET is_restricted = 0 WHERE id IN (${placeholders})`,
        allowedIds
      );
    }
  }

  // CRITICAL: Enforce tenant limits per property
  for (const property of properties.slice(0, limits.properties === -1 ? undefined : limits.properties)) {
    const tenants = await database.getTenantsByProperty(property.id);
    
    if (limits.tenantsPerProperty !== -1 && tenants.length > limits.tenantsPerProperty) {
      const allowedTenants = tenants
        .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
        .slice(0, limits.tenantsPerProperty);
      
      const allowedTenantIds = allowedTenants.map(t => t.id);
      
      // Mark tenants as restricted/unrestricted
      await this.db!.run(`UPDATE tenants SET is_restricted = 1 WHERE property_id = ?`, [property.id]);
      if (allowedTenantIds.length > 0) {
        const placeholders = allowedTenantIds.map(() => '?').join(',');
        await this.db!.run(
          `UPDATE tenants SET is_restricted = 0 WHERE id IN (${placeholders})`,
          allowedTenantIds
        );
      }
    }
  }
}

// 4. FIX: Secure getProperties method (prevent bypasses)
async getProperties(userId: number): Promise<Property[]> {
  try {
    const user = await this.getUserById(userId);
    if (!user) return [];

    // CRITICAL: Always check current limits from database, not cached values
    const limits = USER_LIMITS[user.tier] || USER_LIMITS.free;
    
    let query = `SELECT * FROM properties WHERE user_id = ?`;
    let params = [userId];

    // Apply restrictions based on user status
    if (user.restrictedAccess && user.selectedPropertyIds && user.selectedPropertyIds.length > 0) {
      // User is restricted to specific properties
      const placeholders = user.selectedPropertyIds.map(() => '?').join(',');
      query += ` AND id IN (${placeholders}) AND is_restricted = 0`;
      params.push(...user.selectedPropertyIds);
    } else if (limits.properties !== -1) {
      // Apply tier limits for non-unlimited users
      query += ` AND is_restricted = 0`;
    } else {
      // For unlimited users, still filter out restricted properties
      query += ` AND is_restricted = 0`;
    }

    // Add ORDER BY and LIMIT at the end
    query += ` ORDER BY created_at DESC`;
    
    // Apply limit only if not unlimited
    if (limits.properties !== -1) {
      query += ` LIMIT ${limits.properties}`;
    }
    
    const result = await this.db!.query(query, params);
    return this.mapToProperties(result.values || []);
  } catch (error) {
    console.error('Error getting properties:', error);
    return [];
  }
}

// 5. FIX: Secure getTenantsByProperty method (prevent bypasses)
async getTenantsByProperty(propertyId: number): Promise<Tenant[]> {
  try {
    const property = await this.getPropertyById(propertyId);
    if (!property) return [];

    // CRITICAL: Check if property is restricted
    if (property.isRestricted) {
      return []; // Return empty array for restricted properties
    }

    const user = await this.getUserById(property.userId);
    if (!user) return [];

    const limits = USER_LIMITS[user.tier] || USER_LIMITS.free;
    
    let query = `SELECT * FROM tenants WHERE property_id = ? AND is_restricted = 0`;
    let params = [propertyId];

    // Apply tenant limits
    if (limits.tenantsPerProperty !== -1) {
      query += ` ORDER BY created_at ASC LIMIT ${limits.tenantsPerProperty}`;
    } else {
      query += ` ORDER BY name ASC`;
    }
    
    const result = await this.db!.query(query, params);
    return this.mapToTenants(result.values || []);
  } catch (error) {
    console.error('Error getting tenants by property:', error);
    return [];
  }
}

// 6. FIX: Enhanced canCreateProperty with real-time validation
public async canCreateProperty(userId: number): Promise<{ allowed: boolean; reason: string }> {
  const user = await this.getUserById(userId);
  if (!user) {
    return { allowed: false, reason: 'User not found' };
  }

  // CRITICAL: Always get fresh limits, never trust cached values
  const limits = USER_LIMITS[user.tier] || USER_LIMITS.free;
  
  if (limits.properties === -1) {
    return { allowed: true, reason: 'Unlimited properties allowed' };
  }

  // Count ONLY non-restricted properties
  const currentQuery = `
    SELECT COUNT(*) as count 
    FROM properties 
    WHERE user_id = ? AND is_restricted = 0
  `;
  const result = await this.db!.query(currentQuery, [userId]);
  const currentCount = result.values?.[0]?.count || 0;
  
  if (currentCount >= limits.properties) {
    return { 
      allowed: false, 
      reason: `${user.tier.charAt(0).toUpperCase() + user.tier.slice(1)} tier allows maximum ${limits.properties} properties. Upgrade your plan to add more.` 
    };
  }

  return { allowed: true, reason: 'Within limits' };
}

// 7. FIX: Enhanced canCreateTenant with real-time validation
private async generateTenantId(): Promise<number> {
  // Tenants are never leased: the ID is the national ID the user types. This legacy fallback only runs when none was given.
  const query = `SELECT MAX(id) as max_id FROM tenants WHERE id >= 11111 AND id <= 1111109`;
  const result = await this.db!.query(query);
  const maxId = result.values?.[0]?.max_id || 11110;
  
  if (maxId >= 1111109) {
    throw new Error('Maximum tenants limit reached (1.1M). Cannot create more tenants.');
  }
  
  return maxId + 1;
}

public async canCreateTenant(propertyId: number): Promise<{ allowed: boolean; reason: string }> {
  const property = await this.getPropertyById(propertyId);
  if (!property) {
    return { allowed: false, reason: 'Property not found' };
  }

  // CRITICAL: Check if property is restricted
  if (property.isRestricted) {
    return { 
      allowed: false, 
      reason: 'This property is restricted due to plan limitations. Upgrade to access.' 
    };
  }

  const user = await this.getUserById(property.userId);
  if (!user) {
    return { allowed: false, reason: 'User not found' };
  }

  const limits = USER_LIMITS[user.tier] || USER_LIMITS.free;

  // The plan's TOTAL tenant cap (Enterprise: 1,000) applies across all the user's properties, whatever the per-property limit is.
  if (Number.isFinite(limits.totalTenants) && limits.totalTenants > 0) {   // -1, 0, null, undefined, Infinity = unlimited
    const totalResult = await this.db!.query(
      `SELECT COUNT(*) AS count FROM tenants t JOIN properties p ON t.property_id = p.id
        WHERE p.user_id = ? AND t.is_restricted = 0 AND p.is_restricted = 0`,
      [property.userId]
    );
    const total = Number(totalResult.values?.[0]?.count) || 0;
    if (total >= limits.totalTenants) {
      return { allowed: false, reason: `Your ${user.tier.charAt(0).toUpperCase() + user.tier.slice(1)} plan allows ${limits.totalTenants.toLocaleString('en-KE')} tenants in total (you have ${total.toLocaleString('en-KE')}).` };
    }
  }

  if (limits.tenantsPerProperty === -1) {
    return { allowed: true, reason: 'Within the plan\'s tenant limit' };
  }

  // Count ONLY non-restricted tenants
  const currentQuery = `
    SELECT COUNT(*) as count 
    FROM tenants 
    WHERE property_id = ? AND is_restricted = 0
  `;
  const result = await this.db!.query(currentQuery, [propertyId]);
  const currentCount = result.values?.[0]?.count || 0;

  if (currentCount >= limits.tenantsPerProperty) {
    return { 
      allowed: false, 
      reason: `${user.tier.charAt(0).toUpperCase() + user.tier.slice(1)} tier allows maximum ${limits.tenantsPerProperty} tenants per property. Upgrade your plan to add more.` 
    };
  }

  return { allowed: true, reason: 'Within limits' };
}

// 8. FIX: Secure invoice operations (must respect restrictions)
async getInvoices(filters: InvoiceFilters = {}): Promise<InvoiceWithDetails[]> {
  try {
    let query = `
      SELECT 
        i.*,
        t.name as tenant_name,
        t.phone as tenant_phone,
        t.email as tenant_email,
        p.name as property_name
      FROM invoices i
      JOIN tenants t ON i.tenant_id = t.id AND t.is_restricted = 0
      JOIN properties p ON i.property_id = p.id AND p.is_restricted = 0
      WHERE 1=1
    `;
    
    const params = [];
    
    if (filters.officeId) {
      query += " AND COALESCE(i.office_id, 'HO') = ?";
      params.push(filters.officeId);
    }
    if (filters.propertyId) {
      query += ' AND i.property_id = ?';
      params.push(filters.propertyId);
    }
    
    if (filters.tenantId) {
      query += ' AND i.tenant_id = ?';
      params.push(filters.tenantId);
    }
    
    if (filters.billingMonth) {
      query += ' AND i.billing_month = ?';
      params.push(filters.billingMonth);
    }
    
    if (filters.isPaid !== undefined) {
      query += ' AND i.is_paid = ?';
      params.push(filters.isPaid ? 1 : 0);
    }
    
    if (filters.startDate) {
      query += ' AND i.created_at >= ?';
      params.push(filters.startDate);
    }
    
    if (filters.endDate) {
      query += ' AND i.created_at <= ?';
      params.push(filters.endDate);
    }
    
    query += ' ORDER BY i.created_at DESC';
    
    const result = await this.db!.query(query, params);
    return this.mapToInvoicesWithDetails(result.values || []);
  } catch (error) {
    console.error('Error getting invoices:', error);
    return [];
  }
}

// 9. FIX: Secure dashboard data (only count accessible data)


async getDashboardData(userId: number, propertyId?: number, month?: string): Promise<DashboardData> {
  try {
    // Three independent aggregates. They used to be one query with LEFT JOINs from properties -> tenants -> invoices, which
    // multiplied rows: every tenant (even one with no invoice) was counted as an "unpaid invoice", and max_units /
    // active-tenant totals were summed once per joined row instead of once per property / tenant.
    const scope = `p.user_id = ? AND p.is_restricted = 0${propertyId ? ' AND p.id = ?' : ''}`;
    const scopeParams: (number | string)[] = propertyId ? [userId, propertyId] : [userId];

    // 1. Properties and unit capacity (one row per property).
    const propResult = await this.db!.query(
      `SELECT COUNT(*) AS total_properties, COALESCE(SUM(p.max_units), 0) AS total_units
       FROM properties p WHERE ${scope}`,
      scopeParams
    );
    const propRow = propResult.values?.[0] || {};

    // 2. Tenants (one row per tenant).
    const tenantResult = await this.db!.query(
      `SELECT COUNT(DISTINCT t.id) AS total_tenants,
              COUNT(DISTINCT CASE WHEN t.is_active = 1 THEN t.id END) AS occupied_units
       FROM tenants t
       JOIN properties p ON p.id = t.property_id
       WHERE ${scope} AND t.is_restricted = 0`,
      scopeParams
    );
    const tenantRow = tenantResult.values?.[0] || {};

    // 3. Invoices: only rows that really exist are counted, so a tenant with no invoice adds nothing.
    //    "Unpaid" is every invoice that is not fully paid (partial payments stay due, as in invoiceStatus()).
    const invoiceResult = await this.db!.query(
      `SELECT
         SUM(MIN(MAX(i.amount_paid, 0), i.total_amount)) AS monthly_revenue,
         SUM(i.arrears) AS total_arrears,
         SUM(CASE WHEN COALESCE(i.rent_settlement, 'commission') = 'commission' THEN MIN(MAX(i.amount_paid, 0), i.rent_amount) ELSE 0 END) AS rent_collected,
         COUNT(CASE WHEN i.is_paid = 1 THEN 1 END) AS paid_invoices,
         COUNT(CASE WHEN i.is_paid = 0 THEN 1 END) AS unpaid_invoices
       FROM invoices i
       JOIN tenants t ON t.id = i.tenant_id
       JOIN properties p ON p.id = t.property_id
       WHERE ${scope} AND t.is_restricted = 0${month ? " AND (CASE WHEN i.billing_month LIKE 'ONCE-%' THEN substr(COALESCE(i.due_date, i.created_at), 1, 7) ELSE i.billing_month END) = ?" : ''}`,
      month ? [...scopeParams, month] : scopeParams
    );
    const invRow = invoiceResult.values?.[0] || {};

    // What was actually COLLECTED (money received, capped at each invoice's total). Arrears are what is still owed, shown
    // separately: subtracting them from collected money would count the unpaid twice. Rent collected is rent-first, like
    // the accounting engine (src/services/accounting), so commission shown on the property page is on rent really received.
    const netMonthlyRevenue = invRow.monthly_revenue || 0;
    const totalArrears = invRow.total_arrears || 0;

    // Occupancy is measured in UNITS: occupied units out of the unit capacity of the properties in scope.
    const totalUnits = propRow.total_units || 0;
    const occupiedUnits = tenantRow.occupied_units || 0;
    const occupancyRate = totalUnits > 0 ? Math.min(100, (occupiedUnits / totalUnits) * 100) : 0;

    return {
      totalProperties: propRow.total_properties || 0,
      totalTenants: tenantRow.total_tenants || 0,
      monthlyRevenue: netMonthlyRevenue, // collected (arrears are reported on their own)
      rentCollected: invRow.rent_collected || 0,
      totalArrears: totalArrears,
      paidInvoices: invRow.paid_invoices || 0,
      unpaidInvoices: invRow.unpaid_invoices || 0,
      occupancyRate,
      totalUnits,
      occupiedUnits,
    };
  } catch (error) {
    console.error('Error getting dashboard data:', error);
    return {
      totalProperties: 0,
      totalTenants: 0,
      monthlyRevenue: 0,
      rentCollected: 0,
      totalArrears: 0,
      paidInvoices: 0,
      unpaidInvoices: 0,
      occupancyRate: 0,
      totalUnits: 0,
      occupiedUnits: 0,
    };
  }
}

/**
 * Lifetime (all-time, not month-scoped) read-only totals for the trial
 * stats banner: total invoices ever created, total tenants, and total
 * amount actually collected (paid invoices only). Pure SELECT — never
 * writes to the local database. Safe to call frequently; the caller is
 * expected to cache the result (e.g. in localStorage) for offline use.
 */
async getTrialStats(userId: number): Promise<{ totalInvoices: number; totalTenants: number; amountCollected: number }> {
  try {
    const query = `
      SELECT
        COUNT(DISTINCT CASE WHEN t.is_restricted = 0 THEN i.id END) as total_invoices,
        COUNT(DISTINCT CASE WHEN t.is_restricted = 0 THEN t.id END) as total_tenants,
        SUM(CASE WHEN t.is_restricted = 0 THEN (CASE WHEN i.is_paid = 1 THEN i.total_amount WHEN i.amount_paid > 0 THEN i.amount_paid ELSE 0 END) ELSE 0 END) as amount_collected
      FROM properties p
      LEFT JOIN tenants t ON p.id = t.property_id
      LEFT JOIN invoices i ON t.id = i.tenant_id
      WHERE p.user_id = ? AND p.is_restricted = 0`;

    const result = await this.db!.query(query, [userId]);
    const row = result.values?.[0] || {};

    return {
      totalInvoices: row.total_invoices || 0,
      totalTenants: row.total_tenants || 0,
      amountCollected: row.amount_collected || 0,
    };
  } catch (error) {
    console.error('Error getting trial stats:', error);
    return { totalInvoices: 0, totalTenants: 0, amountCollected: 0 };
  }
}

// 10. FIX: Secure createInvoice with validation
async deleteInvoice(id: number, userId: number): Promise<void> {
  await this.assertCanDelete(userId);
  const invoice = await this.getInvoiceById(id);
  if (!invoice) {
    throw new Error('Invoice not found');
  }

  // Validate access through tenant and property
  const tenant = await this.getTenantById(invoice.tenantId);
  const property = await this.getPropertyById(invoice.propertyId);
  
  if (!tenant || !property || tenant.isRestricted || property.isRestricted) {
    throw new Error('Cannot delete invoice for restricted tenant/property. Upgrade your plan to access.');
  }
  
  await this.db!.run('DELETE FROM invoices WHERE id = ?', [id]);
  // The cloud copy is FLAGGED deleted (not removed), through the outbox so a failed push is retried.
  await this.queueDelete(userId, `invoices:${id}`, invoice.propertyId, { invoiceId: id });
}

/** Queue the cloud side of a delete (flag, not remove). Persisted in the outbox before returning, so it survives a closed app. */
private async queueDelete(userId: number, key: string, propertyId: number | null, payload: Record<string, unknown>): Promise<void> {
  try {
    await syncCoordinator.submit(userId, { kind: 'delete', key, propertyId, payload });
  } catch (error) {
    console.warn('Cloud delete could not be queued:', error);
  }
}

/** Plans with cloud storage must be online to delete, so the cloud copy is removed too and local and cloud never drift apart. */
private async assertCanDelete(userId: number): Promise<void> {
  const user = await this.getUserById(userId);
  if (user && USER_LIMITS[user.tier as keyof typeof USER_LIMITS]?.storage === true && !navigator.onLine) {
    throw new Error('You are offline. Deleting needs a connection on your plan, so your cloud data stays in step. Reconnect and try again.');
  }
}

async deleteTenant(id: number, userId: number): Promise<void> {
  await this.assertCanDelete(userId);
  const tenant = await this.getTenantById(id);
  if (!tenant) {
    throw new Error('Tenant not found');
  }
  
  if (tenant.isRestricted) {
    throw new Error('Cannot delete restricted tenant. Upgrade your plan to access.');
  }
  
  // Delete from SQLite first
  await this.db!.run('DELETE FROM tenants WHERE id = ? AND is_restricted = 0', [id]);

  // The unit is free again
  if (tenant.unitId != null) {
    await this.releaseUnit(tenant.unitId);
    this.liveSync(tenant.propertyId, { unitIds: [tenant.unitId] });
  }
  
  await this.queueDelete(userId, `tenants:${id}`, tenant.propertyId, { tenantId: id });
}

async deleteProperty(id: number, userId: number): Promise<void> {
  await this.assertCanDelete(userId);
  const property = await this.getPropertyById(id);
  if (!property) {
    throw new Error('Property not found');
  }
  
  if (property.isRestricted) {
    throw new Error('Cannot delete restricted property. Upgrade your plan to access.');
  }

  // Get associated tenants and invoices before deletion
  const associatedTenants = await this.db!.query(
    'SELECT id FROM tenants WHERE property_id = ?', 
    [id]
  );
  const associatedInvoices = await this.db!.query(
    'SELECT id FROM invoices WHERE property_id = ?', 
    [id]
  );
  const associatedUnits = await this.db!.query(
    'SELECT id FROM units WHERE property_id = ?',
    [id]
  );

  // Delete from SQLite (cascade delete)
  await this.db!.run('DELETE FROM invoices WHERE property_id = ?', [id]);
  await this.db!.run('DELETE FROM tenants WHERE property_id = ?', [id]);
  await this.db!.run('DELETE FROM units WHERE property_id = ?', [id]);
  await this.db!.run('DELETE FROM properties WHERE id = ? AND is_restricted = 0', [id]);
  
  await this.queueDelete(userId, `properties:${id}`, id, {
    propertyId: id,
    tenantIds: (associatedTenants.values ?? []).map((r: any) => Number(r.id)),
    invoiceIds: (associatedInvoices.values ?? []).map((r: any) => Number(r.id)),
    unitIds: (associatedUnits.values ?? []).map((r: any) => Number(r.id)),
  });
}

async createInvoice(invoice: InvoiceInput): Promise<Invoice> {
  // CRITICAL: Validate tenant and property access before creating invoice
  const tenant = await this.getTenantById(invoice.tenantId);
  if (!tenant) {
    alert('Tenant not found. Please select a valid tenant.');
    throw new Error('Tenant not found');
  }
  
  if (tenant.isRestricted) {
    alert('Cannot create invoice for restricted tenant. Please upgrade your plan to access.');
    throw new Error('Cannot create invoice for restricted tenant. Upgrade your plan to access.');
  }
  
  const property = await this.getPropertyById(invoice.propertyId);
  if (!property) {
    alert('Property not found. Please select a valid property.'); 
    throw new Error('Property not found');
  }
  
  if (property.isRestricted) {
    throw new Error('Cannot create invoice for restricted property. Upgrade your plan to access.');
  }

  const invoiceId = await this.generateInvoiceId();
  const invoiceNumber = (await this.officeInvoiceNumberFor(invoice.propertyId, invoiceId)) ?? await this.generateInvoiceNumber();
  
  // Calculate total amount
  // whole shillings: consumption x unit price is rounded, never negative
  const waterAmount = Math.round(Math.max(0, (invoice.waterCurrentReading || 0) - (invoice.waterPreviousReading || 0)) * (invoice.waterUnitPrice || 0)) + (invoice.waterStandingFee || 0);
  const powerAmount = Math.round(Math.max(0, (invoice.powerCurrentReading || 0) - (invoice.powerPreviousReading || 0)) * (invoice.powerUnitPrice || 0));
  const totalAmount = invoice.rentAmount + waterAmount + powerAmount + (invoice.otherCharges || 0);
  
  const query = `
    INSERT INTO invoices (
      id, tenant_id, property_id, invoice_number, billing_month, rent_amount,
      water_current_reading, water_previous_reading, water_standing_fee, water_unit_price,
      power_current_reading, power_previous_reading, power_unit_price,
      other_charges, other_charges_description, total_amount, due_date, rent_settlement, other_settlement
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `;
  
  const result = await this.db!.run(query, [
    invoiceId,
    invoice.tenantId,
    invoice.propertyId,
    invoice.invoiceNumber || invoiceNumber,
    invoice.billingMonth,
    invoice.rentAmount,
    invoice.waterCurrentReading || 0,
    invoice.waterPreviousReading || 0,
    invoice.waterStandingFee || 0,
    invoice.waterUnitPrice || 0,
    invoice.powerCurrentReading || 0,
    invoice.powerPreviousReading || 0,
    invoice.powerUnitPrice || 0,
    invoice.otherCharges || 0,
    invoice.otherChargesDescription || '',
    invoice.totalAmount || totalAmount,
    invoice.dueDate || null,
    invoice.rentSettlement || null,
    invoice.otherSettlement || null,
    //invoice.isPaid
  ]);

  await this.stampRow('invoices', invoiceId, invoice.propertyId);
  await this.identifyInvoice(invoiceId, invoice.propertyId, invoice.tenantId, invoice.billingMonth);
  const createdInvoice = await this.getInvoiceById(result.changes!.lastId!);
  if (!createdInvoice) {
    throw new Error('Failed to retrieve created invoice');
  }

  // Auto-sync if enabled
  await this.autoSyncAfterChange(createdInvoice.id, 'invoice');
  
  return createdInvoice;
}

// Bulk-create rent invoices for every active tenant in a property in one go.
// Used by the "All Tenants" invoice-creation flow: rent is forked from each
// tenant's own rentAmount (never a shared amount), water/power metering is
// never included, and otherCharges/otherChargesDescription (if provided) are
// applied identically to every generated invoice (flat per tenant, not split).
/** After an invoice is saved its current readings become the unit's reading, so next month's "previous" is already there. Never goes backwards. */
async rollMeterReadings(tenantId: number, water?: number, power?: number): Promise<void> {
  try {
    const t = await this.getTenantById(tenantId); if (!t?.unitId) return;
    const u = await this.getUnitById(t.unitId); if (!u) return;
    const c = { ...u.config, water: { ...u.config.water }, power: { ...u.config.power } };
    let changed = false;
    if (c.water.has && (water ?? 0) > c.water.reading) { c.water.reading = water!; changed = true; }
    if (c.power.has && (power ?? 0) > c.power.reading) { c.power.reading = power!; changed = true; }
    if (changed) await this.updateUnit(u.id, { config: c });
  } catch (e) { console.warn('rollMeterReadings', e); }
}

async createBulkRentInvoices(options: {
  propertyId: number;
  billingMonth: string;
  dueDate?: string;
  otherCharges?: number;
  otherChargesDescription?: string;
  otherSettlement?: Settlement | null;
  /** Current meter readings entered for metered units, by tenant id. A metered unit without one is billed no consumption this month. */
  readings?: Record<number, { water?: number; power?: number }>;
}): Promise<{ created: Invoice[]; skipped: { tenantId: number; name: string; reason: string }[] }> {
  const property = await this.getPropertyById(options.propertyId);
  if (!property) {
    throw new Error('Property not found');
  }
  if (property.isRestricted) {
    throw new Error('Cannot create invoices for restricted property. Upgrade your plan to access.');
  }

  const tenants = await this.getTenantsByProperty(options.propertyId);
  const activeTenants = tenants.filter(t => t.isActive);
  const allUnits = await this.getUnitsByProperty(options.propertyId);
  const occupiedUnits = allUnits.filter(u => u.status === 'occupied').length || activeTenants.length;
  const propertyFees = property.config?.fixedFees ?? [];

  const created: Invoice[] = [];
  const skipped: { tenantId: number; name: string; reason: string }[] = [];

  for (const tenant of activeTenants) {
    try {
      const existingForMonth = await this.getInvoices({
        tenantId: tenant.id,
        billingMonth: options.billingMonth
      });

      if (existingForMonth.length > 0) {
        skipped.push({
          tenantId: tenant.id,
          name: tenant.name,
          reason: 'Invoice already exists for this billing month'
        });
        continue;
      }

      const invoice = await this.createInvoice({
        id: tenant.id,
        tenantId: tenant.id,
        propertyId: options.propertyId,
        billingMonth: options.billingMonth,
        rentAmount: tenant.rentAmount, // Forked from this tenant's own record — never shared across tenants
        // Unit billing: meters, stored prices and the unit's + property's fixed fees fill themselves in.
        ...(() => {
          const cfg = (tenant.unitId ? allUnits.find(u => u.id === tenant.unitId)?.config : undefined) ?? emptyUnitConfig();
          const lines = otherChargeLines(cfg, propertyFees, allUnits.length || activeTenants.length, occupiedUnits);
          const rd = options.readings?.[tenant.id];
          const wCur = cfg.water.has ? Math.max(cfg.water.reading, rd?.water ?? cfg.water.reading) : 0;
          const pCur = cfg.power.has ? Math.max(cfg.power.reading, rd?.power ?? cfg.power.reading) : 0;
          return {
            waterCurrentReading: wCur, waterPreviousReading: cfg.water.has ? cfg.water.reading : 0, waterUnitPrice: cfg.water.has ? cfg.water.price : 0, waterStandingFee: cfg.water.has ? cfg.water.standing : 0,
            powerCurrentReading: pCur, powerPreviousReading: cfg.power.has ? cfg.power.reading : 0, powerUnitPrice: cfg.power.has ? cfg.power.price : 0,
            otherCharges: (options.otherCharges || 0) + sumLines(lines),
            otherChargesDescription: [options.otherChargesDescription, describeLines(lines)].filter(Boolean).join('; ')
          };
        })(),
        // Fixed-fee money is collected by the agent to pay the vendor (a pass-through), unless the user chose otherwise.
        otherSettlement: options.otherSettlement ?? ((tenant.unitId ? allUnits.find(u => u.id === tenant.unitId)?.config.fees.length : 0) || propertyFees.some(f => f.payer === 'tenant') ? 'agency' : null),
        dueDate: options.dueDate || defaultDueDate(options.billingMonth)
      });
      await this.rollMeterReadings(tenant.id, invoice.waterCurrentReading, invoice.powerCurrentReading);

      created.push(invoice);
    } catch (error: any) {
      skipped.push({
        tenantId: tenant.id,
        name: tenant.name,
        reason: error?.message || 'Failed to create invoice'
      });
    }
  }

  return { created, skipped };
}

private async generateInvoiceId(): Promise<number> {
  const leased = await leaseNext('invoice');
  if (leased !== null) return leased;
  // Upper bound: early Samuhia Desk invoices used Date.now() (~1.7e12) as their localId. Ignore those so they
  // can't drag the app's sequence (and every future invoice ID) into that range.
  const query = `SELECT MAX(id) as max_id FROM invoices WHERE id >= 1111111 AND id < 1000000000`;
  const result = await this.db!.query(query);
  const maxId = Math.max(result.values?.[0]?.max_id || 1111110, idHighWater.get('invoices'));
  
  idHighWater.bump('invoices', maxId + 1);
  return maxId + 1;
}

private async generateInvoiceNumber(): Promise<string> {
  try {
    const date = new Date();
    const year = date.getFullYear().toString().slice(-2);
    const month = (date.getMonth() + 1).toString().padStart(2, '0');
    const currentPrefix = `INV-${year}${month}-`;
    
    // Get the highest invoice number for current month/year
    const query = `
      SELECT invoice_number 
      FROM invoices 
      WHERE invoice_number LIKE ? 
      ORDER BY invoice_number DESC 
      LIMIT 1
    `;
    
    const result = await this.db!.query(query, [`${currentPrefix}%`]);
    
    let nextNumber = 1;
    if (result.values && result.values.length > 0) {
      const lastInvoiceNumber = result.values[0].invoice_number as string;
      // Extract the number part (last 4 digits)
      const lastNumber = parseInt(lastInvoiceNumber.slice(-4));
      nextNumber = lastNumber + 1;
    }
    
    return `${currentPrefix}${nextNumber.toString().padStart(4, '0')}`;
  } catch (error) {
    console.error('Error generating invoice number:', error);
    return `INV-${Date.now()}`;
  }
}

async updateInvoice(id: number, invoice: Partial<InvoiceInput>): Promise<void> {
    const fields = [];
    const values = [];
    
    // Recalculate total if any amounts change
    if (invoice.rentAmount !== undefined || 
        invoice.waterCurrentReading !== undefined ||
        invoice.waterPreviousReading !== undefined ||
        invoice.waterUnitPrice !== undefined ||
        invoice.waterStandingFee !== undefined ||
        invoice.powerCurrentReading !== undefined ||
        invoice.powerPreviousReading !== undefined ||
        invoice.powerUnitPrice !== undefined ||
        invoice.otherCharges !== undefined) {
      
      const currentInvoice = await this.getInvoiceById(id);
      if (currentInvoice) {
        const rentAmount = invoice.rentAmount ?? currentInvoice.rentAmount;
        const waterAmount = Math.round(Math.max(0, (invoice.waterCurrentReading ?? currentInvoice.waterCurrentReading) -
                            (invoice.waterPreviousReading ?? currentInvoice.waterPreviousReading)) *
                           (invoice.waterUnitPrice ?? currentInvoice.waterUnitPrice)) +
                           (invoice.waterStandingFee ?? currentInvoice.waterStandingFee);
        const powerAmount = Math.round(Math.max(0, (invoice.powerCurrentReading ?? currentInvoice.powerCurrentReading) -
                            (invoice.powerPreviousReading ?? currentInvoice.powerPreviousReading)) *
                           (invoice.powerUnitPrice ?? currentInvoice.powerUnitPrice));
        const totalAmount = rentAmount + waterAmount + powerAmount + 
                           (invoice.otherCharges ?? currentInvoice.otherCharges);
        
        fields.push('total_amount = ?');
        values.push(totalAmount);
      }
    }
    
    // Add other fields
    Object.entries(invoice).forEach(([key, value]) => {
      if (value !== undefined && key !== 'id') { // never rewrite the primary key
        const dbKey = key.replace(/([A-Z])/g, '_$1').toLowerCase();
        fields.push(`${dbKey} = ?`);
        values.push(value);
      }
    });
    
    fields.push('updated_at = CURRENT_TIMESTAMP');
    values.push(id);
    
    const query = `UPDATE invoices SET ${fields.join(', ')} WHERE id = ?`;
    await this.db!.run(query, values);
    await this.autoSyncAfterChange(id, 'invoice');
  }

// 11. FIX: Secure update operations with validation
/**
 * Store the owner id allocated by the server. Never overwrites an id that is already set, and does not touch updated_at
 * (an id assignment must not make the local copy look newer than the cloud copy).
 */
async setPropertyOwnerId(id: number, ownerId: string): Promise<void> {
  if (!/^PYP-\d{4,}$/.test(ownerId)) throw new Error(`Invalid ownerId: ${ownerId}`);
  await this.db!.run(
    `UPDATE properties SET owner_id = ? WHERE id = ? AND (owner_id IS NULL OR owner_id = '')`,
    [ownerId, id]
  );
}

/** Apply owner fields that arrived from the cloud (sync only; the cloud copy was validated where it was written). */
async applyRemoteOwner(id: number, remote: { ownerId?: unknown; ownerPhone?: unknown; ownerEmail?: unknown }): Promise<void> {
  if (typeof remote.ownerId === 'string' && /^PYP-\d{4,}$/.test(remote.ownerId)) {
    await this.setPropertyOwnerId(id, remote.ownerId);
  }
  if (typeof remote.ownerPhone === 'string' && remote.ownerPhone.trim()) {
    await this.db!.run(`UPDATE properties SET owner_phone = ? WHERE id = ?`, [remote.ownerPhone.trim(), id]);
  }
  if (typeof remote.ownerEmail === 'string' && /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(remote.ownerEmail.trim())) {
    await this.db!.run(`UPDATE properties SET owner_email = ? WHERE id = ?`, [remote.ownerEmail.trim().toLowerCase(), id]);
  }
}

async updateProperty(id: number, property: Partial<PropertyInput>): Promise<void> {
  // CRITICAL: Validate property access before update
  const existingProperty = await this.getPropertyById(id);
  if (!existingProperty) {
    throw new Error('Property not found');
  }
  
  if (existingProperty.isRestricted) {
    throw new Error('Cannot update restricted property. Upgrade your plan to access.');
  }

  const fields = [];
  const values = [];
  
  if (property.name !== undefined) {
    fields.push('name = ?');
    values.push(property.name);
  }
  if (property.address !== undefined) {
    fields.push('address = ?');
    values.push(property.address);
  }
  if (property.description !== undefined) {
    fields.push('description = ?');
    values.push(property.description);
  }
  if (property.image !== undefined) {
    fields.push('image = ?');
    values.push(property.image);
  }
  if (property.agentCommissionRate !== undefined) {
    fields.push('agent_commission_rate = ?');
    values.push(property.agentCommissionRate);
  }
  if (property.maxUnits !== undefined) {
    fields.push('max_units = ?');
    values.push(property.maxUnits);
  }
  if (property.config !== undefined) {
    fields.push('property_config = ?');
    values.push(stringifyConfig(property.config));
  }
  if (property.billingMode !== undefined) {
    fields.push('billing_mode = ?');
    values.push(property.billingMode === 'rent_only' ? 'rent_only' : 'full');
  }
  const updEmail = property.ownerEmail !== undefined ? property.ownerEmail.trim().toLowerCase() : undefined;
  if (updEmail !== undefined) {
    if (updEmail && !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(updEmail)) throw new Error('Owner email: enter a valid email address.');
    fields.push('owner_email = ?');
    values.push(updEmail || null);
  }
  if (property.ownerPhone !== undefined) {
    if (!property.ownerPhone.trim() && updEmail) {
      fields.push('owner_phone = ?');
      values.push(null);   // email-only owner (e.g. abroad)
    } else {
      const ownerCheck = checkSafaricomPhone(property.ownerPhone);
      if (!ownerCheck.ok) {
        throw new Error(`Owner phone: ${ownerCheck.message}`);
      }
      fields.push('owner_phone = ?');
      values.push(ownerCheck.e164);
    }
  }
  
  fields.push('updated_at = CURRENT_TIMESTAMP');
  values.push(id);
  
  const query = `UPDATE properties SET ${fields.join(', ')} WHERE id = ? AND is_restricted = 0`;
  await this.db!.run(query, values);

  // Auto-sync if enabled
  await this.autoSyncAfterChange(id, 'property');
}

// 12. FIX: Secure updateTenant with validation
async updateTenant(id: number, tenant: Partial<TenantInput>): Promise<void> {
  // CRITICAL: Validate tenant access before update
  const existingTenant = await this.getTenantById(id);
  if (!existingTenant) {
    throw new Error('Tenant not found');
  }
  
  if (existingTenant.isRestricted) {
    throw new Error('Cannot update restricted tenant. Upgrade your plan to access.');
  }

  // Moving to another unit: it must be vacant, and its rent and unit number replace the old ones.
  let newUnit: Unit | null = null;
  if (tenant.unitId != null && tenant.unitId !== existingTenant.unitId) {
    newUnit = await this.claimUnit(tenant.unitId, existingTenant.propertyId);
  }

  const fields = [];
  const values = [];

  if (newUnit) {
    fields.push('unit_id = ?', 'unit_number = ?', 'rent_amount = ?');
    values.push(newUnit.id, newUnit.unitNumber, newUnit.rentAmount);
    tenant = { ...tenant, unitNumber: undefined, rentAmount: undefined };
  }
  
  if (tenant.name !== undefined) {
    fields.push('name = ?');
    values.push(tenant.name);
  }
  if (tenant.phone !== undefined) {
    fields.push('phone = ?');
    values.push(tenant.phone);
  }
  if (tenant.email !== undefined) {
    fields.push('email = ?');
    values.push(tenant.email);
  }
  if (tenant.unitNumber !== undefined) {
    fields.push('unit_number = ?');
    values.push(tenant.unitNumber);
  }
  if (tenant.rentAmount !== undefined) {
    fields.push('rent_amount = ?');
    values.push(tenant.rentAmount);
  }
  if (tenant.standingFees !== undefined) {
    fields.push('standing_fees = ?');
    values.push(tenant.standingFees);
  }
  if (tenant.depositAmount !== undefined) {
    fields.push('deposit_amount = ?');
    values.push(tenant.depositAmount);
  }
  if (tenant.leaseStart !== undefined) {
    fields.push('lease_start = ?');
    values.push(tenant.leaseStart);
  }
  if (tenant.leaseEnd !== undefined) {
    fields.push('lease_end = ?');
    values.push(tenant.leaseEnd);
  }
  
  fields.push('updated_at = CURRENT_TIMESTAMP');
  values.push(id);
  
  const query = `UPDATE tenants SET ${fields.join(', ')} WHERE id = ? AND is_restricted = 0`;
  try {
    await this.db!.run(query, values);
  } catch (error) {
    if (newUnit) await this.releaseUnit(newUnit.id);
    throw error;
  }
  if (newUnit && existingTenant.unitId != null) {
    await this.releaseUnit(existingTenant.unitId);
  }
  this.liveSync(existingTenant.propertyId, {
    tenantId: id,
    unitIds: [newUnit?.id, newUnit ? existingTenant.unitId : undefined].filter((x): x is number => typeof x === 'number')
  });

  // Auto-sync if enabled
  await this.autoSyncAfterChange(id, 'tenant');
}

// 13. FIX: Secure deletion methods




// 14. FIX: Enhanced checkUserLimits with real-time data
async checkUserLimits(userId: number): Promise<{
  properties: { current: number; max: number; exceeded: boolean };
  tenants: { current: number; max: number; exceeded: boolean };
  canSync: boolean;
  tierInfo: { tier: UserTier; type: UserType; storage: boolean };
}> {
  const user = await this.getUserById(userId);
  if (!user) {
    return {
      properties: { current: 0, max: 0, exceeded: true },
      tenants: { current: 0, max: 0, exceeded: true },
      canSync: false,
      tierInfo: { tier: 'free', type: 'free', storage: false }
    };
  }

  const limits = USER_LIMITS[user.tier] || USER_LIMITS.free;
  
  // Count ONLY accessible data
  const propertiesQuery = `
    SELECT COUNT(*) as count 
    FROM properties 
    WHERE user_id = ? AND is_restricted = 0
  `;
  const propResult = await this.db!.query(propertiesQuery, [userId]);
  const propertyCount = propResult.values?.[0]?.count || 0;

  const tenantsQuery = `
    SELECT COUNT(*) as count 
    FROM tenants t
    JOIN properties p ON t.property_id = p.id
    WHERE p.user_id = ? AND t.is_restricted = 0 AND p.is_restricted = 0
  `;
  const tenantResult = await this.db!.query(tenantsQuery, [userId]);
  const tenantCount = tenantResult.values?.[0]?.count || 0;

  return {
    properties: {
      current: propertyCount,
      max: limits.properties,
      exceeded: limits.properties !== -1 && propertyCount > limits.properties
    },
    tenants: {
      current: tenantCount,
      max: limits.totalTenants,
      exceeded: limits.totalTenants !== -1 && tenantCount > limits.totalTenants
    },
    canSync: this.canUserSync(user),
    tierInfo: {
      tier: user.tier,
      type: user.type,
      storage: user.storage
    }
  };
}

















  // ==================== STANDARD MAPPING FUNCTIONS ====================

  private mapToCompany(row: any): Company {
    return {
      id: row.id,
      userId: row.user_id,
      name: row.name,
      address: row.address,
      phone: row.phone,
      email: row.email,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  private mapToInvoice(row: any): Invoice {
    return {
      id: row.id,
      tenantId: row.tenant_id,
      propertyId: row.property_id,
      invoiceNumber: row.invoice_number,
      billingMonth: row.billing_month,
      rentAmount: row.rent_amount,
      waterCurrentReading: row.water_current_reading,
      waterPreviousReading: row.water_previous_reading,
      waterStandingFee: row.water_standing_fee,
      waterUnitPrice: row.water_unit_price,
      powerCurrentReading: row.power_current_reading,
      powerPreviousReading: row.power_previous_reading,
      powerUnitPrice: row.power_unit_price,
      otherCharges: row.other_charges,
      otherChargesDescription: row.other_charges_description,
      rentSettlement: row.rent_settlement ?? null,
      otherSettlement: row.other_settlement ?? null,
      totalAmount: row.total_amount,
      amountPaid: row.amount_paid,
      arrears: row.arrears,
      isPaid: Boolean(row.is_paid),
      dueDate: row.due_date,
      paidDate: row.paid_date,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  private mapToPayment(row: any): Payment {
    return {
      id: row.id,
      invoiceId: row.invoice_id,
      amount: row.amount,
      paymentDate: row.payment_date,
      paymentMethod: row.payment_method,
      notes: row.notes,
      createdAt: row.created_at,
      uid: row.uid ?? undefined,
      status: (row.status ?? 'applied') as Payment['status'],
      source: (row.source ?? 'manual') as Payment['source'],
      reference: row.reference ?? undefined,
      reversalOf: row.reversal_of ?? undefined,
      officeId: row.office_id ?? undefined,
      hasOpenConflict: !!row.has_open_conflict
    };
  }

  private mapToPayments(rows: any[]): Payment[] {
    return rows.map(row => this.mapToPayment(row));
  }

  // ==================== DELEGATION METHODS ====================
  
  

  private mapToInvoicesWithDetails(rows: any[]): InvoiceWithDetails[] {
    return rows.map(row => ({
      ...this.mapToInvoice(row),
      tenantName: row.tenant_name,
      propertyName: row.property_name,
      tenantPhone: row.tenant_phone,
      tenantEmail: row.tenant_email
    }));
  }

  async closeConnection(): Promise<void> {
    try {
      if (this.db) {
        await this.db.close();
        this.db = null;
        console.log('Database connection closed');
      }
    } catch (error) {
      console.error('Error closing database connection:', error);
    }
  }

  async updateUserSelectedProperties(userId: number, propertyIds: number[]): Promise<void> {
    const query = `
      UPDATE users 
      SET selected_property_ids = ?, restricted_access = 1, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `;
    await this.db!.run(query, [JSON.stringify(propertyIds), userId]);
  }

  async restrictPropertiesAccess(userId: number, allowedPropertyIds: number[]): Promise<void> {
    // Mark all properties as restricted first
    await this.db!.run(`UPDATE properties SET is_restricted = 1 WHERE user_id = ?`, [userId]);
    
    // Unrestrict allowed properties
    if (allowedPropertyIds.length > 0) {
      const placeholders = allowedPropertyIds.map(() => '?').join(',');
      await this.db!.run(
        `UPDATE properties SET is_restricted = 0 WHERE id IN (${placeholders})`,
        allowedPropertyIds
      );
    }
  }

  async restrictTenantsAccess(propertyId: number, allowedTenantIds: number[]): Promise<void> {
    // Mark all tenants as restricted first
    await this.db!.run(`UPDATE tenants SET is_restricted = 1 WHERE property_id = ?`, [propertyId]);
    
    // Unrestrict allowed tenants
    if (allowedTenantIds.length > 0) {
      const placeholders = allowedTenantIds.map(() => '?').join(',');
      await this.db!.run(
        `UPDATE tenants SET is_restricted = 0 WHERE id IN (${placeholders})`,
        allowedTenantIds
      );
    }
  }

  // ==================== ENHANCED PROPERTY OPERATIONS ====================
  private async generatePropertyId(): Promise<number> {
  const leased = await leaseNext('property');
  if (leased !== null) return leased;
  const query = `SELECT MAX(id) as max_id FROM properties WHERE id >= 111 AND id <= 11109`;
  const result = await this.db!.query(query);
  // Never reuse an id: also respect the highest id ever issued/seen (incl. soft-deleted cloud docs), not just the live rows.
  const maxId = Math.max(result.values?.[0]?.max_id || 110, idHighWater.get('properties'));
  
  if (maxId >= 11109) {
    throw new Error('Maximum properties limit reached (11,000). Cannot create more properties.');
  }
  
  idHighWater.bump('properties', maxId + 1);
  return maxId + 1;
}

  async createProperty(property: PropertyInput): Promise<Property> {
    // Check limits before creation
    const canCreate = await this.canCreateProperty(property.userId);
    if (!canCreate.allowed) {
      throw new Error(canCreate.reason);
    }
    const newEmail = (property.ownerEmail ?? '').trim().toLowerCase();
    if (newEmail && !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(newEmail)) throw new Error('Owner email: enter a valid email address.');
    let newOwnerPhone: string | null = null;
    if (!((property.ownerPhone ?? '').trim() === '' && newEmail)) {
      const ownerCheck = checkSafaricomPhone(property.ownerPhone);
      if (!ownerCheck.ok) {
        throw new Error(`Owner phone: ${ownerCheck.message}`);
      }
      newOwnerPhone = ownerCheck.e164;
    }
    // Units are chosen when the property is added; max_units is simply how many were chosen.
    const unitSpecs = property.units || [];
    const unitProblem = validateUnitSpecs(unitSpecs);
    if (unitProblem) {
      throw new Error(unitProblem);
    }
    const totalUnits = unitSpecs.reduce((sum, spec) => sum + spec.count, 0);
    const newPropertyId = await this.generatePropertyId();

    const query = `
      INSERT INTO properties (id, user_id, company_id, name, address, description, image, agent_commission_rate, max_units, billing_mode, owner_phone, owner_email, property_config)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;
    
    const result = await this.db!.run(query, [
      newPropertyId,
      property.userId,
      property.companyId || null,
      property.name,
      property.address || '',
      property.description || '',
      property.image || '',
      property.agentCommissionRate || 0,
      totalUnits,
      property.billingMode === 'rent_only' ? 'rent_only' : 'full',
      newOwnerPhone,
      newEmail || null,
      stringifyConfig(property.config ?? null)
    ]);

    await this.stampRow('properties', newPropertyId, undefined, property.officeId);
  const createdProperty = await this.getPropertyById(result.changes!.lastId!);
    if (!createdProperty) {
      throw new Error('Failed to retrieve created property');
    }

    try {
      await this.createUnitsFromSpecs(createdProperty.id, unitSpecs);
    } catch (error) {
      // No property without its units: undo the insert so the user can simply try again.
      await this.db!.run('DELETE FROM units WHERE property_id = ?', [createdProperty.id]);
      await this.db!.run('DELETE FROM properties WHERE id = ?', [createdProperty.id]);
      throw error;
    }
    this.liveSync(createdProperty.id);

    // Sync to Firebase if user has permission
    // const user = await this.getUserById(property.userId);
    // if (user && this.canUserSync(user)) {
    //   try {
    //     await firebaseSyncService.syncUserToFirestore(user);
    //   } catch (error) {
    //     console.error('Failed to sync after property creation:', error);
    //   }
    // }

    return createdProperty;
  }

  // ==================== ENHANCED TENANT OPERATIONS ====================

  async createTenant(tenant: TenantInput): Promise<Tenant> {
    // Check limits before creation
    const canCreate = await this.canCreateTenant(tenant.propertyId);
    if (!canCreate.allowed) {
      throw new TenantLimitError(canCreate.reason);
    }

    // A tenant always leases one vacant unit. Rent (and the default deposit) come from that unit.
    if (tenant.unitId == null) {
      throw new Error('Select a vacant unit for this tenant');
    }
    const unit = await this.claimUnit(tenant.unitId, tenant.propertyId);

    try {
      // The typed national ID is the tenant ID. Only generate one when the caller gave none.
      const typedId = Number(tenant.id);
      let newTenantId = Number.isSafeInteger(typedId) && typedId > 0 ? typedId : await this.generateTenantId();
      let holderId: string | null = null;
      const dup = await this.db!.query('SELECT 1 FROM tenants WHERE id = ? OR holder_id = ?', [newTenantId, String(newTenantId)]);
      if (dup.values && dup.values.length > 0) {
        if (!tenant.additionalUnit) throw new Error('A tenant with this ID number already exists.');
        // Another unit for the same person: own row id, the person's national ID kept as holder_id.
        holderId = String(newTenantId);
        newTenantId = await this.generateTenantId();
      }

      const query = `
        INSERT INTO tenants (
          id, property_id, unit_id, name, phone, email, unit_number, 
          rent_amount, standing_fees, deposit_amount, lease_start, lease_end
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `;
      
      const result = await this.db!.run(query, [
        newTenantId,
        tenant.propertyId,
        unit.id,
        tenant.name,
        tenant.phone || '',
        tenant.email || '',
        unit.unitNumber,
        unit.rentAmount,
        tenant.standingFees || 0,
        tenant.depositAmount ?? unit.depositAmount ?? 0,
        tenant.leaseStart || null,
        tenant.leaseEnd || null
      ]);

      if (holderId) await this.db!.run('UPDATE tenants SET holder_id = ? WHERE id = ?', [holderId, newTenantId]);
      await this.stampRow('tenants', newTenantId, tenant.propertyId);
      const createdTenant = await this.getTenantById(result.changes!.lastId!);
      if (!createdTenant) {
        throw new Error('Failed to retrieve created tenant');
      }

      this.liveSync(tenant.propertyId, { tenantId: createdTenant.id, unitIds: [unit.id] });
      return createdTenant;
    } catch (error) {
      // The tenant was not fully added, so the unit goes back to vacant.
      await this.releaseUnit(unit.id);
      throw error;
    }
  }

  // ==================== ENHANCED AUTHENTICATION ====================

  async createUserWithCompany(data: UserWithCompanyInput): Promise<AuthResult> {
  // Normalize email
  const normalizedEmail = data.user.email.toLowerCase().trim();
  
  // Check if user exists first
  const existingUserQuery = 'SELECT * FROM users WHERE LOWER(email) = ?';
  const existingUserResult = await this.db!.query(existingUserQuery, [normalizedEmail]);
  
  if (existingUserResult.values && existingUserResult.values.length > 0) {
    throw new Error('User with this email already exists');
  }

  // users.id is the National ID, so check it too (the email check alone misses this)
  const existingIdResult = await this.db!.query('SELECT id FROM users WHERE id = ?', [String(data.user.id)]);
  if (existingIdResult.values && existingIdResult.values.length > 0) {
    throw new Error('An account with this National ID already exists on this device. Please sign in instead.');
  }

  const passwordHash = await this.hashPassword(data.user.password);

  const statements = [
    {
      statement: `
        INSERT INTO users (id, name, email, phone, password_hash, is_premium, type, tier, storage)
        VALUES (?, ?, ?, ?, ?, 0, ?, ?, 0)
      `,
      values: [
        String(data.user.id),
        data.user.name.trim(),
        normalizedEmail,
        data.user.phone || '',
        passwordHash,
        data.user.type || 'free',
        data.user.tier || 'free'
      ]
    }
  ];

  if (data.company && data.company.name?.trim()) {
    statements.push({
      statement: `
        INSERT INTO companies (user_id, name, address, phone, email)
        VALUES (?, ?, ?, ?, ?)
      `,
      values: [
        data.user.id, // Use the actual user ID instead of last_insert_rowid()
        data.company.name.trim(),
        data.company.address?.trim() || '',
        data.company.phone?.trim() || '',
        data.company.email?.toLowerCase().trim() || ''
      ]
    });
  }

  await this.executeInTransaction(statements);

  const user = await this.getUserById(data.user.id); //const results =  Use the actual user ID
  if (!user) {
    throw new Error('Failed to retrieve created user');
  }

  // Only get company for premium users
  const company = (user.type === 'paid' && data.company) ? 
    await this.getCompanyByUserId(data.user.id) : null; // Use the actual user ID

  return { user, company: company || undefined };
}

  async authenticateUser(email: string, password: string): Promise<AuthResult | null> {
    try {
      console.log('Authenticating user:', email);
      
      const normalizedEmail = email.toLowerCase().trim();
      const user = await this.getUserByEmail(normalizedEmail);
      
      if (!user || !user.passwordHash) {
        console.log('User not found or no password hash');
        return null;
      }

      const isValidPassword = await this.verifyPassword(password, user.passwordHash);
      if (!isValidPassword) {
        console.log('Invalid password');
        return null;
      }

      // Check for sync updates if user has cloud storage
      // if (this.canUserSync(user)) {
      //   try {
      //     const cloudUser = await firebaseSyncService.downloadUserFromFirestore(user.id);
      //     if (cloudUser) {
      //       // Update local user with cloud data
      //       await this.updateUser(user.id, {
      //         name: cloudUser.name,
      //         email: cloudUser.email,
      //         phone: cloudUser.phone?.toString() || '',
      //         isPremium: cloudUser.isPremium
      //       });
            
      //       await this.updateUserTierAndType(
      //         user.id, 
      //         cloudUser.tier, 
      //         cloudUser.type, 
      //         cloudUser.storage
      //       );
            
      //       // Get updated user
      //       const updatedUser = await this.getUserById(user.id);
      //       if (updatedUser) {
      //         user.type = updatedUser.type;
      //         user.tier = updatedUser.tier;
      //         user.storage = updatedUser.storage;
      //         user.isPremium = updatedUser.isPremium;
      //       }
      //     }
      //   } catch (syncError) {
      //     console.error('Failed to sync during login:', syncError);
      //     // Continue with local login even if sync fails
      //   }
      // }

      // Get company only for premium users
      const company = user.type === 'paid' ? 
        await this.getCompanyByUserId(user.id) : null;
      
      console.log('Authentication successful for user:', normalizedEmail);
      return { user, company: company || undefined };
      
    } catch (error) {
      console.error('Authentication error:', error);
      return null;
    }
  }

  // ==================== ENHANCED CRUD WITH SYNC ====================

  

  /**
   * Live sync. Runs only after the local save succeeded (a failed save throws before this is reached, so nothing
   * is pushed). Offline, or on plans without cloud storage, it does nothing and the scheduled sync covers it later.
   * Tenants push themselves (together with their unit) from their own methods.
   */
  private async autoSyncAfterChange(entityId: number, entityType: 'property' | 'tenant' | 'invoice'): Promise<void> {
    try {
      if (entityType === 'property') {
        this.liveSync(entityId, { unitIds: [] });
      } else if (entityType === 'invoice') {
        const invoice = await this.getInvoiceById(entityId);
        if (invoice) this.liveSync(invoice.propertyId, { invoiceId: entityId });
      }
    } catch (error) {
      console.error('Auto-sync error:', error);
    }
  }

  // ==================== ACCESS CONTROL HELPERS ====================

  private canUserSync(user: User): boolean {
    // Business and enterprise users always have sync
    if (user.tier === 'business' || user.tier === 'pro' || user.tier === 'solo' || isEnterpriseTier(user.tier)) {
      return true;
    }
    
    // Free and low tier users need storage permission
    return user.storage === true;
  }

  // ==================== ENHANCED USER RETRIEVAL ====================

  // async getUserById(id: number): Promise<User | null> {
  //   try {
  //     const query = 'SELECT * FROM users WHERE id = ?';
  //     const result = await this.db!.query(query, [id]);
      
  //     if (result.values && result.values.length > 0) {
  //       return this.mapToEnhancedUser(result.values[0]);
  //     }
  //     return null;
  //   } catch (error) {
  //     console.error('Error getting user by ID:', error);
  //     return null;
  //   }
  // }

  async getUserById(id: number): Promise<User | null> {
  // Try to get from localStorage first
  try {
    const cachedUser = localStorage.getItem('currentUser');
    if (cachedUser) {
      const user = JSON.parse(cachedUser);
      return user;
    }
  } catch (error) {
    console.log('Error reading from localStorage:', error);
  }
  
  // If not in localStorage or failed, fetch from database
  console.log('Fetching user from database for ID:', id);
  
  try {
    
    const query = 'SELECT * FROM users WHERE id = ?';
    const result = await this.db!.query(query, [id]);
    console.log('Raw result:', result);
    
    if (result.values && result.values.length > 0) {
      const user = this.mapToEnhancedUser(result.values[0]);
      
      // Store in localStorage for future calls
      try {
        localStorage.setItem('currentUser', JSON.stringify(user));
        console.log('User stored in localStorage');
      } catch (storageError) {
        console.log('Error storing to localStorage:', storageError);
      }
      
      return user;
    }
    
    return null;
  } catch (error) {
    console.error('Database error for ID:', id, error);
    return null;
  }
}

// Optional: Method to clear localStorage when user logs out
clearCurrentUser(): void {
  localStorage.removeItem('currentUser');
}

// Optional: Method to refresh user data (clears cache and refetches)
async refreshCurrentUser(id: number): Promise<User | null> {
  this.clearCurrentUser();
  return this.getUserById(id);
}

  async getUserByEmail(email: string): Promise<User | null> {
    try {
      const normalizedEmail = email.toLowerCase().trim();
      const query = 'SELECT * FROM users WHERE LOWER(email) = ?';
      const result = await this.db!.query(query, [normalizedEmail]);
      
      if (result.values && result.values.length > 0) {
        return this.mapToEnhancedUser(result.values[0]);
      }
      return null;
    } catch (error) {
      console.error('Error getting user by email:', error);
      return null;
    }
  }

  // ==================== TRANSACTION HELPER ====================

  private async executeInTransaction(statements: { statement: string; values?: any[] }[]): Promise<capSQLiteChanges> {
    try {
      console.log('Starting transaction...');
      const results = await this.db!.executeSet(statements, true);
      console.log('Transaction completed successfully');
      return results;
    } catch (error) {
      console.error('Transaction error:', error);
      throw error;
    }
  }

  // ==================== ENHANCED MAPPING FUNCTIONS ====================

  private mapToEnhancedUser(row: any): User {
    let selectedPropertyIds: number[] = [];
    try {
      if (row.selected_property_ids) {
        selectedPropertyIds = JSON.parse(row.selected_property_ids);
      }
    } catch (error) {
      console.error('Error parsing selected property IDs:', error);
    }

    return {
      id: row.id,
      name: row.name,
      email: row.email,
      phone: row.phone,
      passwordHash: row.password_hash,
      isPremium: Boolean(row.is_premium),
      type: row.type || 'free',
      tier: row.tier || 'free',
      storage: Boolean(row.storage),
      revenuekatUserId: row.revenuecat_user_id,
      selectedPropertyIds,
      restrictedAccess: Boolean(row.restricted_access),
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  private mapToProperty(row: any): Property {
    return {
      id: row.id,
      userId: row.user_id,
      officeId: row.office_id ?? undefined,
      companyId: row.company_id,
      name: row.name,
      address: row.address,
      description: row.description,
      image: row.image,
      agentCommissionRate: row.agent_commission_rate,
      maxUnits: row.max_units || 1,
      billingMode: row.billing_mode === 'rent_only' ? 'rent_only' : 'full',
      isRestricted: Boolean(row.is_restricted),
      ownerId: row.owner_id || null,
      ownerPhone: row.owner_phone || null,
      ownerEmail: row.owner_email || null,
      config: parsePropertyConfig(row.property_config),
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  public mapToProperties(rows: any[]): Property[] {
    return rows.map(row => this.mapToProperty(row));
  }

  private mapToTenant(row: any): Tenant {
    return {
      id: row.id,
      propertyId: row.property_id,
      name: row.name,
      phone: row.phone,
      email: row.email,
      unitNumber: row.unit_number,
      unitId: row.unit_id ?? null,
      rentAmount: row.rent_amount,
      standingFees: row.standing_fees,
      depositAmount: row.deposit_amount,
      leaseStart: row.lease_start,
      leaseEnd: row.lease_end,
      isActive: Boolean(row.is_active),
      isRestricted: Boolean(row.is_restricted),
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  public mapToTenants(rows: any[]): Tenant[] {
    return rows.map(row => this.mapToTenant(row));
  }

  // ==================== PASSWORD METHODS ====================

  private async verifyPassword(password: string, hash: string): Promise<boolean> {
    try {
      const result = await argon2Verify({
        password: password,
        hash: hash
      });

      return result === true;
    } catch (error) {
      console.error('Error verifying password:', error);
      return false;
    }
  }

  private async hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const result = await argon2id({
    password: password,
    salt: salt,
    hashLength: 32,
    iterations: 3,
    memorySize: 65536, // 64 MB in KB
    parallelism: 1,
    outputType: 'encoded'
  });
  return result;
}

  // ==================== DELEGATION TO EXISTING METHODS ====================
  
  // Delegate unchanged methods to maintain compatibility
  async getCompanyByUserId(userId: number): Promise<Company | null> {
    try {
      const query = 'SELECT * FROM companies WHERE user_id = ?';
      const result = await this.db!.query(query, [userId]);
      
      if (result.values && result.values.length > 0) {
        return this.mapToCompany(result.values[0]);
      }
      return null;
    } catch (error) {
      console.error('Error getting company by user ID:', error);
      return null;
    }
  }

  async getPropertyById(id: number): Promise<Property | null> {
    try {
      const query = 'SELECT * FROM properties WHERE id = ?';
      const result = await this.db!.query(query, [id]);
      
      if (result.values && result.values.length > 0) {
        return this.mapToProperty(result.values[0]);
      }
      return null;
    } catch (error) {
      console.error('Error getting property by ID:', error);
      return null;
    }
  }

  async getTenantById(id: number): Promise<Tenant | null> {
    try {
      const query = 'SELECT * FROM tenants WHERE id = ?';
      const result = await this.db!.query(query, [id]);
      
      if (result.values && result.values.length > 0) {
        return this.mapToTenant(result.values[0]);
      }
      return null;
    } catch (error) {
      console.error('Error getting tenant by ID:', error);
      return null;
    }
  }

async getUnitById(id: number): Promise<Unit | null> {
  try {
    const query = 'SELECT * FROM units WHERE id = ?';
    const result = await this.db!.query(query, [id]);
    
    if (result.values && result.values.length > 0) {
      return this.mapToUnit(result.values[0]);
    }
    return null;
  } catch (error) {
    console.error('Error getting unit by ID:', error);
    return null;
  }
}

async setUnitOccupancy(id: number, isOccupied: boolean): Promise<void> {
  const query = `
    UPDATE units 
    SET is_occupied = ?, status = ?, updated_at = ${NOW_ISO}
    WHERE id = ?
  `;
  await this.db!.run(query, [isOccupied ? 1 : 0, isOccupied ? 'occupied' : 'vacant', id]);
}

// ==================== UPDATED MAPPING FUNCTIONS ====================

private mapToUnit(row: any): Unit {
  return {
    id: row.id,
    propertyId: row.property_id,
    unitNumber: row.unit_number,
    rentAmount: row.rent_amount,
    depositAmount: row.deposit_amount || 0,
    unitType: normalizeUnitType(row.unit_type),
    unitSize: normalizeUnitSize(row.unit_size),
    condition: normalizeUnitCondition(row.unit_condition),
    config: parseUnitConfig(row.unit_config),
    status: normalizeUnitStatus(row.status),
    isOccupied: row.status ? row.status === 'occupied' : Boolean(row.is_occupied),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

private mapToUnits(rows: any[]): Unit[] {
  return rows.map(row => this.mapToUnit(row));
}

  // ==================== COMPANY OPERATIONS ====================

  async createCompany(userId: number, company: CompanyInput): Promise<Company> {
    const query = `
      INSERT INTO companies (user_id, name, address, phone, email)
      VALUES (?, ?, ?, ?, ?)
    `;
    
    const result = await this.db!.run(query, [
      userId,
      company.name,
      company.address || '',
      company.phone || '',
      company.email || ''
    ]);

    const createdCompany = await this.getCompanyById(result.changes!.lastId!);
    if (!createdCompany) {
      throw new Error('Failed to retrieve created company');
    }
    return createdCompany;
  }

  async getCompanyById(id: number): Promise<Company | null> {
    try {
      const query = 'SELECT * FROM companies WHERE id = ?';
      const result = await this.db!.query(query, [id]);
      
      if (result.values && result.values.length > 0) {
        return this.mapToCompany(result.values[0]);
      }
      return null;
    } catch (error) {
      console.error('Error getting company by ID:', error);
      return null;
    }
  }

  async updateCompany(id: number, company: Partial<CompanyInput>): Promise<void> {
    const fields = [];
    const values = [];
    
    if (company.name !== undefined) {
      fields.push('name = ?');
      values.push(company.name);
    }
    if (company.address !== undefined) {
      fields.push('address = ?');
      values.push(company.address);
    }
    if (company.phone !== undefined) {
      fields.push('phone = ?');
      values.push(company.phone);
    }
    if (company.email !== undefined) {
      fields.push('email = ?');
      values.push(company.email);
    }
    
    fields.push('updated_at = CURRENT_TIMESTAMP');
    values.push(id);
    
    const query = `UPDATE companies SET ${fields.join(', ')} WHERE id = ?`;
    await this.db!.run(query, values);
  }

  async deleteCompany(id: number): Promise<void> {
    await this.db!.run('DELETE FROM companies WHERE id = ?', [id]);
  }

  // ==================== INVOICE OPERATIONS ====================
  // Fixed createPayment method - ONLY create payment record, don't update invoice
async createPayment(payment: {
  invoiceId: number;
  amount: number;
  paymentDate: string;
  paymentMethod?: string;
  notes?: string;
  reference?: string;
  /** Client-side reversal: uid of the payment this row cancels (a negative applied row, contract 18.11). */
  reversalOf?: string;
}): Promise<Payment> {
  // ONLY insert the payment record - don't update the invoice
  const ident = await this.identifyPayment(payment);
  const query = `
    INSERT INTO payments (invoice_id, amount, payment_date, payment_method, notes,
                          uid, reference, source, status, fp, nfp, invoice_key, reversal_of,
                          office_id, assigned_agent_uids, created_by, updated_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `;
  
  const result = await this.db!.run(query, [
    payment.invoiceId,
    payment.amount,
    payment.paymentDate,
    payment.paymentMethod || '',
    payment.notes || '',
    ident.uid, ident.reference, ident.source, ident.status, ident.fp, ident.nfp, ident.invoice_key, payment.reversalOf ?? null,
    ident.office_id, ident.assigned_agent_uids, ident.created_by, ident.updated_by
  ]);

  const createdPayment = await this.db!.query(
    'SELECT * FROM payments WHERE id = ?', 
    [result.changes!.lastId!]
  );
  
  if (!createdPayment.values || createdPayment.values.length === 0) {
    throw new Error('Failed to retrieve created payment');
  }
  
  await this.autoSyncAfterChange(payment.invoiceId, 'invoice');
  return this.mapToPayment(createdPayment.values[0]);
}

  async getInvoiceById(id: number): Promise<Invoice | null> {
    try {
      const query = 'SELECT * FROM invoices WHERE id = ?';
      const result = await this.db!.query(query, [id]);
      
      if (result.values && result.values.length > 0) {
        return this.mapToInvoice(result.values[0]);
      }
      return null;
    } catch (error) {
      console.error('Error getting invoice by ID:', error);
      return null;
    }
  }

  /**
   * Undo the manually recorded payments on an invoice with an offsetting ledger entry (kept for the audit trail and so it syncs
   * to every device). Money collected through Paystack cannot be undone here.
   */
  async markInvoiceUnpaid(id: number): Promise<void> {
    const invoice = await this.getInvoiceById(id);
    if (!invoice) throw new Error('Invoice not found');
    const manual = await this.sumInvoicePayments(id);
    if (manual <= 0) throw new Error('Nothing to undo: this invoice was paid through Paystack, not recorded manually.');
    const paystackPart = Math.max(0, invoice.amountPaid - manual);
    await this.createPayment({
      invoiceId: id, amount: -manual,
      paymentDate: new Date().toISOString().split('T')[0],
      paymentMethod: 'Reversal', notes: 'Manual payments reversed'
    });
    await this.applyInvoiceTotals(id, paystackPart);
  }

  /**
   * Reverse ONE applied manual payment with an offsetting negative row linked to it (MULTIUSER_CONTRACT 18.17). Kept for the audit
   * trail and syncs through the same gate as any payment. Paystack money cannot be undone here.
   */
  async reversePaymentByUid(uid: string, note: string): Promise<void> {
    const r = await this.db!.query('SELECT * FROM payments WHERE uid = ?', [uid]);
    const row = r.values?.[0];
    if (!row) throw new Error('Payment not found');
    if ((row.status ?? 'applied') !== 'applied' || !(Number(row.amount) > 0) || row.payment_method === 'Reversal') throw new Error('Only an applied payment can be reversed.');
    const invoice = await this.getInvoiceById(Number(row.invoice_id));
    if (!invoice) throw new Error('Invoice not found');
    const manualBefore = await this.sumInvoicePayments(invoice.id);
    const paystackPart = Math.max(0, invoice.amountPaid - manualBefore);
    await this.createPayment({
      invoiceId: invoice.id, amount: -Number(row.amount),
      paymentDate: new Date().toISOString().split('T')[0],
      paymentMethod: 'Reversal', notes: note, reversalOf: uid,
    });
    await this.applyInvoiceTotals(invoice.id, paystackPart + (await this.sumInvoicePayments(invoice.id)));
  }

  /**
   * The money gate refused this local payment (duplicate => 'delete', conflict => 'held'). Take it out of the invoice totals and
   * record the outcome. Idempotent.
   */
  async settleGatedPayment(uid: string, outcome: 'delete' | 'held'): Promise<void> {
    const r = await this.db!.query('SELECT * FROM payments WHERE uid = ?', [uid]);
    const row = r.values?.[0];
    if (!row) return;
    const invoiceId = Number(row.invoice_id);
    const invoice = await this.getInvoiceById(invoiceId);
    const wasApplied = (row.status ?? 'applied') === 'applied';
    const manualBefore = await this.sumInvoicePayments(invoiceId);
    const paystackPart = invoice ? Math.max(0, invoice.amountPaid - manualBefore) : 0;
    if (outcome === 'delete') await this.db!.run('DELETE FROM payments WHERE uid = ?', [uid]);
    else await this.db!.run(`UPDATE payments SET status = 'held', has_open_conflict = 1, cloud_synced = 1 WHERE uid = ?`, [uid]);
    if (invoice && wasApplied) await this.applyInvoiceTotals(invoiceId, paystackPart + (await this.sumInvoicePayments(invoiceId)));
  }

  /** Approve a caretaker's pending payment: it becomes applied and now moves the invoice. */
  async approvePendingPayment(uid: string): Promise<{ invoiceId: number }> {
    const r = await this.db!.query('SELECT * FROM payments WHERE uid = ?', [uid]);
    const row = r.values?.[0];
    if (!row) throw new Error('Payment not found');
    if (row.status !== 'pending_approval') throw new Error('This payment is not waiting for approval.');
    const invoiceId = Number(row.invoice_id);
    const invoice = await this.getInvoiceById(invoiceId);
    if (!invoice) throw new Error('Invoice not found');
    const manualBefore = await this.sumInvoicePayments(invoiceId);
    const paystackPart = Math.max(0, invoice.amountPaid - manualBefore);
    await this.db!.run(`UPDATE payments SET status = 'applied' WHERE uid = ?`, [uid]);
    await this.applyInvoiceTotals(invoiceId, paystackPart + (await this.sumInvoicePayments(invoiceId)), String(row.payment_date));
    return { invoiceId };
  }

  // ==================== MULTI-USER HELPERS (MULTIUSER_CONTRACT) ====================

  /** Stamp office / assignees / actor on a row just inserted. No-op on accounts that are not multi-user (rows keep DB defaults). */
  private async stampRow(table: 'properties' | 'units' | 'tenants' | 'invoices', id: number, propertyId?: number, officeId?: string): Promise<void> {
    const s = currentSession();
    if (!s || !s.multiUser) return;
    let inherit: { officeId?: string | null; assignedAgentUids?: string[] } | undefined = officeId ? { officeId } : undefined;
    if (propertyId !== undefined) {
      const r = await this.db!.query('SELECT office_id, assigned_agent_uids FROM properties WHERE id = ?', [propertyId]);
      const row = r.values?.[0];
      if (row) {
        let uids: string[] = [];
        try { uids = JSON.parse(String(row.assigned_agent_uids || '[]')); } catch { uids = []; }
        inherit = { officeId: row.office_id, assignedAgentUids: uids };
      }
    }
    const st = stampFor(s, inherit);
    if (!st) return;
    await this.db!.run(`UPDATE ${table} SET office_id = ?, assigned_agent_uids = ?, created_by = ?, updated_by = ? WHERE id = ?`,
      [st.office_id, st.assigned_agent_uids, st.created_by, st.updated_by, id]);
  }

  /** Cross-device identity of a new invoice: uid + the hash of its (property, tenant, month) key (the invoice gate document id). */
  private async identifyInvoice(invoiceId: number, propertyId: number, tenantId: number, billingMonth: string): Promise<void> {
    await this.db!.run('UPDATE invoices SET uid = ?, invoice_key_hash = ? WHERE id = ?',
      [newUid().replace(/-/g, ''), invoiceKeyHash(muInvoiceKey(propertyId, tenantId, billingMonth)), invoiceId]);
  }

  private async officeInvoiceNumberFor(propertyId: number, invoiceId: number): Promise<string | null> {
    const s = currentSession();
    if (!s || !s.multiUser) return null;
    const r = await this.db!.query('SELECT office_id FROM properties WHERE id = ?', [propertyId]);
    const office = String(r.values?.[0]?.office_id || s.officeId || 'HO');
    return officeInvoiceNumber(officeCodeOf(office), invoiceId);
  }

  /** uid, fingerprints, provenance, status and the scope stamp of a new payment (always computed, single-user accounts too). */
  private async identifyPayment(p: { invoiceId: number; amount: number; paymentDate: string; paymentMethod?: string; reference?: string }) {
    const r = await this.db!.query(
      `SELECT i.property_id, i.tenant_id, i.billing_month, pr.user_id, pr.office_id AS p_office, pr.assigned_agent_uids AS p_assigned
         FROM invoices i JOIN properties pr ON pr.id = i.property_id WHERE i.id = ?`, [p.invoiceId]);
    const row = r.values?.[0];
    if (!row) throw new Error('Invoice not found');
    const s = currentSession();
    const ident = paymentIdentity(s, {
      rootId: String(s?.rootId ?? row.user_id), propertyId: Number(row.property_id), tenantId: Number(row.tenant_id), billingMonth: String(row.billing_month),
      amount: p.amount, paymentDate: p.paymentDate, method: p.paymentMethod || '', reference: p.reference,
    });
    let uids: string[] = [];
    try { uids = JSON.parse(String(row.p_assigned || '[]')); } catch { uids = []; }
    const st = stampFor(s, { officeId: row.p_office, assignedAgentUids: uids });
    return {
      ...ident,
      office_id: st?.office_id ?? 'HO',
      assigned_agent_uids: st?.assigned_agent_uids ?? '[]',
      created_by: st?.created_by ?? null,
      updated_by: st?.updated_by ?? null,
    };
  }

  async getPaymentsByInvoice(invoiceId: number): Promise<Payment[]> {
    try {
      const query = `
        SELECT * FROM payments 
        WHERE invoice_id = ? 
        ORDER BY payment_date DESC
      `;
      
      const result = await this.db!.query(query, [invoiceId]);
      return this.mapToPayments(result.values || []);
    } catch (error) {
      console.error('Error getting payments by invoice:', error);
      return [];
    }
  }
}

// ==================== SINGLETON INSTANCE ====================
export const database = new DatabaseManager();

// ==================== AUDIT OF EDITS MADE THROUGH THE OLD SCREENS ====================
// Properties, tenants and invoices are changed by many screens; wrapping the writers keeps one audit rule for all of them.
// Best effort: auditing never blocks or fails the edit. Personal fields are never copied into the log.
(function auditRecordEdits() {
  const proto = DatabaseManager.prototype as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;
  const readers = { property: 'getPropertyById', tenant: 'getTenantById', invoice: 'getInvoiceById' } as const;
  const PRIVATE = /(id_?number|national|phone|email|password|kin|passport|token|secret)/i;
  const nameOf = (r: any) => String(r?.name ?? r?.invoiceNumber ?? r?.id ?? '');
  const pick = (r: any, keys: string[]) => Object.fromEntries(keys.filter((k) => !PRIVATE.test(k)).map((k) => [k, r?.[k]]));
  const changedKeys = (a: any, b: any) => Object.keys({ ...a, ...b }).filter((k) => JSON.stringify(a?.[k]) !== JSON.stringify(b?.[k]) && k !== 'updatedAt');
  const wrap = (method: string, kind: keyof typeof readers, verb: string) => {
    const orig = proto[method];
    if (typeof orig !== 'function') return;
    proto[method] = async function (this: any, ...args: unknown[]) {
      const id = verb === 'create' ? undefined : args[0];
      let before: any = null;
      if (id !== undefined) { try { before = await this[readers[kind]](id); } catch { /* audit only */ } }
      const result: any = await orig.apply(this, args);
      void (async () => {
        try {
          const after: any = verb === 'create' ? result : verb === 'delete' ? null : await this[readers[kind]](id);
          const rec = after ?? before;
          const keys = verb === 'update' ? changedKeys(before, after) : Object.keys(rec ?? {});
          if (verb === 'update' && keys.length === 0) return;
          const text = verb === 'update' ? `Edited ${kind} ${nameOf(rec)} (${keys.filter((k) => !PRIVATE.test(k)).join(', ')})` : `${verb === 'unpaid' ? 'Marked unpaid' : verb[0].toUpperCase() + verb.slice(1) + 'd'} ${kind} ${nameOf(rec)}`;
          await writeAudit(`${kind}.${verb}`, { kind, id: String(verb === 'create' ? result?.id : id) }, text,
            { officeId: rec?.officeId, before: verb === 'update' ? pick(before, keys) : undefined, after: verb === 'update' ? pick(after, keys) : undefined });
        } catch { /* audit only */ }
      })();
      return result;
    };
  };
  wrap('createProperty', 'property', 'create'); wrap('updateProperty', 'property', 'update'); wrap('deleteProperty', 'property', 'delete');
  wrap('createTenant', 'tenant', 'create'); wrap('updateTenant', 'tenant', 'update'); wrap('deleteTenant', 'tenant', 'delete');
  wrap('createInvoice', 'invoice', 'create'); wrap('updateInvoice', 'invoice', 'update'); wrap('deleteInvoice', 'invoice', 'delete'); wrap('markInvoiceUnpaid', 'invoice', 'unpaid');
})();
