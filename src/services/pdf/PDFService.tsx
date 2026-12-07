// PDFService.tsx - one-page, white-label, ad-free invoice PDFs (generated on-device with pdf-lib).
// Layout is fixed-grid so every invoice, whatever the brand, places logo / blocks / footer identically.
import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from 'pdf-lib';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { Capacitor } from '@capacitor/core';
import { formatCurrency, formatDate, isOneOff } from '../../utils/FormatUtils';
import type { InvoiceWithDetails, Property } from '../database/Database';
import { BRAND_LOGOS, type BrandLogoKey } from './brandAssets';
import { resolveBrand, safeHex, LOGO_SPEC, type ResolvedBrand } from '../settings/BrandingSettings';

export interface PDFGenerationOptions {
  includeCompanyLogo?: boolean;
  template?: 'standard' | 'premium';
  watermark?: string;
  customHeader?: string;
  paymentInstructions?: string;
}
export interface CompanyInfo { name: string; address?: string; phone?: string; email?: string; logoUrl?: string; website?: string; }

export const W = 595, H = 842, M = 40, CW = W - 2 * M;
export const INK = rgb(0.09, 0.1, 0.12), MUTED = rgb(0.45, 0.47, 0.5), HAIR = rgb(0.88, 0.89, 0.91);
export const COLORS = { PRIMARY: rgb(0.48, 0.24, 0.56), DARK: INK, MEDIUM_GRAY: MUTED, BORDER: HAIR, WHITE: rgb(1, 1, 1) };

export function clean(t?: string): string {
  return (t || '')
    .replace(/[\u{1F000}-\u{1FFFF}\u{2190}-\u{27BF}\u{E000}-\u{F8FF}]/gu, '').replace(/[\uFE00-\uFE0E]/g, '')
    .replace(/[•◦‣⁃]/g, '*').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[–—]/g, '-').replace(/…/g, '...')
    .replace(/[^\x20-\x7E\xA0-\xFF\n]/g, '').replace(/[ \t]+/g, ' ').trim();
}
export const hex = (h: string) => { const v = safeHex(h); return rgb(parseInt(v.slice(1, 3), 16) / 255, parseInt(v.slice(3, 5), 16) / 255, parseInt(v.slice(5, 7), 16) / 255); };
export const tint = (c: ReturnType<typeof rgb>, k = 0.9) => rgb(c.red + (1 - c.red) * k, c.green + (1 - c.green) * k, c.blue + (1 - c.blue) * k);
export const b64 = (s: string) => Uint8Array.from(atob(s.replace(/^data:[^,]+,/, '')), (c) => c.charCodeAt(0));

// The standard PDF fonts throw on newlines and non-Latin-1 characters, so every drawn string goes through this.
export const oneLine = (t: string) => clean(String(t).replace(/\s+/g, ' '));

export function fit(f: PDFFont, t: string, size: number, maxW: number): string {
  t = oneLine(t);
  if (f.widthOfTextAtSize(t, size) <= maxW) return t;
  while (t.length > 1 && f.widthOfTextAtSize(t + '...', size) > maxW) t = t.slice(0, -1);
  return t + '...';
}
export function wrap(f: PDFFont, text: string, size: number, maxW: number, maxLines: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const w of para.split(' ')) {
      const t = line ? line + ' ' + w : w;
      if (f.widthOfTextAtSize(t, size) <= maxW) line = t; else { if (line) out.push(line); line = w; }
    }
    out.push(line);
  }
  if (out.length > maxLines) { const k = out.slice(0, maxLines); k[maxLines - 1] = fit(f, k[maxLines - 1] + ' ...', size, maxW); return k; }
  return out;
}

