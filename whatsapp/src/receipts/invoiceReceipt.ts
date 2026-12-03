// invoiceReceipt.ts - server-side receipt for a payment recorded on an invoice document. Signed + registered like the app's
// receipts (issueReceipt), then stored in Storage so SMS/WhatsApp can link to it. A paid invoice is NEVER sent as the proof of payment.
import crypto from 'crypto';
import { getStorage } from 'firebase-admin/storage';
import { issueReceipt } from './receipts';

export interface InvoiceReceiptInput {
  uid: string; invoiceId: string; invoice: any; tenant: any; property: any; user: any; company: any;
  paidNowKes: number; cumulativeKes: number;
}

export async function issueInvoiceReceipt(i: InvoiceReceiptInput): Promise<{ code: string; url: string }> {
  const { invoice, tenant, property, user, company } = i;
  const lm = new Date(invoice.lastModified || '');
  const { code, pdf } = await issueReceipt(i.uid, {
    paymentId: `${i.invoiceId}:${Math.round(i.cumulativeKes * 100)}`,   // one receipt per cumulative amount: a retry maps to the same payment
    invoiceNumber: invoice.invoiceNumber || invoice.localId || i.invoiceId,
    billingMonth: invoice.billingMonth || '',
    amount: i.paidNowKes, currency: 'KES',
    paidAt: (isNaN(lm.getTime()) ? new Date() : lm).toISOString(),
    method: invoice.paymentMethod || invoice.paymentSource || '',
    reference: invoice.paymentReference || '',
    payerName: tenant?.name || invoice.tenantName || '',
    propertyName: property?.name || invoice.propertyName || '',
    unit: tenant?.unitNumber || tenant?.unit || '',
    invoiceTotal: Number(invoice.totalAmount) || 0, invoicePaidToDate: i.cumulativeKes,
    brand: { displayName: company?.name || user?.name, address: company?.address, phone: company?.phone || user?.phone, email: company?.email || user?.email, website: company?.website },
  });
  const bucket = getStorage().bucket();
  const path = `receipts/${i.uid}/${code}.pdf`, token = crypto.randomUUID();
  await bucket.file(path).save(pdf, { contentType: 'application/pdf', metadata: { metadata: { firebaseStorageDownloadTokens: token } } });
  return { code, url: `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(path)}?alt=media&token=${token}` };
}
