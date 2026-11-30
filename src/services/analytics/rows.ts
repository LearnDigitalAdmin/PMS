// Row shapes the PMS screens read from AI1's `scoped.*` ports (the contract types those as `Promise<...>`).
// Every screen reads through src/pages/shared/data.ts, which is the only place that casts port results to these.
import type { PaymentSource, PaymentStatus, MoveOutRequest } from '../../types/multiuser.ts';

export type TenantStatus = 'active' | 'arrears' | 'notice' | 'moved_out';
export interface Screening { idVerified: boolean; phoneVerified: boolean; depositPaid: boolean; contractSigned: boolean; referenceChecked: boolean; notes?: string }
export interface UnitRow { id: number; label: string; rent: number; occupied: boolean }
export interface PropertyRow { id: number; name: string; officeId: string; units: UnitRow[]; assignedAgentUids: string[]; notes?: string }
export interface TenantRow {
  id: number; name: string; phone: string; propertyId: number; propertyName: string; unit: string; officeId: string;
  rent: number; status: TenantStatus; balance: number; moveInDate: string; assignedAgentUids: string[];
  /** Present only when the caller holds tenant.viewSensitive. */
  nationalId?: string; screening?: Screening;
}
export interface InvoiceRow {
  id: number; number: string; tenantId: number; tenantName: string; propertyId: number; officeId: string; unit: string;
  billingMonth: string; dueDate: string; total: number; amountPaid: number;
}
export interface PaymentRow {
  uid: string; invoiceId: number; invoiceKey: string; tenantId: number; tenantName: string; unit: string;
  propertyId: number; propertyName: string; officeId: string; amount: number; paymentDate: string; method: string;
  reference?: string; source: PaymentSource; status: PaymentStatus; hasOpenConflict?: boolean; recordedBy?: string; notes?: string;
}
export type MoveOutRow = MoveOutRequest & { tenantName: string; unit: string; propertyName: string };
export interface RecordPaymentInput { invoiceId: number; amount: number; paymentDate: string; method: string; reference?: string; notes?: string }
export interface JournalEntry { id: string; period: string; officeId: string; account: string; amount: number; note: string; by: string; at: string }
