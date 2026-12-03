// SummariesService.tsx - Agent-Focused Business Summaries
import { database, type Property } from './Database';
import { accountingService, type PropertyMonthView } from './AccountingService';
import { syncCoordinator } from '../sync/SyncCoordinator';
import { sumResults } from '../accounting/rentAccounting';
import type { PlatformCostMonth } from '../accounting/platformCosts';

// ==================== TYPE INTERFACES ====================

export interface BusinessExpense {
  id: number;
  userId: number;
  companyId?: number;
  propertyId?: number;
  month: string;
  description: string;
  amount: number;
  category: 'office' | 'marketing' | 'maintenance' | 'utilities' | 'transport' | 'professional' | 'insurance' | 'software' | 'legal' | 'other';
  isRecurring: boolean;
  /** Recurring expenses repeat every month from `month` up to and including this month (open-ended when empty). */
  endsMonth?: string;
  /** Cross-device key (the integer id is per device). */
  uid?: string;
  /** True when this row is shown in a month after the one it was entered in, because it repeats monthly. */
  isInherited?: boolean;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface BusinessExpenseInput {
  propertyId?: number;
  month: string;
  description: string;
  amount: number;
  category: 'office' | 'marketing' | 'maintenance' | 'utilities' | 'transport' | 'professional' | 'insurance' | 'software' | 'legal' | 'other';
  isRecurring?: boolean;
  endsMonth?: string;
  notes?: string;
}

/** Income that does not come from managed rent. */
export const EXTERNAL_INCOME_SOURCES: Array<{ id: string; label: string }> = [
  { id: 'consulting', label: 'Consulting & advisory' },
  { id: 'sales_commission', label: 'Sales & letting commissions' },
  { id: 'own_rentals', label: 'Own rental income' },
  { id: 'valuation', label: 'Valuation & inspection fees' },
  { id: 'training', label: 'Training & courses' },
  { id: 'interest', label: 'Interest & investments' },
  { id: 'other', label: 'Other' },
];

export interface ExternalIncome {
  id: number;
  uid: string;
  userId: number;
  propertyId?: number;
  month: string;
  incomeDate?: string;
  source: string;
  description: string;
  amount: number;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ExternalIncomeInput {
  propertyId?: number;
  month: string;
  incomeDate?: string;
  source: string;
  description: string;
  amount: number;
  notes?: string;
}

// Commission Revenue Breakdown
export interface CommissionRevenue {
  propertyId: number;
  propertyName: string;
  grossRentCollected: number; // Base rent without deductions
  commissionRate: number;
  commissionAmount: number;
  occupancyRate: number;
  vacancyCount: number;
  totalUnits: number;
  occupiedUnits: number;
  averageRentPerUnit: number;
  // ---- accounting v2 (all from the accounting engine) ----
  billsCollected: number;
  rentBilled: number;
  outstandingRent: number;
  /** What the unpaid rent will earn once collected (not income yet). */
  pendingCommission: number;
  systemCollected: number;
  directCollected: number;
  /** Cost of collecting the platform payments: comes out of the commission, never out of the landlord's rent. */
  collectionCost: number;
  /** commissionAmount - collectionCost */
  netCommission: number;
  /** Agreed costs that are the agent's own fee. */
  agentFees: number;
  /** What the landlord of this property is owed for the month (the statement's bottom line). */
  owedToLandlord: number;
  includeBills: boolean;
  /** Some platform payments have not synced their exact fees, so their cost is estimated. */
  costEstimated: boolean;
}

// Other Income from Deductions/Fees
export interface OtherIncomeRevenue {
  propertyId: number;
  propertyName: string;
  amount: number;
  source: string; // e.g., "Water charges", "Power charges", "Management fees"
  description?: string;
}

// Agent Business Summary
export interface AgentBusinessSummary {
  userId: number;
  companyId?: number;
  month: string;
  propertyFilter?: number;
  
  // Revenue Streams
  totalCommissionRevenue: number;
  totalOtherIncomeRevenue: number;
  totalGrossRevenue: number;
  
  // Commission Analysis
  averageCommissionRate: number;
  totalGrossRentManaged: number;
  
  // Portfolio Stats
  totalPropertiesManaged: number;
  totalUnitsManaged: number;
  totalOccupiedUnits: number;
  totalVacantUnits: number;
  portfolioOccupancyRate: number;
  
  // Expenses
  totalBusinessExpenses: number;
  
  // Net Income
  netIncome: number;
  profitMargin: number;
  
  // KPIs
  revenuePerProperty: number;
  revenuePerUnit: number;
  expenseRatio: number;
  
  // Detailed Breakdowns
  commissionBreakdown: CommissionRevenue[];
  otherIncomeBreakdown: OtherIncomeRevenue[];
  expenseBreakdown: ExpenseBreakdown[];