export class Ctx {
  page: PDFPage; f: PDFFont; b: PDFFont;
  constructor(page: PDFPage, f: PDFFont, b: PDFFont) { this.page = page; this.f = f; this.b = b; }
  t(s: string, x: number, y: number, size = 9, bold = false, color = INK) { s = oneLine(s); this.page.drawText(s, { x, y, size, font: bold ? this.b : this.f, color }); }
  r(s: string, xr: number, y: number, size = 9, bold = false, color = INK) { s = oneLine(s); const f = bold ? this.b : this.f; this.t(s, xr - f.widthOfTextAtSize(s, size), y, size, bold, color); }
  line(x1: number, y: number, x2: number, color = HAIR, th = 0.6) { this.page.drawLine({ start: { x: x1, y }, end: { x: x2, y }, thickness: th, color }); }
  rect(x: number, y: number, w: number, h: number, color: ReturnType<typeof rgb>) { this.page.drawRectangle({ x, y, width: w, height: h, color }); }
}

export async function logoImg(doc: PDFDocument, k: BrandLogoKey, h: number) {
  const L = BRAND_LOGOS[k]; const img = await doc.embedPng(b64(L.png)); return { img, w: (h * L.w) / L.h, h };
}

// Ecosystem footer, centred: Plot Yangu + Samuhia (always), then "Also by Samuhia". Shared by invoices, receipts and leases.
type FooterItem = { t: string } | { img: Awaited<ReturnType<typeof logoImg>> };
function centredRow(c: Ctx, items: FooterItem[], imgY: number, gap: number) {
  const wOf = (i: FooterItem) => ('t' in i ? c.f.widthOfTextAtSize(oneLine(i.t), 6.5) : i.img.w);
  let x = (W - (items.reduce((n, i) => n + wOf(i), 0) + gap * (items.length - 1))) / 2;
  for (const i of items) {
    if ('t' in i) c.t(i.t, x, imgY + 6, 6.5, false, MUTED); else c.page.drawImage(i.img.img, { x, y: imgY, width: i.img.w, height: i.img.h });
    x += wOf(i) + gap;
  }
}
export async function drawFooter(doc: PDFDocument, c: Ctx) {
  c.line(M, 92, W - M);
  centredRow(c, [{ t: 'Powered by' }, { img: await logoImg(doc, 'plotYangu', 16) }, { t: 'a Samuhia product' }, { img: await logoImg(doc, 'samuhia', 16) }], 66, 8);
  const also: FooterItem[] = [{ t: 'Also by Samuhia' }];
  for (const k of ['myChama', 'myRegister', 'desk', 'pay'] as BrandLogoKey[]) also.push({ img: await logoImg(doc, k, 13) });
  centredRow(c, also, 40, 12);
}

