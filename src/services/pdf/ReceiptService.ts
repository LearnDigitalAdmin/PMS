// ReceiptService.ts - payment receipts are generated ONLINE (Cloud Function: Puppeteer + Chromium) so they can be signed
// and verified. Invoices stay on-device. Requires a connection; the caller shows the error if offline.
import { callable } from '../multiuser/firebase';
import { downloadReceiptPDF, sharePDF } from './PDFService';
import { resolveBrand } from '../settings/BrandingSettings';
import type { InvoiceWithDetails, Payment, Property } from '../database/Database';

interface ReceiptResult { code: string; filename: string; pdfBase64: string }

export async function requestPaymentReceipt(
  payment: Payment, invoice: InvoiceWithDetails, property: Property, unit: string | undefined,
  user: { tier?: string } | null, company?: { name?: string; address?: string; phone?: string; email?: string } | null,
): Promise<{ code: string; uri: string }> {
  const brand = resolveBrand(user, property.officeId, company);
  const { data: res } = await callable<unknown, ReceiptResult>('generatePaymentReceipt')({
    paymentId: String(payment.uid || payment.id), invoiceNumber: invoice.invoiceNumber, billingMonth: invoice.billingMonth,
    amount: payment.amount, currency: 'KES', paidAt: new Date(payment.paymentDate).toISOString(),
    method: payment.paymentMethod || payment.source || '', reference: payment.reference || '',
    payerName: invoice.tenantName, propertyName: property.name, unit,
    invoiceTotal: invoice.totalAmount, invoicePaidToDate: invoice.amountPaid,
    brand: brand.whiteLabel ? brand : undefined,
  });
  const bin = atob(res.pdfBase64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  const uri = await downloadReceiptPDF(bytes, res.filename);
  await sharePDF(bytes, res.filename, `Receipt ${res.code}`);
  return { code: res.code, uri };
}

/** True once the invoice is settled: sharing/downloading it must give the signed receipt, never the invoice PDF. */
export const isInvoicePaid = (inv: { isPaid?: boolean; amountPaid?: number; totalAmount?: number }): boolean =>
  inv.isPaid === true || ((inv.totalAmount || 0) > 0 && (inv.amountPaid || 0) >= (inv.totalAmount || 0));

/** The receipt for a paid invoice = the receipt of the payment that settled it (latest applied, non-reversal payment). */
export async function requestReceiptForPaidInvoice(
  invoice: InvoiceWithDetails, property: Property, payments: Payment[], unit: string | undefined,
  user: { tier?: string } | null, company?: { name?: string; address?: string; phone?: string; email?: string } | null,
): Promise<{ code: string; uri: string }> {
  const live = payments.filter((p) => (!p.status || p.status === 'applied') && !p.reversalOf && p.amount > 0);
  const last = [...live].sort((a, b) => new Date(a.paymentDate).getTime() - new Date(b.paymentDate).getTime()).pop();
  if (!last) throw new Error('No payment found to issue a receipt for.');
  return requestPaymentReceipt(last, invoice, property, unit, user, company);
}
