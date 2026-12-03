// ReceiptService.ts - payment receipts are generated ONLINE (Cloud Function: Puppeteer + Chromium) so they can be signed
// and verified. Invoices stay on-device. Requires a connection; the caller shows the error if offline.
import { Share } from '@capacitor/share';
import { callable } from '../multiuser/firebase';
import { downloadReceiptPDF } from './PDFService';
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
  await Share.share({ title: `Receipt ${res.code}`, text: `Receipt ${res.code}`, url: uri, dialogTitle: 'Share receipt' });
  return { code: res.code, uri };
}