async function renderInvoice(inv: InvoiceWithDetails, prop: Property, brand: ResolvedBrand, instr: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([W, H]);
  const c = new Ctx(page, await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold));
  const acc = hex(brand.accent), soft = tint(acc);
  doc.setTitle(`Invoice ${clean(inv.invoiceNumber)}`); doc.setProducer(clean(brand.displayName)); doc.setCreator(clean(brand.displayName));

  c.rect(0, H - 6, W, 6, acc);

  // Header left: logo (fixed 150x50 box) or name
  let y = H - 36;
  if (brand.logo) {
    try { const img = await doc.embedPng(b64(brand.logo)); page.drawImage(img, { x: M, y: y - LOGO_SPEC.PT_H, width: LOGO_SPEC.PT_W, height: LOGO_SPEC.PT_H }); } catch { c.t(fit(c.b, clean(brand.displayName), 16, 240), M, y - 24, 16, true, acc); }
  } else c.t(fit(c.b, clean(brand.displayName), 16, 240), M, y - 24, 16, true, acc);
  y -= LOGO_SPEC.PT_H + 14;
  const issuer = [!brand.whiteLabel && brand.partyName ? 'On behalf of ' + clean(brand.partyName) : '', brand.logo ? clean(brand.displayName) : '', clean(brand.officeName), ...wrap(c.f, clean(brand.address), 8.5, 230, 2),
    [clean(brand.phone), clean(brand.email)].filter(Boolean).join('  |  '), clean(brand.website),
    [brand.taxPin ? 'PIN ' + clean(brand.taxPin) : '', brand.regNo ? 'Reg ' + clean(brand.regNo) : ''].filter(Boolean).join('  |  ')].filter(Boolean).slice(0, 6);
  issuer.forEach((l, i) => { c.t(fit(c.f, l, 8.5, 250), M, y, 8.5, i === 0 && !!brand.logo, i === 0 && brand.logo ? INK : MUTED); y -= 11.5; });

  // Header right: title, number, status, dates
  const paid = inv.totalAmount <= inv.amountPaid, part = !paid && inv.amountPaid > 0;
  const status = paid ? 'PAID' : part ? 'PART PAID' : 'DUE';
  const sCol = paid ? rgb(0.09, 0.55, 0.3) : part ? rgb(0.8, 0.5, 0.05) : rgb(0.8, 0.2, 0.2);
  const R = W - M;
  c.r('INVOICE', R, H - 52, 26, true, acc);
  c.r('No. ' + clean(inv.invoiceNumber), R, H - 70, 10, true);
  const sw = c.b.widthOfTextAtSize(status, 8) + 16;
  c.rect(R - sw, H - 94, sw, 16, tint(sCol, 0.85)); c.t(status, R - sw + 8, H - 89, 8, true, sCol);
  const [yy, mm] = (inv.billingMonth || '').split('-').map(Number);
  const period = isOneOff(inv.billingMonth) ? 'One-off' : yy && mm ? new Date(yy, mm - 1, 1).toLocaleString('en-GB', { month: 'long', year: 'numeric' }) : clean(inv.billingMonth);
  const meta: [string, string][] = [['Billing period', period], ['Issued', formatDate(new Date(inv.createdAt))], ['Due', inv.dueDate ? formatDate(new Date(inv.dueDate)) : 'On receipt']];
  meta.forEach(([k, v], i) => { const ly = H - 112 - i * 13; c.r(clean(v), R, ly, 9, true); c.r(k, R - 84, ly, 8, false, MUTED); });

  // Billed to / Property
  y = Math.min(y, H - 160) - 16;
  c.line(M, y + 10, R);
  const col2 = M + CW / 2 + 10;
  c.t('BILLED TO', M, y - 4, 7, true, MUTED); c.t('PROPERTY', col2, y - 4, 7, true, MUTED);
  c.t(fit(c.b, clean(inv.tenantName), 11, CW / 2 - 20), M, y - 19, 11, true);
  [clean(inv.tenantPhone), clean(inv.tenantEmail)].filter(Boolean).forEach((l, i) => c.t(fit(c.f, l, 8.5, CW / 2 - 20), M, y - 32 - i * 11.5, 8.5, false, MUTED));
  c.t(fit(c.b, clean(prop.name), 11, CW / 2 - 10), col2, y - 19, 11, true);
  wrap(c.f, clean(prop.address), 8.5, CW / 2 - 10, 2).forEach((l, i) => c.t(l, col2, y - 32 - i * 11.5, 8.5, false, MUTED));
  y -= 66;

  // Table
  const cols = [{ k: 'Description', w: 185, a: 'l' }, { k: 'Previous', w: 62, a: 'r' }, { k: 'Current', w: 62, a: 'r' }, { k: 'Units', w: 50, a: 'r' }, { k: 'Rate', w: 66, a: 'r' }, { k: 'Amount', w: 90, a: 'r' }];
  c.rect(M, y - 20, CW, 22, soft);
  let x = M; const xs: number[] = [];
  cols.forEach((col) => {
    xs.push(x);
    if (col.a === 'l') c.t(col.k.toUpperCase(), x + 8, y - 13, 7.5, true, acc); else c.r(col.k.toUpperCase(), x + col.w - 8, y - 13, 7.5, true, acc);
    x += col.w;
  });
  y -= 22;
  const once = isOneOff(inv.billingMonth);
  const rows: string[][] = [];
  if (!once || inv.rentAmount > 0) rows.push([once ? clean(inv.otherChargesDescription) || 'Rent' : 'Monthly rent', '', '', '', '', formatCurrency(inv.rentAmount)]);
  if (inv.waterCurrentReading > 0 || inv.waterPreviousReading > 0) {
    const u = inv.waterCurrentReading - inv.waterPreviousReading;
    rows.push(['Water consumption', String(inv.waterPreviousReading), String(inv.waterCurrentReading), String(u), formatCurrency(inv.waterUnitPrice), formatCurrency(u * inv.waterUnitPrice)]);
    if (inv.waterStandingFee > 0) rows.push(['Water standing charge', '', '', '', '', formatCurrency(inv.waterStandingFee)]);
  }
  if (inv.powerCurrentReading > 0 || inv.powerPreviousReading > 0) {
    const u = inv.powerCurrentReading - inv.powerPreviousReading;
    rows.push(['Electricity', String(inv.powerPreviousReading), String(inv.powerCurrentReading), String(u), formatCurrency(inv.powerUnitPrice), formatCurrency(u * inv.powerUnitPrice)]);
  }
  if (inv.otherCharges > 0) rows.push([clean(inv.otherChargesDescription) || 'Other charges', '', '', '', '', formatCurrency(inv.otherCharges)]);
  rows.slice(0, 7).forEach((row) => {
    row.forEach((cell, i) => {
      if (i === 0) c.t(fit(c.f, cell, 9, cols[0].w - 12), xs[0] + 8, y - 15, 9);
      else if (cell) c.r(cell, xs[i] + cols[i].w - 8, y - 15, 9, i === 5, INK);
    });
    y -= 24; c.line(M, y, R, HAIR);
  });

  // Totals (right) + how to pay (left)
  y -= 18;
  const tw = 215, tx = R - tw, bal = inv.totalAmount - inv.amountPaid;
  const lines: [string, string][] = [['Total charges', formatCurrency(inv.totalAmount)], ['Amount paid', formatCurrency(inv.amountPaid)]];
  if (inv.arrears > 0) lines.push(['Arrears brought forward', formatCurrency(inv.arrears)]);
  let ty = y;
  lines.forEach(([k, v]) => { c.t(k, tx + 4, ty, 9, false, MUTED); c.r(v, R - 4, ty, 9, true); ty -= 16; });
  c.rect(tx, ty - 22, tw, 28, acc);
  c.t('BALANCE DUE', tx + 10, ty - 12, 8.5, true, rgb(1, 1, 1)); c.r(formatCurrency(Math.max(bal, 0)), R - 10, ty - 13, 12, true, rgb(1, 1, 1));
  if (instr) {
    c.t('HOW TO PAY', M, y, 7, true, MUTED);
    wrap(c.f, instr, 8.5, CW - tw - 30, 8).forEach((l, i) => c.t(l, M, y - 14 - i * 11.5, 8.5));
  }
  if (brand.footerNote) wrap(c.f, clean(brand.footerNote), 8.5, CW, 2).forEach((l, i) => c.t(l, M, 112 - i * 11, 8.5, false, MUTED));

  await drawFooter(doc, c);
  return doc.save();
}

