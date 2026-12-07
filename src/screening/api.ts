// Callables for tenant credit screening (PAY functions creditLookup / creditStart / creditPay / creditStatus / creditList).
// The server decides the price (KES 100), the minimum data health, and who may screen (owner, manager, office admin; every plan).
import { httpsCallable } from 'firebase/functions';
import { functions } from '../services/database/FirebaseSync';

export interface HealthView { score: number; band: 'healthy' | 'fair' | 'weak'; freshnessPts: number; historyPts: number; ageDays: number | null; months: number }
export interface Lookup { found: boolean; eligible: boolean; priceKes: number; minHealth: number; message: string; idLast?: string; nameMasked?: string; health?: HealthView }
export interface ManualRow { month: string; dueDate?: string; billed: number; paid: number; paidDate?: string }
export type OrderState = 'otp_sent' | 'payment_required' | 'payment_pending' | 'paid' | 'generating' | 'ready' | 'failed';
export interface ReportRow { month: string; due: string; billed: number; paid: number; settled: string | null; status: 'early' | 'on_time' | 'late' | 'partial' | 'unpaid' | 'pending'; dpd: number; daysEarly: number; verified: boolean }
/** Screening data only. A landlord never receives the tenant's compiled credit score, grade or risk: that report is issued to the tenant alone. */
export interface Summary { health: number; healthBand: string; months: number; validUntil: string; nameMasked: string; asOf: string }
export interface Detail {
  metrics: { onTimeRate: number; earlyRate: number; lateRate: number; partialRate: number; avgDpd: number; maxDpd: number; openAmount: number; openCount: number; maxOpenDpd: number; collectionRate: number; trend: string };
  reasons: Array<{ code: string; text: string; impact: 'negative' | 'positive' }>; basis: string; rows: ReportRow[];
}
export interface OrderView {
  orderId: string; kind: string; state: OrderState; priceKes: number; idLast: string; error: { code: string; message: string } | null; message: string | null;
  code?: string; summary?: Summary; detail?: Detail; url?: string;
}

async function call<Res>(name: string, data: object = {}): Promise<Res> {
  try { return (await httpsCallable<object, Res>(functions, name)(data)).data; }
  catch (e) {
    const err = e as { message?: string };
    throw new Error(typeof err.message === 'string' && err.message && !/^internal$/i.test(err.message) ? err.message : 'Something went wrong. Check your connection and try again.');
  }
}

export const screeningApi = {
  lookup: (idNumber: string) => call<Lookup>('creditLookup', { idNumber }),
  start: (idNumber: string, manual: ManualRow[]) => call<OrderView>('creditStart', { idNumber, manual }),
  pay: (orderId: string, phone: string) => call<OrderView>('creditPay', { orderId, phone }),
  status: (orderId: string) => call<OrderView>('creditStatus', { orderId }),
  list: () => call<{ items: Array<{ orderId: string; code: string; idLast: string; createdAt: number; summary?: Summary }> }>('creditList'),
};
