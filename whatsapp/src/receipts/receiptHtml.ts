// receiptHtml.ts - one-page A4 receipt template. All values are escaped; images are data: URIs only.
import { BRAND_LOGOS, type BrandLogoKey } from './brandAssets';
import { esc } from './receiptCore';

export interface ReceiptBrand {
  displayName: string; officeName?: string; address?: string; phone?: string; email?: string; website?: string;
  taxPin?: string; regNo?: string; accent: string; logo?: string; footerNote?: string;
}
export interface ReceiptView {
  code: string; qrSvg: string; verifyHost: string; issuedAt: string;
  amount: string; currency: string; paidAt: string; method: string; reference: string;
  payerName: string; propertyName: string; unit?: string; invoiceNumber: string; billingMonth?: string;
  invoiceTotal: string; paidToDate: string; balance: string; note?: string; brand: ReceiptBrand;
}

const logo = (k: BrandLogoKey, h: number) => `<img alt="" style="height:${h}px" src="data:image/png;base64,${BRAND_LOGOS[k].png}">`;
const row = (k: string, v?: string) => (v ? `<div class="r"><span>${esc(k)}</span><b>${esc(v)}</b></div>` : '');

export function receiptHtml(r: ReceiptView): string {
  const b = r.brand;
  const mark = b.logo ? `<img class="logo" alt="" src="${esc(b.logo)}">` : `<div class="nm">${esc(b.displayName)}</div>`;
  const issuer = [b.logo ? b.displayName : '', b.officeName, b.address, [b.phone, b.email].filter(Boolean).join('  |  '), b.website,
    [b.taxPin && 'PIN ' + b.taxPin, b.regNo && 'Reg ' + b.regNo].filter(Boolean).join('  |  ')].filter(Boolean).map((l, i) =>
    `<div class="${i === 0 && b.logo ? 'i0' : 'i'}">${esc(l)}</div>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Receipt ${esc(r.code)}</title><style>
@page{size:A4;margin:0}*{box-sizing:border-box;margin:0;padding:0}
:root{--a:${esc(b.accent)};--ink:#17191f;--mut:#6b7280;--hair:#e5e7eb}
html,body{width:210mm;height:297mm;overflow:hidden;font-family:'Open Sans',Arial,Helvetica,sans-serif;color:var(--ink);font-size:10px}
.pg{position:relative;width:210mm;height:297mm;padding:0 14mm}
.bar{position:absolute;left:0;top:0;right:0;height:2mm;background:var(--a)}
.hd{display:flex;justify-content:space-between;padding-top:13mm}
.logo{width:150pt;height:50pt;object-fit:contain;object-position:left top;display:block}.nm{font-size:18px;font-weight:700;color:var(--a);height:50pt;display:flex;align-items:center}
.i0{font-weight:700;margin-top:6px}.i{color:var(--mut);font-size:9px;line-height:1.45}.i0+.i,.hd .i:first-of-type{margin-top:0}
.t{text-align:right}.t h1{font-size:25px;letter-spacing:.5px;color:var(--a);font-weight:700}.t .n{font-weight:700;margin-top:3px;font-size:11px}
.chip{display:inline-block;margin-top:7px;padding:3px 9px;font-weight:700;font-size:8.5px;color:#15803d;background:#dcfce7;border-radius:3px}
.hero{margin-top:12mm;background:var(--a);color:#fff;border-radius:6px;padding:7mm 8mm;display:flex;justify-content:space-between;align-items:center}
.hero small{opacity:.85;font-size:8.5px;letter-spacing:1px;font-weight:700}.hero .amt{font-size:31px;font-weight:700;margin-top:2px}
.hero .d{text-align:right;font-size:10px;line-height:1.6}.hero .d b{font-weight:700}
.g{display:grid;grid-template-columns:1fr 1fr;gap:9mm;margin-top:9mm}
.g h3{font-size:8px;letter-spacing:1.2px;color:var(--mut);font-weight:700;padding-bottom:5px;border-bottom:1px solid var(--hair);margin-bottom:5px}
.r{display:flex;justify-content:space-between;gap:10px;padding:4.5px 0;border-bottom:1px solid var(--hair)}.r span{color:var(--mut)}.r b{font-weight:600;text-align:right}
.bal{margin-top:9mm;display:flex;justify-content:flex-end}.bal .bx{width:80mm}
.bal .r.tot{border-bottom:0;background:var(--a);color:#fff;border-radius:4px;padding:8px 10px;margin-top:6px}.bal .r.tot span{color:#fff;opacity:.9}.bal .r.tot b{font-size:13px}
.note{margin-top:7mm;color:var(--mut);font-size:9px}
.ver{position:absolute;left:14mm;right:14mm;bottom:46mm;display:flex;gap:8mm;align-items:center;border:1px solid var(--hair);border-radius:6px;padding:5mm}
.qr svg{width:24mm;height:24mm;display:block}.ver .c{font-size:16px;font-weight:700;letter-spacing:1.5px;font-family:'Courier New',monospace;margin:3px 0}
.ver p{color:var(--mut);font-size:8.5px;line-height:1.5}.ver .h{font-weight:700;color:var(--ink);font-size:9px;letter-spacing:.8px}
.ft{position:absolute;left:14mm;right:14mm;bottom:9mm;border-top:1px solid var(--hair);padding-top:6px;color:var(--mut);font-size:7px;text-align:center}
.ft .a,.ft .b{display:flex;align-items:center;justify-content:center;gap:8px}.ft .a{margin-bottom:6px}.ft .b{gap:12px}.ft img{display:block}
</style></head><body><div class="pg"><div class="bar"></div>
<div class="hd"><div>${mark}<div style="margin-top:8px">${issuer}</div></div>
<div class="t"><h1>PAYMENT RECEIPT</h1><div class="n">${esc(r.code)}</div><span class="chip">PAYMENT RECEIVED</span></div></div>
<div class="hero"><div><small>AMOUNT RECEIVED</small><div class="amt">${esc(r.currency)} ${esc(r.amount)}</div></div>
<div class="d"><div>Paid on <b>${esc(r.paidAt)}</b></div><div>via <b>${esc(r.method || 'Payment')}</b></div>${r.reference ? `<div>Ref <b>${esc(r.reference)}</b></div>` : ''}</div></div>
<div class="g"><div><h3>RECEIVED FROM</h3>${row('Name', r.payerName)}${row('Property', r.propertyName)}${row('Unit', r.unit)}</div>
<div><h3>APPLIED TO</h3>${row('Invoice', r.invoiceNumber)}${row('Billing period', r.billingMonth)}${row('Receipt issued', r.issuedAt)}</div></div>
<div class="bal"><div class="bx">${row('Invoice total', r.currency + ' ' + r.invoiceTotal)}${row('Paid to date', r.currency + ' ' + r.paidToDate)}
<div class="r tot"><span>Balance remaining</span><b>${esc(r.currency)} ${esc(r.balance)}</b></div></div></div>
${r.note ? `<div class="note">${esc(r.note)}</div>` : ''}${b.footerNote ? `<div class="note">${esc(b.footerNote)}</div>` : ''}
<div class="ver"><div class="qr">${r.qrSvg}</div><div><div class="h">VERIFY THIS RECEIPT</div><div class="c">${esc(r.code)}</div>
<p>Scan the QR code or open ${esc(r.verifyHost)} and enter the code. The receipt is genuine only if the amount, date and payer shown there match this page. This receipt is digitally signed; any alteration is detectable.</p></div></div>
<div class="ft"><div class="a"><span>Powered by</span>${logo('plotYangu', 22)}<span>a Samuhia product</span>${logo('samuhia', 22)}</div>
<div class="b"><span>Also by Samuhia</span>${logo('myChama', 17)}${logo('myRegister', 17)}${logo('desk', 17)}${logo('pay', 17)}</div></div>
</div></body></html>`;
}