  // ---- accounting v2 ----
  rentCollected: number;
  billsCollected: number;
  systemCollected: number;
  directCollected: number;
  /** Commission before the cost of collecting platform payments (= totalCommissionRevenue). */
  totalCollectionCosts: number;
  totalNetCommission: number;
  totalAgentFees: number;
  totalExternalIncome: number;
  externalIncomeBreakdown: ExternalIncome[];
  /** The app's own cost for the month: plan subscription + SMS credits (business-wide; 0 when filtered to one property). */
  platformCosts: PlatformCostMonth;
  owedToLandlords: number;
  outstandingRent: number;
  pendingCommission: number;
  /** Properties whose platform-payment costs are estimated (the exact fees have not synced yet). */
  estimatedCostProperties: number;
}

export interface ExpenseBreakdown {
  category: string;
  amount: number;
  itemCount: number;
  percentage: number;
}

// Profit & Loss Statement
export interface ProfitLossStatement {
  month: string;
  
  // Revenue (commission is shown GROSS; what it costs to collect the rent is a cost of revenue below)
  revenue: {
    commissionIncome: number;
    otherIncome: number;
    totalRevenue: number;
    /** otherIncome = agentFees + externalIncome */
    agentFees: number;
    externalIncome: number;
  };

  // Direct cost of earning the commission: transaction + platform fees on rent paid through the platform
  costOfRevenue: {
    collectionCosts: number;
  };
  
  // Operating Expenses
  operatingExpenses: {
    platformSubscription: number;
    platformSms: number;
    officeAdmin: number;
    marketing: number;
    professional: number;
    software: number;
    transport: number;
    utilities: number;
    legal: number;
    other: number;
    totalOperatingExpenses: number;
  };
  
  // Net Income
  grossProfit: number;
  netIncome: number;
  
  // Margins
  grossMargin: number;
  netMargin: number;
  
  // Key Ratios
  operatingExpenseRatio: number;
  revenueGrowthRate?: number; // If comparing to previous month
}

// Balance Sheet (Simplified for Agents)
export interface BalanceSheet {
  month: string;
  
  // Assets
  assets: {
    cashEquivalents: number; // Net income accumulated
    accountsReceivable: number; // Outstanding commissions
    totalCurrentAssets: number;
  };
  
  // Liabilities
  liabilities: {
    accountsPayable: number; // Unpaid expenses
    accruedExpenses: number;
    totalCurrentLiabilities: number;
  };
  
  // Equity
  equity: {
    retainedEarnings: number;
    currentPeriodEarnings: number;
    totalEquity: number;
  };
}

// Key Performance Indicators
export interface AgentKPIs {
  // Portfolio Management
  portfolioOccupancyRate: number;
  averageCommissionRate: number;
  propertiesUnderManagement: number;
  unitsUnderManagement: number;
  
  // Financial Performance
  monthlyRecurringRevenue: number; // MRR from commissions
  revenuePerProperty: number;
  revenuePerUnit: number;
  profitMargin: number;
  
  // Operational Efficiency
  expenseRatio: number;
  collectionRate: number;
  turnoverRate: number;
  /** Collection costs as % of commission: how much of what you earn is spent on collecting it. */
  collectionCostRatio: number;
  /** Share of collected money that came through the platform. */
  platformPaymentShare: number;
  
  // Growth Metrics
  revenueGrowthRate?: number;
  propertyGrowthRate?: number;
  unitGrowthRate?: number;
}

export interface SummaryFilters {
  month: string;
  propertyId?: number;
  /** Narrow to one office ('HO' = head office). Plan, SMS and unlinked items stay out; see generateOfficeProfitLoss. */
  officeId?: string;
}

export interface OfficeProfitLoss {
  month: string;
  rows: Array<{ officeId: string; officeName: string; pl: ProfitLossStatement }>;
  consolidated: ProfitLossStatement;
  /** Business-wide items no office owns: plan, SMS, expenses and income not linked to a property. consolidated = offices + unallocated. */
  unallocated: { revenue: number; collectionCosts: number; operatingExpenses: number; netIncome: number };
}

// ==================== AGENT SUMMARIES SERVICE ====================
// Every income figure comes from the accounting engine through accountingService (collected money, rent first, commission on
// rent only, collection costs cut from the commission). This file adds the agent's own books around it: other income,
// expenses (with recurring and cross-device sync), the plan + SMS cost, and the statements.

const EXPENSE_CATEGORIES = ['office', 'marketing', 'maintenance', 'utilities', 'transport', 'professional', 'insurance', 'software', 'legal', 'other'];
const r2 = (n: number): number => Math.round(n * 100) / 100;
const newUid = (): string =>
  (typeof crypto !== 'undefined' && 'randomUUID' in crypto) ? crypto.randomUUID().replace(/-/g, '') : `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 14)}`;

export class SummariesService {

  // ==================== EXPENSE MANAGEMENT ====================

