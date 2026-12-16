// LeasePDF.ts - tenancy agreement, generated on-device (pdf-lib, works offline). Same header style and centred
// Plot Yangu / Samuhia footer as invoices (drawFooter is shared), repeated on every page.
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { BRAND_LOGOS } from './brandAssets';
import { Ctx, INK, MUTED, HAIR, W, H, M, CW, b64, clean, drawFooter, fit, wrap } from './PDFService';
import { fillPlaceholders, withLockedClauses } from '../lease/defaultClauses';
import type { LeaseInput } from '../lease/leaseApi';
import { COND_LABEL, emptyCondition } from '../lease/unitCondition';

const BOTTOM = 112;   // content stops above the footer rule (y = 92)
const ACCENT = rgb(0.48, 0.24, 0.56);
const kes = (n: number) => Number(n).toLocaleString('en-KE');
const longDate = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

export async function generateLeasePDF(l: LeaseInput & { tenantName: string; tenantPhone?: string }, leaseRef: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const f = await doc.embedFont(StandardFonts.Helvetica), b = await doc.embedFont(StandardFonts.HelveticaBold);
  doc.setTitle(`Tenancy agreement ${leaseRef}`); doc.setProducer('Plot Yangu'); doc.setCreator('Plot Yangu');
  const logo = await doc.embedPng(b64(BRAND_LOGOS.plotYangu.png));
  const logoH = 34, logoW = (logoH * BRAND_LOGOS.plotYangu.w) / BRAND_LOGOS.plotYangu.h;

  let c: Ctx, y = 0; const pages: Ctx[] = [];
  const newPage = () => {
    c = new Ctx(doc.addPage([W, H]), f, b); pages.push(c);
    c.page.drawImage(logo, { x: M, y: H - M - logoH, width: logoW, height: logoH });
    c.r(clean(l.landlordName || 'Landlord'), W - M, H - M - 12, 10, true, INK);
    c.r(`Agreement no. ${leaseRef}`, W - M, H - M - 26, 8, false, MUTED);
    c.line(M, H - M - logoH - 10, W - M, HAIR, 0.8);
    y = H - M - logoH - 30;
  };
  const need = (h: number) => { if (y - h < BOTTOM) newPage(); };
  const para = (text: string, size = 9.5, gap = 3, bold = false) => {
    for (const ln of wrap(bold ? b : f, clean(text), size, CW, 400)) { need(size + gap); c.t(ln, M, y, size, bold); y -= size + gap + 1; }
  };

  newPage();
  c!.t('RESIDENTIAL TENANCY AGREEMENT', M, y, 16, true, ACCENT); y -= 24;
  c!.t(`Made on ${longDate(l.startDate)}`, M, y, 9, false, MUTED); y -= 22;

  const vars: Record<string, string | number> = {
    landlordName: l.landlordName, tenantName: l.tenantName, tenantIdNo: l.tenantIdNo || '-', propertyName: l.propertyName, unitNumber: l.unitNumber, premises: l.premises,
    startDate: longDate(l.startDate), endDate: longDate(l.endDate), rent: kes(l.rent), deposit: kes(l.deposit), dueDay: l.dueDay, noticeDays: l.noticeDays, charges: l.charges || 'none other than the rent',
  };

  // Parties + key terms
  const rows: [string, string][] = [
    ['Landlord', `${l.landlordName}${l.landlordPhone ? '  |  ' + l.landlordPhone : ''}`],
    ['Tenant', `${l.tenantName}${l.tenantIdNo ? '  |  ID ' + l.tenantIdNo : ''}${l.tenantPhone ? '  |  ' + l.tenantPhone : ''}`],
    ['Premises', `${l.propertyName}, Unit ${l.unitNumber}${l.premises ? ' - ' + l.premises : ''}`],
    ['Term', `${longDate(l.startDate)} to ${longDate(l.endDate)}`],
    ['Monthly rent', `KES ${kes(l.rent)}, due by day ${l.dueDay} of each month`],
    ['Security deposit', `KES ${kes(l.deposit)}`],
    ['Notice period', `${l.noticeDays} days`],
  ];
  for (const [k, v] of rows) {
    const lines = wrap(f, clean(v), 9.5, CW - 110, 3); need(lines.length * 13 + 6);
    c!.t(k.toUpperCase(), M, y, 7, true, MUTED);
    lines.forEach((ln, i) => c!.t(ln, M + 110, y - i * 12.5, 9.5, i === 0 && k !== 'Premises' ? true : false));
    y -= lines.length * 12.5 + 5; c!.line(M, y + 2, W - M);
    y -= 6;
  }
  y -= 8;
  para('The Landlord lets and the Tenant takes the premises above on the following terms:', 9.5, 3);
  y -= 6;

  // Clauses (only the enabled ones, numbered after removals)
  let n = 0;
  for (const cl of withLockedClauses(l.clauses).filter((x) => x.enabled && (x.title.trim() || x.text.trim()))) {
    n++; const body = wrap(f, clean(fillPlaceholders(cl.text, vars)), 9.5, CW, 400);
    need(13 + 13 * Math.min(body.length, 3));
    c!.t(fit(b, `${n}. ${cl.title}`, 10, CW), M, y, 10, true, INK); y -= 14;
    for (const ln of body) { need(13); c!.t(ln, M, y, 9.5); y -= 12.5; }
    y -= 6;
  }

  // Schedule 1: unit condition report (always attached; blank cells are filled by hand at handover)
  const cond = l.condition ?? emptyCondition();
  need(120); y -= 8;
  c!.t('SCHEDULE 1 - UNIT CONDITION REPORT', M, y, 11, true, ACCENT); y -= 16;
  para(`${l.propertyName}, Unit ${l.unitNumber}. Recorded at handover${cond.recordedAt ? ' on ' + longDate(cond.recordedAt) : ''}. Condition: Good / Fair / Poor / N/A. The Tenant may add omissions within 7 days of moving in.`, 8.5, 2);
  y -= 4;
  const cx = [M, M + 92, M + 262, M + 322];
  need(16); for (const [i, h] of ['AREA', 'ITEM', 'CONDITION', 'NOTES'].entries()) c!.t(h, cx[i], y, 7, true, MUTED);
  y -= 4; c!.line(M, y, W - M); y -= 11;
  for (const it of cond.items) {
    need(14);
    c!.t(fit(f, clean(it.area), 8.5, 86), cx[0], y, 8.5); c!.t(fit(f, clean(it.item), 8.5, 164), cx[1], y, 8.5);
    c!.t(COND_LABEL[it.condition] ?? '____', cx[2], y, 8.5, it.condition === 'poor'); c!.t(fit(f, clean(it.notes || ''), 8.5, W - M - cx[3]), cx[3], y, 8.5);
    y -= 12.5;
  }
  need(48); y -= 4; c!.line(M, y + 6, W - M);
  c!.t(`Water meter reading: ${clean(cond.waterMeter) || '__________'}     Electricity meter reading: ${clean(cond.powerMeter) || '__________'}     Keys handed over: ${cond.keys || '____'}`, M, y - 6, 8.5); y -= 20;
  if (cond.notes) para(`Notes: ${cond.notes}`, 8.5, 2);
  c!.t('Condition accepted:   Landlord / Agent ____________________     Tenant ____________________', M, y - 2, 8.5, false, MUTED); y -= 26;

  // Signatures (kept together)
  need(130); y -= 10;
  c!.t('SIGNED by the parties on the dates below.', M, y, 9, false, MUTED); y -= 34;
  const colW = (CW - 30) / 2;
  for (const [i, who] of ['Landlord / Agent', 'Tenant'].entries()) {
    const x = M + i * (colW + 30);
    c!.line(x, y, x + colW, INK, 0.7);
    c!.t(who, x, y - 12, 8.5, true); c!.t(i === 0 ? clean(l.landlordName) : clean(l.tenantName), x, y - 24, 8.5, false, MUTED);
    c!.t('Date: ____ / ____ / ________', x, y - 40, 8.5, false, MUTED);
  }
  y -= 60;
  c!.t('Witness (name, ID, signature): ____________________________________________', M, y, 8.5, false, MUTED);

  for (const [i, p] of pages.entries()) { await drawFooter(doc, p); p.r(`Page ${i + 1} of ${pages.length}`, W - M, 100, 7, false, MUTED); }
  return doc.save();
}
