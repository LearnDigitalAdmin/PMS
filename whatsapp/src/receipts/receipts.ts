// receipts.ts - payment receipts rendered online (Puppeteer + Chromium), signed, and publicly verifiable.
//   generatePaymentReceipt  (callable)  -> returns the receipt PDF as base64
//   verifyReceipt           (public GET) -> human-readable verification page for a code
import { onCall, onRequest, HttpsError } from 'firebase-functions/v2/https';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import type { Browser } from 'puppeteer-core';   // the engines themselves load lazily (below): only a receipt render pays for them
import QRCode from 'qrcode';
import { BUNDLE_SECRETS, bundleSecret } from '../secretsBundle';
import { getStorage } from 'firebase-admin/storage';
import { codeFor, esc, maskName, normalizeCode, safeEqual, sha256, sign, type ReceiptFacts } from './receiptCore';
import { receiptHtml, type ReceiptBrand } from './receiptHtml';
import { parseAnyCode, reportCode, signReport, safeEqual as safeEq2, type ReportFacts } from './creditCore';

const SIGNING_KEY = bundleSecret('RECEIPT_SIGNING_KEY'); // add this key to the app-secrets-bundle JSON
const VERIFY_URL = process.env.RECEIPT_VERIFY_URL || 'https://plot-check.samuhia.co.ke';
const WHITE_LABEL_TIERS = ['pro', 'business', 'enterprise'];
const PLOT_YANGU_BRAND: ReceiptBrand = { displayName: 'PLOT YANGU', accent: '#7A3E8E', address: 'Naivasha, Nakuru, Kenya', phone: '+254 791 286 165', email: 'info@samuhia.co.ke' };

const str = (v: unknown, max: number): string => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
const money = (n: unknown): string => {
  const x = Number(n); if (!Number.isFinite(x) || x < 0 || x > 1e10) throw new HttpsError('invalid-argument', 'Invalid amount');
  return x.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};
const fmtDate = (iso: string): string => new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Africa/Nairobi' });

const period = (ym: string): string => { const [y, m] = ym.split('-').map(Number); return y && m ? new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : ym; };

function cleanBrand(raw: any, whiteLabel: boolean): ReceiptBrand {
  if (!whiteLabel || !raw) return PLOT_YANGU_BRAND;
  const logo = typeof raw.logo === 'string' && raw.logo.startsWith('data:image/png;base64,') && raw.logo.length < 600_000 &&
    Buffer.from(raw.logo.slice(22, 34), 'base64').subarray(0, 4).toString('hex') === '89504e47' ? raw.logo : undefined; // PNG magic bytes
  return {
    displayName: str(raw.displayName, 80) || PLOT_YANGU_BRAND.displayName,
    officeName: str(raw.officeName, 80), address: str(raw.address, 160), phone: str(raw.phone, 40), email: str(raw.email, 80),
    website: str(raw.website, 80), taxPin: str(raw.taxPin, 30), regNo: str(raw.regNo, 30), footerNote: str(raw.footerNote, 160),
    accent: /^#[0-9a-f]{6}$/i.test(raw.accent) ? raw.accent : PLOT_YANGU_BRAND.accent, logo,
  };
}

// One Chromium per warm instance, reused across receipts (the worker runs one at a time): no ~2s launch per receipt.
let browserP: Promise<Browser> | null = null;
async function getBrowser(): Promise<Browser> {
  if (browserP) { const b = await browserP.catch(() => null); if (b?.connected) return b; browserP = null; }
  browserP = (async () => {
    // Loaded here, not at the top: every function in this codebase shares one index, so a top-level import made every cold start parse Chromium.
    const [{ default: puppeteer }, { default: chromium }] = await Promise.all([import('puppeteer-core'), import('@sparticuz/chromium')]);
    return puppeteer.launch({ args: chromium.args, executablePath: await chromium.executablePath(), headless: true });
  })();
  return browserP;
}

export async function htmlToPdf(html: string): Promise<Buffer> {
  const page = await (await getBrowser()).newPage();
  try {
    await page.setJavaScriptEnabled(false);
    await page.setRequestInterception(true);
    page.on('request', (rq) => (/^(data:|about:)/.test(rq.url()) ? rq.continue() : rq.abort())); // no network, no SSRF
    await page.setContent(html, { waitUntil: 'load' });
    return Buffer.from(await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true, pageRanges: '1' }));
  } finally { await page.close().catch(() => undefined); }
}

