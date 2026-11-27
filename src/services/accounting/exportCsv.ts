// CSV reports for the agent's accountant / KRA: one file with the statement, the per-property commission and cost table,
// the other income, and the app's own cost. PURE (strings in, string out). Numbers are plain (no thousands separators) so a
// spreadsheet reads them as numbers; every text cell is quoted and formula-looking cells are neutralised (CSV injection).

export interface ReportExport {
  month: string;
  generatedOn: string;                 // ISO date
  commissionGross: number;
  agentFees: number;
  externalIncome: number;
  totalRevenue: number;
  collectionCosts: number;
  grossProfit: number;
  operatingExpenses: number;
  netIncome: number;
  properties: Array<{
    name: string; commissionRatePct: number; rentBilled: number; rentCollected: number; billsCollected: number;
    systemCollected: number; directCollected: number; commission: number; collectionCost: number; netCommission: number;
    agentFees: number; owedToLandlord: number; outstandingRent: number; includeBills: boolean;
  }>;
  income: Array<{ source: string; description: string; propertyName: string; amount: number }>;
  expenses: Array<{ category: string; description: string; amount: number; repeats: boolean }>;
}

const num = (n: number): string => (Math.round(n * 100) / 100).toFixed(2);

export function csvCell(v: string | number | boolean): string {
  if (typeof v === 'number') return num(v);
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;          // a spreadsheet would run this as a formula
  return `"${s.replace(/"/g, '""')}"`;
}

const line = (cells: Array<string | number | boolean>): string => cells.map(csvCell).join(',');

export function buildReportCsv(r: ReportExport): string {
  const out: string[] = [];
  out.push(line(['Agent business report', r.month, 'generated', r.generatedOn]));
  out.push('');
  out.push(line(['PROFIT AND LOSS', 'KES']));
  out.push(line(['Commission earned (gross)', r.commissionGross]));
  out.push(line(['Agent fees from landlords', r.agentFees]));
  out.push(line(['Other (external) income', r.externalIncome]));
  out.push(line(['Total revenue', r.totalRevenue]));
  out.push(line(['Less: collection costs (transaction and platform fees, cut from commission)', -r.collectionCosts]));
  out.push(line(['Gross profit', r.grossProfit]));
  out.push(line(['Less: operating expenses (includes plan and SMS)', -r.operatingExpenses]));
  out.push(line(['Net income', r.netIncome]));
  out.push('');
  out.push(line(['BY PROPERTY', 'Commission %', 'Rent billed', 'Rent collected', 'Bills collected', 'Via platform', 'Direct', 'Commission', 'Collection cost', 'Net commission', 'Agent fees', 'Owed to landlord', 'Rent outstanding', 'Bills in payout']));
  for (const p of r.properties) {
    out.push(line([p.name, p.commissionRatePct, p.rentBilled, p.rentCollected, p.billsCollected, p.systemCollected, p.directCollected, p.commission, p.collectionCost, p.netCommission, p.agentFees, p.owedToLandlord, p.outstandingRent, p.includeBills ? 'yes' : 'no']));
  }
  out.push('');
  out.push(line(['OTHER INCOME', 'Description', 'Property', 'Amount']));
  for (const i of r.income) out.push(line([i.source, i.description, i.propertyName, i.amount]));
  out.push('');
  out.push(line(['EXPENSES', 'Description', 'Repeats monthly', 'Amount']));
  for (const e of r.expenses) out.push(line([e.category, e.description, e.repeats ? 'yes' : 'no', e.amount]));
  return out.join('\r\n') + '\r\n';
}