export async function generateEnhancedInvoicePDF(
  invoice: InvoiceWithDetails, property: Property, companyInfo: CompanyInfo, options: PDFGenerationOptions = {}, user?: { tier?: string; name?: string } | null,
): Promise<Uint8Array> {
  try {
    const brand = resolveBrand(user, property.officeId, companyInfo);
    const instr = clean(options.paymentInstructions);
    return await renderInvoice(invoice, property, brand, instr);
  } catch (e) {
    console.error('Invoice PDF failed:', e);
    throw new Error('PDF generation failed. Please check your data and try again.');
  }
}

export function validateInvoiceData(invoice: InvoiceWithDetails, property: Property): boolean {
  return !!(invoice && property && invoice.invoiceNumber && invoice.tenantName && property.name && invoice.billingMonth);
}
export async function generatePDFWithErrorHandling(
  invoice: InvoiceWithDetails, property: Property, companyInfo: CompanyInfo, options: PDFGenerationOptions = {}, user?: { tier?: string; name?: string } | null,
): Promise<Uint8Array> {
  if (!validateInvoiceData(invoice, property)) throw new Error('Invalid invoice data. Please ensure all required fields are filled.');
  return generateEnhancedInvoicePDF(invoice, property, companyInfo, options, user);
}

export function generateEnhancedPDFFilename(invoice: InvoiceWithDetails): string {
  const tenant = clean(invoice.tenantName).replace(/[^a-zA-Z0-9\s]/g, '').replace(/\s+/g, '_');
  return `Invoice_${clean(invoice.invoiceNumber)}_${tenant}_${isOneOff(invoice.billingMonth) ? 'OneOff' : invoice.billingMonth.replace(/-/g, '_')}.pdf`.replace(/[\\/:*?"<>|]/g, '-');
}
export const generatePDFFilename = generateEnhancedPDFFilename;

export function pdfToBase64(bytes: Uint8Array): string {
  let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + 0x8000)));
  return btoa(s);
}