/** Signs, registers and renders one receipt. Shared by the app callable and the server-side payment trigger. */
export async function issueReceipt(uid: string, d: any): Promise<{ code: string; filename: string; pdf: Buffer }> {
  const key = SIGNING_KEY.value(); if (!key) throw new HttpsError('failed-precondition', 'Receipt signing is not configured');
  const db = getFirestore();

  const tier = String((await db.collection('users').doc(uid).get()).data()?.tier || 'free');
  const brand = cleanBrand(d.brand, WHITE_LABEL_TIERS.includes(tier));

  const paidAtIso = new Date(str(d.paidAt, 40)); if (isNaN(paidAtIso.getTime())) throw new HttpsError('invalid-argument', 'Invalid payment date');
  const facts: ReceiptFacts = {
    v: 1, issuerUid: uid, paymentId: str(d.paymentId, 60), invoiceNumber: str(d.invoiceNumber, 60),
    amount: Number(d.amount).toFixed(2), currency: str(d.currency, 4) || 'KES', paidAt: paidAtIso.toISOString(),
    payerName: str(d.payerName, 80), propertyName: str(d.propertyName, 80), method: str(d.method, 40), reference: str(d.reference, 60),
  };
  if (!facts.paymentId || !facts.invoiceNumber || !facts.payerName || !(Number(d.amount) > 0)) throw new HttpsError('invalid-argument', 'Missing receipt fields');

  const code = codeFor(key, facts), signature = sign(key, facts);
  const ref = db.collection('receiptRegistry').doc(code);
  const snap = await ref.get();
  if (snap.exists && snap.data()?.revoked) throw new HttpsError('failed-precondition', 'This receipt has been revoked');
  const issuedAt: Date = snap.exists ? snap.data()!.issuedAt.toDate() : new Date();

  // Same facts, same code: this receipt was already issued (a retried trigger, a re-tap, a resend). Hand back the stored PDF instead of re-rendering it.
  if (snap.exists && typeof snap.data()?.pdfPath === 'string') {
    try { const [stored] = await getStorage().bucket().file(snap.data()!.pdfPath).download(); return { code, filename: `Receipt_${code}.pdf`, pdf: stored }; } catch { /* file missing: fall through and render it again */ }
  }

  const qrSvg = await QRCode.toString(`${VERIFY_URL}?c=${code}`, { type: 'svg', margin: 0, errorCorrectionLevel: 'M', color: { dark: '#17191f', light: '#ffffff' } });
  const html = receiptHtml({
    code, qrSvg, verifyHost: VERIFY_URL.replace(/^https?:\/\//, ''), issuedAt: fmtDate(issuedAt.toISOString()),
    amount: money(d.amount), currency: facts.currency, paidAt: fmtDate(facts.paidAt), method: facts.method, reference: facts.reference,
    payerName: facts.payerName, propertyName: facts.propertyName, unit: str(d.unit, 30), invoiceNumber: facts.invoiceNumber,
    billingMonth: period(str(d.billingMonth, 20)), invoiceTotal: money(d.invoiceTotal), paidToDate: money(d.invoicePaidToDate),
    balance: money(Math.max(Number(d.invoiceTotal) - Number(d.invoicePaidToDate), 0)), note: str(d.note, 140), brand,
  });
  const pdf = await htmlToPdf(html);

  const pdfPath = `receipts/${uid}/${code}.pdf`;   // kept so the public verify page can offer the download
  if (!snap.exists || !snap.data()?.pdfPath) {
    await getStorage().bucket().file(pdfPath).save(pdf, { contentType: 'application/pdf' });
  }
  if (!snap.exists) {
    await ref.create({ facts, signature, pdfSha256: sha256(pdf), pdfPath, issuerUid: uid, issuerName: brand.displayName, issuedAt: FieldValue.serverTimestamp(), revoked: false });
  } else if (!snap.data()?.pdfPath) {
    await ref.update({ pdfPath });
  }
  return { code, filename: `Receipt_${code}.pdf`, pdf };
}

export const generatePaymentReceipt = onCall({
  region: 'africa-south1', memory: '2GiB', timeoutSeconds: 90, concurrency: 1, maxInstances: 10, secrets: BUNDLE_SECRETS,
}, async (req) => {
  const uid = req.auth?.uid; if (!uid) throw new HttpsError('unauthenticated', 'Sign in required');
  const { code, filename, pdf } = await issueReceipt(uid, req.data || {});
  return { code, filename, pdfBase64: pdf.toString('base64') };
});

const page = (title: string, body: string, ok: boolean) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>body{font-family:Arial,sans-serif;background:#f4f5f7;margin:0;padding:24px;color:#17191f}.c{max-width:460px;margin:8vh auto;background:#fff;border-radius:12px;padding:28px;box-shadow:0 2px 14px #0001}
h1{font-size:20px;margin:0 0 6px;color:${ok ? '#15803d' : '#b91c1c'}}.r{display:flex;justify-content:space-between;padding:9px 0;border-bottom:1px solid #eee;font-size:14px}.r span{color:#6b7280}p{color:#6b7280;font-size:12px;line-height:1.5}
input{width:100%;padding:11px;border:1px solid #ccc;border-radius:8px;font-size:15px;box-sizing:border-box;margin:8px 0}a.b{display:inline-block;margin-top:14px;text-decoration:none}a.b,button{padding:11px 16px;border:0;border-radius:8px;background:#7A3E8E;color:#fff;font-size:15px}</style></head><body><div class="c">${body}</div></body></html>`;

export const verifyReceipt = onRequest({
  region: 'europe-west1', memory: '256MiB', timeoutSeconds: 15, invoker: 'public', secrets: BUNDLE_SECRETS,
}, async (req, res) => {
  res.set('X-Robots-Tag', 'noindex, nofollow').set('Cache-Control', 'no-store').set('Referrer-Policy', 'no-referrer');
  const json = req.query.format === 'json';   // for the in-app verify screens (Plot Yangu, Desk); same checks, machine-readable
  if (json) res.set('Access-Control-Allow-Origin', '*');
  const rawCode = str(req.query.c || req.path.replace(/^\//, ''), 40);
  const any = parseAnyCode(rawCode);
  const code = normalizeCode(rawCode) || '';
  if (json && !rawCode) { res.status(400).json({ ok: false, message: 'Enter the code printed on the receipt or report.' }); return; }
  if (!rawCode) { res.type('html').send(page('Verify receipt or report', `<h1 style="color:#17191f">Verify a receipt or credit report</h1><p>Enter the code printed on the document (PYR-, PYC- or PYS- followed by 12 letters and numbers).</p><form method="get"><input name="c" placeholder="PYR-XXXX-XXXX-XXXX" autocomplete="off"><button>Verify</button></form>`, true)); return; }
  const fail = (m: string) => json ? res.status(404).json({ ok: false, message: m }) : res.status(404).type('html').send(page('Not verified', `<h1>Not verified</h1><p>${esc(m)}</p>`, false));
  if (!any) { fail('That code is not valid. It has 12 letters and numbers (e.g. PYR-4QZJ-8JMY-FHNJ); the letters O, I, L and the digits 0, 1 are never used. Check it and try again.'); return; }
  // Credit reports (PYC-/PYS-). A bare 12-character code is looked up as a receipt first, then as a credit report.
  if (any.kind === 'PYC' || any.kind === 'PYS' || (any.kind === 'bare' && !(await getFirestore().collection('receiptRegistry').doc(code).get()).exists)) {
    const candidates = any.kind === 'bare' ? [`PYC-${any.code}`, `PYS-${any.code}`] : [any.code];
    await verifyCredit(req, res, json, candidates, fail);
    return;
  }
  const snap = await getFirestore().collection('receiptRegistry').doc(code).get();
  if (!snap.exists) { fail('No receipt with this code was issued. Treat the document as unverified.'); return; }
  const r = snap.data()!, f = r.facts as ReceiptFacts;
  const intact = safeEqual(sign(SIGNING_KEY.value(), f), String(r.signature)) && codeFor(SIGNING_KEY.value(), f) === code;
  if (!intact) { fail('This record failed its integrity check.'); return; }
  if (r.revoked) { fail('This receipt was revoked by the issuer.'); return; }
  const canDownload = typeof r.pdfPath === 'string' && r.pdfPath.startsWith('receipts/');
  if (req.query.dl === '1' && canDownload) {
    try {
      const [buf] = await getStorage().bucket().file(r.pdfPath).download();
      res.set('Content-Type', 'application/pdf').set('Content-Disposition', `attachment; filename="Receipt_${code}.pdf"`).send(buf);
    } catch { fail('The receipt file is not available right now. Please try again later.'); }
    return;
  }
  if (json) {
    res.json({ ok: true, kind: 'receipt', code, amount: Number(f.amount), currency: f.currency, paidAt: f.paidAt, payer: maskName(f.payerName), property: f.propertyName,
      invoice: f.invoiceNumber, method: f.method || '', issuedBy: String(r.issuerName || ''), issuedAt: r.issuedAt.toDate().toISOString(),
      downloadUrl: canDownload ? `${VERIFY_URL}?c=${code}&dl=1` : null });
    return;
  }
  const row = (k: string, v: string) => `<div class="r"><span>${esc(k)}</span><b>${esc(v)}</b></div>`;
  res.type('html').send(page('Receipt verified', `<h1>&#10003; Genuine receipt</h1><p>Compare every line below with your receipt. If any differs, it has been altered.</p>
${row('Code', code)}${row('Amount', `${f.currency} ${Number(f.amount).toLocaleString('en-KE', { minimumFractionDigits: 2 })}`)}${row('Paid on', fmtDate(f.paidAt))}
${row('Received from', maskName(f.payerName))}${row('Property', f.propertyName)}${row('Invoice', f.invoiceNumber)}${row('Method', f.method || '-')}${row('Issued by', String(r.issuerName || ''))}
${row('Issued on', fmtDate(r.issuedAt.toDate().toISOString()))}${canDownload ? `<a class="b" href="?c=${code}&dl=1">Download receipt (PDF)</a>` : ''}`, true));
});



const fmtDay = (ms: number): string => new Date(ms).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Africa/Nairobi' });

/** Public check of a signed credit report (PYC- tenant report, PYS- landlord screening). Same HMAC rules as receipts. */
async function verifyCredit(req: any, res: any, json: boolean, codes: string[], fail: (m: string) => unknown): Promise<void> {
  const key = SIGNING_KEY.value(), db = getFirestore();
  let code = '', r: FirebaseFirestore.DocumentData | undefined;
  for (const c of codes) { const s = await db.collection('creditReportRegistry').doc(c).get(); if (s.exists) { code = c; r = s.data(); break; } }
  if (!r) { fail('No report with this code was issued. Treat the document as unverified.'); return; }
  const f = r.facts as ReportFacts;
  if (!safeEq2(signReport(key, f), String(r.signature)) || reportCode(key, f) !== code) { fail('This record failed its integrity check.'); return; }
  if (r.revoked) { fail('This report was revoked by the issuer.'); return; }
  const now = Date.now(), validUntil = Number(r.validUntil) || Date.parse(f.validUntil), expired = now > validUntil;
  const canDownload = f.type === 'tenant' && typeof r.pdfPath === 'string' && r.pdfPath.startsWith('creditReports/');
  if (req.query.dl === '1' && canDownload) {
    try {
      const [buf] = await getStorage().bucket().file(r.pdfPath).download();
      res.set('Content-Type', 'application/pdf').set('Content-Disposition', `attachment; filename="CreditReport_${code}.pdf"`).send(buf);
    } catch { fail('The report file is not available right now. Please try again later.'); }
    return;
  }
  const typeLabel = f.type === 'tenant' ? 'Tenant credit report' : 'Tenant screening summary';
  if (json) {
    const scored = f.type === 'tenant';   // a landlord's screening summary carries no score, grade or risk
    res.json({ ok: true, kind: 'credit', type: f.type, typeLabel, code, score: scored ? f.score : null, grade: scored ? f.grade : null, risk: scored ? f.risk : null, health: f.health, months: f.months, asOf: f.asOf, issuedAt: f.issuedAt,
      validUntil: f.validUntil, status: expired ? 'expired' : 'current', subject: f.nameMasked, idLast: f.idLast, model: f.model, basis: f.basis, issuedBy: String(r.issuerName || ''),
      downloadUrl: canDownload ? `${VERIFY_URL}?c=${code}&dl=1` : null });
    return;
  }
  const row = (k: string, v: string) => `<div class="r"><span>${esc(k)}</span><b>${esc(v)}</b></div>`;
  const head = expired ? `<h1 style="color:#b45309">&#10003; Genuine, but expired</h1><p>This report is authentic but was valid only until ${esc(fmtDay(validUntil))}. Ask for a current one: a tenant's record changes every month.</p>`
    : `<h1>&#10003; Genuine ${f.type === 'tenant' ? 'credit report' : 'screening summary'}</h1><p>Compare every line below with the report. If any differs, it has been altered.</p>`;
  res.type('html').send(page('Credit report verified', `${head}${row('Type', typeLabel)}${row('Code', code)}${f.type === 'tenant' ? row('Credit score', `${f.score} / 850 (${f.grade})`) + row('Risk', f.risk) : ''}${row('Data health', `${f.health} / 100`)}${row('Months of history', String(f.months))}${row('Tenant', `${f.nameMasked}, ID ending ${f.idLast}`)}${row('Data as at', fmtDay(Date.parse(f.asOf)))}${row('Issued on', fmtDay(Date.parse(f.issuedAt)))}${row('Valid until', fmtDay(validUntil))}${row('Scoring model', f.model)}${f.basis === 'platform' ? '' : row('Basis', 'Includes unverified, manually entered history')}${canDownload ? `<a class="b" href="?c=${code}&dl=1">Download report (PDF)</a>` : ''}`, !expired));
}