  async addBusinessExpense(userId: number, expense: BusinessExpenseInput): Promise<BusinessExpense> {
    const company = await database.getCompanyByUserId(userId);
    if (expense.propertyId) {
      const property = await database.getPropertyById(expense.propertyId);
      if (!property || property.userId !== userId || property.isRestricted) throw new Error('Property not found or access denied');
    }
    if (!(expense.amount > 0)) throw new Error('Amount must be more than zero');
    const uid = newUid();
    const result = await database.db!.run(
      `INSERT INTO business_expenses (uid, user_id, company_id, property_id, month, description, amount, category, is_recurring, ends_month, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [uid, userId, company?.id || null, expense.propertyId || null, expense.month, expense.description, r2(expense.amount),
        expense.category, expense.isRecurring ? 1 : 0, expense.isRecurring ? expense.endsMonth || null : null, expense.notes || '']
    );
    void syncCoordinator.submit(userId, { kind: 'expense', key: uid });
    return this.getBusinessExpenseById(result.changes!.lastId!);
  }

  /** Expenses of a month. A recurring expense appears in every month from the one it starts in, until its end month. */
  async getBusinessExpenses(userId: number, filters: { month?: string; propertyId?: number; category?: string } = {}): Promise<BusinessExpense[]> {
    try {
      let query = `SELECT * FROM business_expenses WHERE user_id = ? AND COALESCE(deleted, 0) = 0`;
      const params: (string | number)[] = [userId];
      if (filters.month) {
        query += ` AND (month = ? OR (is_recurring = 1 AND month < ? AND (ends_month IS NULL OR ends_month >= ?)))`;
        params.push(filters.month, filters.month, filters.month);
      }
      if (filters.propertyId !== undefined) {
        if (filters.propertyId === null) query += ` AND property_id IS NULL`;
        else { query += ` AND property_id = ?`; params.push(filters.propertyId); }
      }
      if (filters.category) { query += ` AND category = ?`; params.push(filters.category); }
      query += ` ORDER BY month DESC, created_at DESC`;
      const result = await database.db!.query(query, params);
      return this.mapToBusinessExpenses(result.values || []).map((e) => ({ ...e, isInherited: !!filters.month && e.month !== filters.month }));
    } catch (error) {
      console.error('Error getting business expenses:', error);
      return [];
    }
  }

  async updateBusinessExpense(id: number, updates: Partial<BusinessExpenseInput>): Promise<void> {
    const fields: string[] = []; const values: Array<string | number | null> = [];
    if (updates.description !== undefined) { fields.push('description = ?'); values.push(updates.description); }
    if (updates.amount !== undefined) { if (!(updates.amount > 0)) throw new Error('Amount must be more than zero'); fields.push('amount = ?'); values.push(r2(updates.amount)); }
    if (updates.category !== undefined) { fields.push('category = ?'); values.push(updates.category); }
    if (updates.isRecurring !== undefined) { fields.push('is_recurring = ?'); values.push(updates.isRecurring ? 1 : 0); if (!updates.isRecurring) { fields.push('ends_month = ?'); values.push(null); } }
    if (updates.endsMonth !== undefined) { fields.push('ends_month = ?'); values.push(updates.endsMonth || null); }
    if (updates.notes !== undefined) { fields.push('notes = ?'); values.push(updates.notes); }
    if (fields.length === 0) return;
    fields.push('updated_at = CURRENT_TIMESTAMP'); values.push(id);
    await database.db!.run(`UPDATE business_expenses SET ${fields.join(', ')} WHERE id = ?`, values);
    await this.submitExpense(id);
  }

  /** Stop a recurring expense after `endsMonth` without touching the months before it. */
  async stopRecurringExpense(id: number, endsMonth: string): Promise<void> {
    await this.updateBusinessExpense(id, { endsMonth });
  }

  /** A delete is a tombstone, so it reaches the other devices instead of the row coming back from the cloud. */
  async deleteBusinessExpense(id: number): Promise<void> {
    await database.db!.run('UPDATE business_expenses SET deleted = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [id]);
    await this.submitExpense(id);
  }

  private async submitExpense(id: number): Promise<void> {
    const r = await database.db!.query('SELECT uid, user_id FROM business_expenses WHERE id = ?', [id]);
    const row: any = r.values?.[0];
    if (row?.uid) void syncCoordinator.submit(Number(row.user_id), { kind: 'expense', key: String(row.uid) });
  }

  // ==================== EXTERNAL (NON-RENT) INCOME ====================

  async addExternalIncome(userId: number, input: ExternalIncomeInput): Promise<ExternalIncome> {
    if (!(input.amount > 0)) throw new Error('Amount must be more than zero');
    if (!/^\d{4}-\d{2}$/.test(input.month)) throw new Error('Month must look like 2026-11');
    if (!input.description.trim()) throw new Error('Please describe the income');
    if (input.propertyId) {
      const property = await database.getPropertyById(input.propertyId);
      if (!property || property.userId !== userId || property.isRestricted) throw new Error('Property not found or access denied');
    }
    const uid = newUid();
    const result = await database.db!.run(
      `INSERT INTO external_incomes (uid, user_id, property_id, month, income_date, source, description, amount, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [uid, userId, input.propertyId || null, input.month, input.incomeDate || null, input.source || 'other', input.description.trim(), r2(input.amount), input.notes || '']
    );
    void syncCoordinator.submit(userId, { kind: 'income', key: uid });
    const rows = await database.db!.query('SELECT * FROM external_incomes WHERE id = ?', [result.changes!.lastId!]);
    return this.mapToExternalIncome(rows.values![0]);
  }

  async getExternalIncomes(userId: number, filters: { month?: string; propertyId?: number } = {}): Promise<ExternalIncome[]> {
    let query = 'SELECT * FROM external_incomes WHERE user_id = ? AND COALESCE(deleted, 0) = 0';
    const params: Array<string | number> = [userId];
    if (filters.month) { query += ' AND month = ?'; params.push(filters.month); }
    if (filters.propertyId) { query += ' AND property_id = ?'; params.push(filters.propertyId); }
    query += ' ORDER BY month DESC, income_date DESC, id DESC';
    const result = await database.db!.query(query, params);
    return (result.values || []).map((r: any) => this.mapToExternalIncome(r));
  }

  async updateExternalIncome(id: number, updates: Partial<ExternalIncomeInput>): Promise<void> {
    const fields: string[] = []; const values: Array<string | number | null> = [];
    if (updates.source !== undefined) { fields.push('source = ?'); values.push(updates.source); }
    if (updates.description !== undefined) { fields.push('description = ?'); values.push(updates.description.trim()); }
    if (updates.amount !== undefined) { if (!(updates.amount > 0)) throw new Error('Amount must be more than zero'); fields.push('amount = ?'); values.push(r2(updates.amount)); }
    if (updates.month !== undefined) { fields.push('month = ?'); values.push(updates.month); }
    if (updates.incomeDate !== undefined) { fields.push('income_date = ?'); values.push(updates.incomeDate || null); }
    if (updates.propertyId !== undefined) { fields.push('property_id = ?'); values.push(updates.propertyId || null); }
    if (updates.notes !== undefined) { fields.push('notes = ?'); values.push(updates.notes); }
    if (fields.length === 0) return;
    fields.push('updated_at = CURRENT_TIMESTAMP'); values.push(id);
    await database.db!.run(`UPDATE external_incomes SET ${fields.join(', ')} WHERE id = ?`, values);
    await this.submitIncome(id);
  }

  async deleteExternalIncome(id: number): Promise<void> {
    await database.db!.run('UPDATE external_incomes SET deleted = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [id]);
    await this.submitIncome(id);
  }

  private async submitIncome(id: number): Promise<void> {
    const r = await database.db!.query('SELECT uid, user_id FROM external_incomes WHERE id = ?', [id]);
    const row: any = r.values?.[0];
    if (row?.uid) void syncCoordinator.submit(Number(row.user_id), { kind: 'income', key: String(row.uid) });
  }

  // ==================== AGENT BUSINESS SUMMARY ====================

  private async propertiesFor(userId: number, filters: SummaryFilters): Promise<Property[]> {
    const inOffice = (p: Property) => !filters.officeId || (p.officeId ?? 'HO') === filters.officeId;
    if (filters.propertyId) {
      const property = await database.getPropertyById(filters.propertyId);
      return property && property.userId === userId && !property.isRestricted && inOffice(property) ? [property] : [];
    }
    return (await database.getProperties(userId)).filter((p) => !p.isRestricted && inOffice(p));
  }

  async generateAgentSummary(userId: number, filters: SummaryFilters): Promise<AgentBusinessSummary> {
    const company = await database.getCompanyByUserId(userId);
    const properties = await this.propertiesFor(userId, filters);
    if (properties.length === 0) return this.getEmptyAgentSummary(userId, company?.id, filters);

    const views: PropertyMonthView[] = [];
    for (const p of properties) { const v = await accountingService.getPropertyMonth(p.id, filters.month); if (v) views.push(v); }
    const totals = sumResults(views);

    const commissionBreakdown = await this.generateCommissionBreakdown(properties, views);

    const officeProps = filters.officeId ? new Set(properties.map((p) => p.id)) : null;
    const inScope = (x: { propertyId?: number }) => !officeProps || (x.propertyId != null && officeProps.has(x.propertyId));
    const businessExpenses = (await this.getBusinessExpenses(userId, { month: filters.month, propertyId: filters.propertyId })).filter(inScope);
    const externalIncomes = (await this.getExternalIncomes(userId, { month: filters.month, propertyId: filters.propertyId })).filter(inScope);
    // The plan and SMS are costs of the whole business: they are left out when the report is narrowed to one property or office.
    const platformCosts: PlatformCostMonth = filters.propertyId || filters.officeId
      ? { subscription: 0, sms: 0, total: 0, items: [] }
      : await accountingService.getPlatformCostForMonth(userId, filters.month);

    const otherIncomeBreakdown: OtherIncomeRevenue[] = [];
    for (const v of views) {
      if (v.agent.agentFees > 0) otherIncomeBreakdown.push({ propertyId: v.propertyId, propertyName: v.propertyName, amount: v.agent.agentFees, source: 'Agency fees', description: 'Agreed fees and agency charges collected' });
    }
    for (const e of externalIncomes) {
      const prop = e.propertyId ? properties.find((p) => p.id === e.propertyId) : undefined;
      const label = EXTERNAL_INCOME_SOURCES.find((s) => s.id === e.source)?.label ?? e.source;
      otherIncomeBreakdown.push({ propertyId: e.propertyId ?? 0, propertyName: prop?.name ?? 'Business (not property-linked)', amount: e.amount, source: label, description: e.description });
    }

    const expenseBreakdown = this.generateExpenseBreakdown(businessExpenses, platformCosts);

    const totalCommissionRevenue = r2(totals.commission);
    const totalExternalIncome = r2(externalIncomes.reduce((s, e) => s + e.amount, 0));
    const totalAgentFees = r2(totals.agentFees);
    const totalOtherIncomeRevenue = r2(totalAgentFees + totalExternalIncome);
    const totalGrossRevenue = r2(totalCommissionRevenue + totalOtherIncomeRevenue);
    const totalCollectionCosts = r2(totals.collectionCost);
    const totalBusinessExpenses = r2(businessExpenses.reduce((s, e) => s + e.amount, 0) + platformCosts.total);
    const netIncome = r2(totalGrossRevenue - totalCollectionCosts - totalBusinessExpenses);

    const totalUnitsManaged = commissionBreakdown.reduce((s, i) => s + i.totalUnits, 0);
    const totalOccupiedUnits = commissionBreakdown.reduce((s, i) => s + i.occupiedUnits, 0);
    const averageCommissionRate = commissionBreakdown.length > 0 ? commissionBreakdown.reduce((s, i) => s + i.commissionRate, 0) / commissionBreakdown.length : 0;

    return {
      userId, companyId: company?.id, month: filters.month, propertyFilter: filters.propertyId,
      totalCommissionRevenue, totalOtherIncomeRevenue, totalGrossRevenue,
      averageCommissionRate, totalGrossRentManaged: r2(totals.rentCollected),
      totalPropertiesManaged: properties.length, totalUnitsManaged, totalOccupiedUnits,
      totalVacantUnits: totalUnitsManaged - totalOccupiedUnits,
      portfolioOccupancyRate: totalUnitsManaged > 0 ? (totalOccupiedUnits / totalUnitsManaged) * 100 : 0,
      totalBusinessExpenses, netIncome,
      profitMargin: totalGrossRevenue > 0 ? (netIncome / totalGrossRevenue) * 100 : 0,
      revenuePerProperty: totalGrossRevenue / properties.length,
      revenuePerUnit: totalUnitsManaged > 0 ? totalGrossRevenue / totalUnitsManaged : 0,
      expenseRatio: totalGrossRevenue > 0 ? ((totalBusinessExpenses + totalCollectionCosts) / totalGrossRevenue) * 100 : 0,
      commissionBreakdown, otherIncomeBreakdown, expenseBreakdown,
      rentCollected: r2(totals.rentCollected), billsCollected: r2(totals.billsCollected),
      systemCollected: r2(totals.systemCollected), directCollected: r2(totals.directCollected),
      totalCollectionCosts, totalNetCommission: r2(totals.netCommission), totalAgentFees, totalExternalIncome,
      externalIncomeBreakdown: externalIncomes, platformCosts,
      owedToLandlords: r2(totals.owedToLandlords), outstandingRent: r2(totals.outstandingRent), pendingCommission: r2(totals.pendingCommission),
      estimatedCostProperties: views.filter((v) => v.totals.estimatedCostPayments > 0).length,
    };
  }

  // ==================== FINANCIAL STATEMENTS ====================

  async generateProfitLossStatement(userId: number, filters: SummaryFilters): Promise<ProfitLossStatement> {
    const summary = await this.generateAgentSummary(userId, filters);
    const officeProps = filters.officeId ? new Set((await this.propertiesFor(userId, filters)).map((p) => p.id)) : null;
    const expenses = (await this.getBusinessExpenses(userId, { month: filters.month, propertyId: filters.propertyId }))
      .filter((e) => !officeProps || (e.propertyId != null && officeProps.has(e.propertyId)));
    const by = expenses.reduce((acc, e) => { acc[e.category] = (acc[e.category] || 0) + e.amount; return acc; }, {} as Record<string, number>);

    const revenue = {
      commissionIncome: summary.totalCommissionRevenue, otherIncome: summary.totalOtherIncomeRevenue, totalRevenue: summary.totalGrossRevenue,
      agentFees: summary.totalAgentFees, externalIncome: summary.totalExternalIncome,
    };
    const operatingExpenses = {
      platformSubscription: summary.platformCosts.subscription, platformSms: summary.platformCosts.sms,
      officeAdmin: by.office || 0, marketing: by.marketing || 0, professional: by.professional || 0, software: by.software || 0,
      transport: by.transport || 0, utilities: by.utilities || 0, legal: by.legal || 0,
      other: (by.maintenance || 0) + (by.insurance || 0) + (by.other || 0),
      totalOperatingExpenses: summary.totalBusinessExpenses,
    };
    const grossProfit = r2(revenue.totalRevenue - summary.totalCollectionCosts);
    const t = revenue.totalRevenue;
    return {
      month: filters.month, revenue, costOfRevenue: { collectionCosts: summary.totalCollectionCosts }, operatingExpenses,
      grossProfit, netIncome: summary.netIncome,
      grossMargin: t > 0 ? (grossProfit / t) * 100 : 0, netMargin: t > 0 ? (summary.netIncome / t) * 100 : 0,
      operatingExpenseRatio: t > 0 ? (operatingExpenses.totalOperatingExpenses / t) * 100 : 0,
    };
  }

  /** One P&L per office plus the business-wide remainder, so the offices and the remainder add up to the consolidated statement. */
  async generateOfficeProfitLoss(userId: number, month: string, offices: Array<{ id: string; name: string }>): Promise<OfficeProfitLoss> {
    const consolidated = await this.generateProfitLossStatement(userId, { month });
    const rows: OfficeProfitLoss['rows'] = [];
    for (const o of offices) rows.push({ officeId: o.id, officeName: o.name, pl: await this.generateProfitLossStatement(userId, { month, officeId: o.id }) });
    const rest = (total: number, f: (p: ProfitLossStatement) => number) => r2(total - rows.reduce((s, r) => s + f(r.pl), 0));
    return {
      month, rows, consolidated,
      unallocated: {
        revenue: rest(consolidated.revenue.totalRevenue, (p) => p.revenue.totalRevenue),
        collectionCosts: rest(consolidated.costOfRevenue.collectionCosts, (p) => p.costOfRevenue.collectionCosts),
        operatingExpenses: rest(consolidated.operatingExpenses.totalOperatingExpenses, (p) => p.operatingExpenses.totalOperatingExpenses),
        netIncome: rest(consolidated.netIncome, (p) => p.netIncome),
      },
    };
  }

  /**
   * A balancing statement without invented numbers. Equity is the net income earned up to the month; the commission still to
   * collect is the receivable; cash is what is left to make assets equal liabilities + equity (so it is an estimate, and says so).
   * Money held for landlords is not the agent's: it is shown on the Settlement card, not here.
   */
  async generateBalanceSheet(userId: number, filters: SummaryFilters): Promise<BalanceSheet> {
    const summary = await this.generateAgentSummary(userId, filters);
    const prior = await this.cumulativeNetIncomeBefore(userId, filters);
    const accountsReceivable = summary.pendingCommission;
    const accountsPayable = 0;
    const currentPeriodEarnings = summary.netIncome;
    const retainedEarnings = r2(prior);
    const totalEquity = r2(retainedEarnings + currentPeriodEarnings);
    const cashEquivalents = r2(totalEquity + accountsPayable - accountsReceivable);
    return {
      month: filters.month,
      assets: { cashEquivalents, accountsReceivable, totalCurrentAssets: r2(cashEquivalents + accountsReceivable) },
      liabilities: { accountsPayable, accruedExpenses: 0, totalCurrentLiabilities: accountsPayable },
      equity: { retainedEarnings, currentPeriodEarnings, totalEquity },
    };
  }

  private async cumulativeNetIncomeBefore(userId: number, filters: SummaryFilters): Promise<number> {
    const first = await database.db!.query(
      `SELECT MIN((CASE WHEN i.billing_month LIKE 'ONCE-%' THEN substr(COALESCE(i.due_date, i.created_at), 1, 7) ELSE i.billing_month END)) AS m FROM invoices i JOIN properties p ON p.id = i.property_id WHERE p.user_id = ?`, [userId]);
    const start: string | undefined = first.values?.[0]?.m;
    if (!start || start >= filters.month) return 0;
    let total = 0; let month = start;
    for (let guard = 0; guard < 60 && month < filters.month; guard++) {
      total += (await this.generateAgentSummary(userId, { month, propertyId: filters.propertyId })).netIncome;
      month = this.addMonths(month, 1);
    }
    return total;
  }

  private addMonths(month: string, n: number): string {
    const [y, m] = month.split('-').map(Number);
    const d = new Date(Date.UTC(y, m - 1 + n, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  }

  async generateKPIs(userId: number, filters: SummaryFilters): Promise<AgentKPIs> {
    const summary = await this.generateAgentSummary(userId, filters);
    const rentBilled = summary.commissionBreakdown.reduce((s, c) => s + c.rentBilled, 0);
    const collectionRate = rentBilled > 0 ? Math.min(100, (summary.rentCollected / rentBilled) * 100) : 0;
    const collected = summary.systemCollected + summary.directCollected;
    return {
      portfolioOccupancyRate: summary.portfolioOccupancyRate, averageCommissionRate: summary.averageCommissionRate,
      propertiesUnderManagement: summary.totalPropertiesManaged, unitsUnderManagement: summary.totalUnitsManaged,
      monthlyRecurringRevenue: summary.totalCommissionRevenue, revenuePerProperty: summary.revenuePerProperty, revenuePerUnit: summary.revenuePerUnit,
      profitMargin: summary.profitMargin, expenseRatio: summary.expenseRatio, collectionRate, turnoverRate: 0,
      collectionCostRatio: summary.totalCommissionRevenue > 0 ? (summary.totalCollectionCosts / summary.totalCommissionRevenue) * 100 : 0,
      platformPaymentShare: collected > 0 ? (summary.systemCollected / collected) * 100 : 0,
    };
  }

  // ==================== RANGES (quarter, year to date, custom) ====================

  /** The same statements added up over a range of months, for annual and tax reporting. */
  async generateRangeSummary(userId: number, fromMonth: string, toMonth: string, propertyId?: number): Promise<{
    fromMonth: string; toMonth: string; months: AgentBusinessSummary[];
    totals: { commission: number; collectionCosts: number; netCommission: number; agentFees: number; externalIncome: number; platformCosts: number; operatingExpenses: number; revenue: number; netIncome: number; rentCollected: number; billsCollected: number; owedToLandlords: number };
  }> {
    const months: AgentBusinessSummary[] = [];
    for (let m = fromMonth, guard = 0; m <= toMonth && guard < 60; m = this.addMonths(m, 1), guard++) months.push(await this.generateAgentSummary(userId, { month: m, propertyId }));
    const sum = (pick: (s: AgentBusinessSummary) => number): number => r2(months.reduce((a, s) => a + pick(s), 0));
    return {
      fromMonth, toMonth, months,
      totals: {
        commission: sum((s) => s.totalCommissionRevenue), collectionCosts: sum((s) => s.totalCollectionCosts), netCommission: sum((s) => s.totalNetCommission),
        agentFees: sum((s) => s.totalAgentFees), externalIncome: sum((s) => s.totalExternalIncome), platformCosts: sum((s) => s.platformCosts.total),
        operatingExpenses: sum((s) => s.totalBusinessExpenses), revenue: sum((s) => s.totalGrossRevenue), netIncome: sum((s) => s.netIncome),
        rentCollected: sum((s) => s.rentCollected), billsCollected: sum((s) => s.billsCollected), owedToLandlords: sum((s) => s.owedToLandlords),
      },
    };
  }

  // ==================== PRIVATE HELPER METHODS ====================

  private async generateCommissionBreakdown(properties: Property[], views: PropertyMonthView[]): Promise<CommissionRevenue[]> {
    const breakdown: CommissionRevenue[] = [];
    for (const property of properties) {
      const v = views.find((x) => x.propertyId === property.id);
      const unitRows = await database.db!.query('SELECT COUNT(*) AS n FROM units WHERE property_id = ?', [property.id]);
      const totalUnits = Math.max(Number(unitRows.values?.[0]?.n) || 0, property.maxUnits || 0);
      const occupiedUnits = v ? v.invoices.length : 0;
      const rentCollected = v?.totals.rentCollected ?? 0;
      breakdown.push({
        propertyId: property.id, propertyName: property.name,
        grossRentCollected: rentCollected, commissionRate: property.agentCommissionRate, commissionAmount: v?.agent.commission ?? 0,
        occupancyRate: totalUnits > 0 ? (occupiedUnits / totalUnits) * 100 : 0, vacancyCount: Math.max(0, totalUnits - occupiedUnits), totalUnits, occupiedUnits,
        averageRentPerUnit: occupiedUnits > 0 ? rentCollected / occupiedUnits : 0,
        billsCollected: v?.totals.billsCollected ?? 0, rentBilled: v?.totals.rentBilled ?? 0, outstandingRent: v?.totals.outstandingRent ?? 0,
        pendingCommission: v?.commission.pendingOnOutstanding ?? 0, systemCollected: v?.totals.systemCollected ?? 0, directCollected: v?.totals.directCollected ?? 0,
        collectionCost: v?.agent.collectionCost ?? 0, netCommission: v?.agent.netCommission ?? 0, agentFees: v?.agent.agentFees ?? 0,
        owedToLandlord: v?.statement.netPayable ?? 0, includeBills: v?.includeBills ?? true, costEstimated: (v?.totals.estimatedCostPayments ?? 0) > 0,
      });
    }
    return breakdown;
  }

  private generateExpenseBreakdown(businessExpenses: BusinessExpense[], platform: PlatformCostMonth): ExpenseBreakdown[] {
    const total = businessExpenses.reduce((s, e) => s + e.amount, 0) + platform.total;
    if (total === 0) return [];
    const map = new Map<string, { amount: number; count: number }>();
    for (const e of businessExpenses) { const x = map.get(e.category) || { amount: 0, count: 0 }; map.set(e.category, { amount: x.amount + e.amount, count: x.count + 1 }); }
    if (platform.subscription > 0) map.set('plot_yangu_plan', { amount: platform.subscription, count: 1 });
    if (platform.sms > 0) map.set('sms_credits', { amount: platform.sms, count: platform.items.filter((i) => i.kind === 'sms').length });
    return Array.from(map.entries()).map(([category, d]) => ({ category, amount: r2(d.amount), itemCount: d.count, percentage: (d.amount / total) * 100 }));
  }

  private getEmptyAgentSummary(userId: number, companyId?: number, filters?: SummaryFilters): AgentBusinessSummary {
    return {
      userId, companyId, month: filters?.month || '', propertyFilter: filters?.propertyId,
      totalCommissionRevenue: 0, totalOtherIncomeRevenue: 0, totalGrossRevenue: 0, averageCommissionRate: 0, totalGrossRentManaged: 0,
      totalPropertiesManaged: 0, totalUnitsManaged: 0, totalOccupiedUnits: 0, totalVacantUnits: 0, portfolioOccupancyRate: 0,
      totalBusinessExpenses: 0, netIncome: 0, profitMargin: 0, revenuePerProperty: 0, revenuePerUnit: 0, expenseRatio: 0,
      commissionBreakdown: [], otherIncomeBreakdown: [], expenseBreakdown: [],
      rentCollected: 0, billsCollected: 0, systemCollected: 0, directCollected: 0, totalCollectionCosts: 0, totalNetCommission: 0,
      totalAgentFees: 0, totalExternalIncome: 0, externalIncomeBreakdown: [], platformCosts: { subscription: 0, sms: 0, total: 0, items: [] },
      owedToLandlords: 0, outstandingRent: 0, pendingCommission: 0, estimatedCostProperties: 0,
    };
  }

  // ==================== UTILITY METHODS ====================

  async getExpenseCategories(): Promise<string[]> { return [...EXPENSE_CATEGORIES]; }

  /** Months that have any invoices, expenses or income: the choices for the report month picker. */
  async getActiveMonths(userId: number, limit = 36): Promise<string[]> {
    const r = await database.db!.query(
      `SELECT m FROM (
         SELECT i.billing_month AS m FROM invoices i JOIN properties p ON p.id = i.property_id WHERE p.user_id = ?
         UNION SELECT month FROM business_expenses WHERE user_id = ? AND COALESCE(deleted, 0) = 0
         UNION SELECT month FROM external_incomes WHERE user_id = ? AND COALESCE(deleted, 0) = 0
       ) ORDER BY m DESC LIMIT ?`, [userId, userId, userId, limit]);
    return (r.values || []).map((x: any) => String(x.m));
  }

  async getMonthlyTrends(userId: number, months: number = 12): Promise<Array<{
    month: string; commissionRevenue: number; otherIncome: number; totalRevenue: number; expenses: number; netIncome: number; profitMargin: number; occupancyRate: number;
    collectionCosts: number; netCommission: number;
  }>> {
    const trends = [];
    const now = new Date();
    for (let i = 0; i < months; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      try {
        const s = await this.generateAgentSummary(userId, { month });
        trends.push({ month, commissionRevenue: s.totalCommissionRevenue, otherIncome: s.totalOtherIncomeRevenue, totalRevenue: s.totalGrossRevenue,
          expenses: s.totalBusinessExpenses + s.totalCollectionCosts, netIncome: s.netIncome, profitMargin: s.profitMargin, occupancyRate: s.portfolioOccupancyRate,
          collectionCosts: s.totalCollectionCosts, netCommission: s.totalNetCommission });
      } catch (error) {
        console.error(`Error getting trend data for ${month}:`, error);
        trends.push({ month, commissionRevenue: 0, otherIncome: 0, totalRevenue: 0, expenses: 0, netIncome: 0, profitMargin: 0, occupancyRate: 0, collectionCosts: 0, netCommission: 0 });
      }
    }
    return trends.reverse();
  }

  // ==================== PRIVATE MAPPING METHODS ====================

  private async getBusinessExpenseById(id: number): Promise<BusinessExpense> {
    const result = await database.db!.query('SELECT * FROM business_expenses WHERE id = ?', [id]);
    if (result.values && result.values.length > 0) return this.mapToBusinessExpense(result.values[0]);
    throw new Error('Business expense not found');
  }

  private mapToBusinessExpense(row: any): BusinessExpense {
    return {
      id: row.id, userId: row.user_id, companyId: row.company_id, propertyId: row.property_id, month: row.month,
      description: row.description, amount: row.amount, category: row.category, isRecurring: Boolean(row.is_recurring),
      endsMonth: row.ends_month || undefined, uid: row.uid || undefined, notes: row.notes, createdAt: row.created_at, updatedAt: row.updated_at,
    };
  }

  private mapToBusinessExpenses(rows: any[]): BusinessExpense[] { return rows.map((r) => this.mapToBusinessExpense(r)); }

  private mapToExternalIncome(row: any): ExternalIncome {
    return {
      id: row.id, uid: row.uid, userId: row.user_id, propertyId: row.property_id ?? undefined, month: row.month, incomeDate: row.income_date ?? undefined,
      source: row.source, description: row.description, amount: row.amount, notes: row.notes ?? undefined, createdAt: row.created_at, updatedAt: row.updated_at,
    };
  }
}

export const summariesService = new SummariesService();