const isNative = () => Capacitor.isNativePlatform();
const pdfBlob = (bytes: Uint8Array) => new Blob([bytes.slice().buffer as ArrayBuffer], { type: 'application/pdf' });

// Browser / desktop: a real file download. (Capacitor Filesystem on web only writes into IndexedDB.)
function browserDownload(bytes: Uint8Array, filename: string): string {
  const url = URL.createObjectURL(pdfBlob(bytes));
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return filename;
}

async function writePDF(bytes: Uint8Array, path: string, directory: Directory): Promise<string> {
  return (await Filesystem.writeFile({ path, data: pdfToBase64(bytes), directory, recursive: true })).uri;
}

async function saveFile(bytes: Uint8Array, filename: string, folder: string): Promise<string> {
  if (!isNative()) return browserDownload(bytes, filename);
  let lastError: unknown;
  for (const dir of [Directory.Documents, Directory.External, Directory.Data]) {
    try { return await writePDF(bytes, `PlotYangu/${folder}/${filename}`, dir); }
    catch (e) { lastError = e; console.warn(`PDF save to ${dir} failed:`, e); }
  }
  throw new Error(`Failed to save PDF: ${(lastError as Error)?.message || 'storage unavailable'}`);
}
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export const downloadEnhancedPDF = (bytes: Uint8Array, filename: string, _user?: unknown) => saveFile(bytes, filename, 'invoices');
export const downloadReceiptPDF = (bytes: Uint8Array, filename: string) => saveFile(bytes, filename, 'receipts');

const isCancel = (e: unknown) => /cancel|abort/i.test(`${(e as Error)?.name} ${(e as Error)?.message}`);

// Works offline: the file is written to the app cache and handed to the system share sheet.
export async function shareEnhancedPDF(bytes: Uint8Array, filename: string, title = 'Invoice', _user?: unknown): Promise<void> {
  void _user;
  try {
    if (isNative()) {
      const uri = await writePDF(bytes, `PlotYangu/${filename}`, Directory.Cache);
      await Share.share({ title, files: [uri], dialogTitle: 'Share' });
      return;
    }
    const file = new File([pdfBlob(bytes)], filename, { type: 'application/pdf' });
    if (navigator.canShare?.({ files: [file] })) await navigator.share({ title, files: [file] });
    else browserDownload(bytes, filename);
  } catch (e) {
    if (isCancel(e)) return;
    console.error('PDF share failed:', e);
    // e.g. the browser refused to open the share sheet: still give the user the file
    if (!isNative()) { browserDownload(bytes, filename); return; }
    throw new Error(`Failed to share PDF: ${(e as Error)?.message}`);
  }
}
export const sharePDF = shareEnhancedPDF;

/** Save the file to the device, then offer to share it. */
export async function saveAndOfferShare(bytes: Uint8Array, filename: string, title: string): Promise<void> {
  await saveFile(bytes, filename, 'invoices');
  if (!isNative()) return;
  if (window.confirm(`Saved ${filename} in the PlotYangu/invoices folder. Share it now?`)) await shareEnhancedPDF(bytes, filename, title);
}

export { generateEnhancedInvoicePDF as generateInvoicePDF, downloadEnhancedPDF as downloadPDF };
