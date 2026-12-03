// ReportsDatabase.tsx - Professional Transcripts and Rent Record Sheets Manager
import { database, type Property } from './Database';
import { syncCoordinator } from '../sync/SyncCoordinator';
import { accountingService, type PropertyMonthView } from './AccountingService';

// ==================== TYPE INTERFACES ====================

export interface TranscriptItem {
  id: number;
  transcriptId: number; // Keep for backward compatibility - will be 0 for dynamic
  description: string;
  amount: number;
  type: 'rent' | 'water' | 'power' | 'deductible' | 'expense' | 'custom';
  category?: string;
  isDeductible: boolean; // If true, reduces landlord payment
  sortOrder: number;
  /** 'auto' lines (rent, bills, commission) are rebuilt from the invoices; 'manual' lines are the agent's own. */
  source?: 'auto' | 'manual';
  /** For a manual deduction: true = the agent's own fee (agent income), false = paid to a third party for the landlord. */
  retainedByAgent?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MonthlyTranscript {
  id: number;
  propertyId: number;
  billingMonth: string; // YYYY-MM format
  landlordName: string;
  landlordContact?: string;
  agentCommissionRate: number;
  grossRentCollected: number;
  totalWaterCharges: number;
  totalPowerCharges: number;
  totalOtherCharges: number;
  totalDeductibles: number; // Agent expenses, maintenance, etc.
  agentCommission: number;
  netAmountToLandlord: number;
  status: 'draft' | 'finalized' | 'sent' | 'acknowledged';
  notes?: string;
  generatedBy: number; // User ID of agent/PMC
  sentDate?: string;
  acknowledgedDate?: string;
  createdAt: string;
  updatedAt: string;
  // ---- accounting v2: everything below comes from src/services/accounting ----
  /** false for a virtual row (a month with invoices but no transcript generated yet); id is then 0 */
  isGenerated?: boolean;
  includeBills?: boolean;
  rentCollected?: number;
  billsCollected?: number;
  systemCollected?: number;
  directCollected?: number;
  /** The agent's cost of collecting platform payments. Private to the agent: never shown to or sent to the landlord. */
  collectionCost?: number;
  netCommission?: number;
  agentFees?: number;
  outstandingRent?: number;
  accountingVersion?: number;
  finalizedAt?: string;
}

export interface RentRecordSheet {
  id: number;
  propertyId: number;
  billingMonth: string; // YYYY-MM format
  totalUnits: number;
  occupiedUnits: number;
  totalRentExpected: number;
  totalRentCollected: number;
  totalArrears: number;
  collectionRate: number; // Percentage
  status: 'current' | 'archived';
  generatedBy: number; // User ID
  createdAt: string;
  updatedAt: string;
}

export interface RentRecordEntry {
  id: number;
  recordSheetId: number;
  tenantId: number;
  tenantName: string;
  unitNumber: string;
  rentAmount: number;
  waterCharges: number;
  powerCharges: number;
  otherCharges: number;
  totalDue: number;
  amountPaid: number;
  balance: number;
  paymentStatus: 'paid' | 'partial' | 'unpaid' | 'overpaid';
  paymentDate?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

// Input interfaces
// export interface TranscriptItemInput {
//   description: string;
//   amount: number;
//   type: 'rent' | 'water' | 'power' | 'deductible' | 'custom';
//   category?: string;
//   isDeductible: boolean;
//   sortOrder?: number;
//   billingMonth: string;
// }
export interface TranscriptItemInput {
  description: string;
  amount: number;
  type: "rent" | "water" | "power" | "deductible" | "expense" | "custom";
  category?: string;
  isDeductible: boolean;
  /** Deductions only: the agent's own fee (true) or a cost passed on to a third party (false/undefined). */
  retainedByAgent?: boolean;
  sortOrder?: number;
  billingMonth: string;
}

export interface MonthlyTranscriptInput {
  propertyId: number;
  billingMonth: string;
  landlordName: string;
  landlordContact?: string;
  notes?: string;
  /** The agent's complete set of manual lines (replaces the stored ones). Omit to keep them. */
  customItems?: TranscriptItemInput[];
  /** Add the bills collected to what the landlord receives. Omit to keep the saved choice. */
  includeBills?: boolean;
}

export interface ManualItemInput {
  description: string;
  amount: number;
  isDeductible: boolean;
  retainedByAgent?: boolean;
  category?: string;
}

export interface GenerateTranscriptOptions {
  includeBills?: boolean;
  landlordName?: string;
  landlordContact?: string;
  notes?: string;
  manualItems?: ManualItemInput[];
  /** Rebuild even though it is finalized/sent (used by re-open only). */
  force?: boolean;
}

export interface BulkTranscriptResult {
  generated: number;
  skippedLocked: number;
  noInvoices: number;
  failed: number;
  totalPayable: number;
  results: Array<{ propertyId: number; name: string; outcome: 'generated' | 'locked' | 'no_invoices' | 'failed'; netPayable?: number; error?: string }>;
}

// Extended interfaces with related data| 'expense' 
export interface TranscriptWithDetails extends MonthlyTranscript {
  property: Property;
  items: TranscriptItem[];
  /** The live accounting of the month (what is true now), beside the stored statement. */
  accounting?: PropertyMonthView;
  /** The stored statement no longer matches what was collected (a payment arrived, or the bills choice changed). */
  isStale?: boolean;
  tenantSummary: {
    totalTenants: number;
    activeTenants: number;
    paidInvoices: number;
    unpaidInvoices: number;
  };
}

export interface RentRecordWithDetails extends RentRecordSheet {
  property: Property;
  entries: RentRecordEntry[];
  summary: {
    onTimePayments: number;
    latePayments: number;
    defaulters: number;
    averageCollectionDays: number;
  };
}

// Report generation options
export interface ReportGenerationOptions {
  includeTenantDetails: boolean;
  includePaymentHistory: boolean;
  includeArrearsBreakdown: boolean;
  customBranding?: {
    companyName: string;
    logo?: string;
    contactInfo: string;
  };
  reportPeriod?: {
    startMonth: string;
    endMonth: string;
  };
}

// ==================== REPORTS DATABASE MANAGER ====================

export class ReportsDatabase {

  // ==================== TRANSCRIPT CORE (accounting v2) ====================
  // A transcript is the statement a landlord receives for one property-month. It is keyed by (property, month) — never by a
  // positional id — and every number in it comes from the accounting engine (src/services/accounting), through
  // accountingService. Lines are of two kinds:
  //   source 'auto'   — rent, bills, commission: rebuilt from the invoices on every generation, never edited by hand;
  //   source 'manual' — the agent's own agreed costs and credits: stored, never touched by regeneration.
  // A draft is regenerated freely. Once finalized or sent it is a frozen record of what the landlord was told; new payments
  // after that are reported as `isStale` and only change it if the agent re-opens it.

  private static readonly SORT = { rent: 10, water: 20, power: 30, other: 40, credit: 100, commission: 500, agreed: 600 };

  private async getTranscriptRow(propertyId: number, billingMonth: string): Promise<MonthlyTranscript | null> {
    return this.getSummaryTranscript(propertyId, billingMonth);
  }

  /** The transcript of a month, with its stored lines and the live accounting beside it. Null when none was generated yet. */
  async getTranscriptForMonth(propertyId: number, billingMonth: string): Promise<TranscriptWithDetails | null> {
    const row = await this.getTranscriptRow(propertyId, billingMonth);
    if (!row) return null;
    const property = await database.getPropertyById(propertyId);
    if (!property) return null;
    const live = await accountingService.getPropertyMonth(propertyId, billingMonth);
    if (!live) return null;
    const items = await this.getTranscriptItemsByMonth(propertyId, billingMonth);
    const cents = (n: number | undefined) => Math.round((n || 0) * 100);
    // A transcript sent before accounting v2 is a historical record made under the old rules: it is left alone, not flagged.
    // A legacy DRAFT is flagged so one click rebuilds it under the new rules.
    const legacy = (row.accountingVersion ?? 1) < 2;
    const isStale = legacy
      ? row.status === 'draft'
      : cents(row.netAmountToLandlord) !== cents(live.statement.netPayable) ||
        cents(row.rentCollected) !== cents(live.totals.rentCollected) ||
        cents(row.collectionCost) !== cents(live.agent.collectionCost) ||
        Boolean(row.includeBills) !== live.includeBills;
    return {
      ...row, property, items, isGenerated: true, accounting: live, isStale,
      tenantSummary: this.tenantSummaryOf(live),
    };
  }

  private tenantSummaryOf(view: PropertyMonthView) {
    return {
      totalTenants: view.invoices.length,
      activeTenants: view.invoices.filter((i) => i.paid > 0).length,
      paidInvoices: view.invoices.filter((i) => i.status === 'paid').length,
      unpaidInvoices: view.invoices.filter((i) => i.status !== 'paid').length,
    };
  }

  /**
   * Build (or rebuild) the transcript of one property-month. This is the ONE-CLICK path: with no options it uses the saved
   * settings (bills on/off, the agent's manual lines, landlord name) and just recomputes from what was collected.
   * Pass `manualItems` to replace the agent's own lines, `includeBills` to change the bills choice.
   */
  async generateTranscript(propertyId: number, billingMonth: string, userId: number, opts: GenerateTranscriptOptions = {}): Promise<TranscriptWithDetails> {
    const property = await database.getPropertyById(propertyId);
    if (!property) throw new Error('Property not found');
    if (property.isRestricted) throw new Error('Cannot generate a transcript for a restricted property');

    const existing = await this.getTranscriptRow(propertyId, billingMonth);
    if (existing && existing.status !== 'draft' && !opts.force) {
      throw new Error(`This transcript is ${existing.status}. Re-open it to change it.`);
    }

    if (opts.manualItems) await this.replaceManualItems(propertyId, billingMonth, opts.manualItems);

    const includeBills = opts.includeBills ?? (existing ? Boolean(existing.includeBills) : await this.propertyIncludeBillsDefault(propertyId));
    const view = await accountingService.getPropertyMonth(propertyId, billingMonth, { includeBills });
    if (!view) throw new Error('Property not found');

    await this.writeAutoLines(propertyId, billingMonth, view);
    await this.writeTranscriptRow(propertyId, billingMonth, userId, view, {
      landlordName: opts.landlordName ?? existing?.landlordName ?? 'Property Owner',
      landlordContact: opts.landlordContact ?? existing?.landlordContact ?? '',
      notes: opts.notes ?? existing?.notes ?? '',
    });
    this.pushTranscriptLive(property.userId, propertyId, billingMonth);

    const saved = await this.getTranscriptForMonth(propertyId, billingMonth);
    if (!saved) throw new Error('Transcript could not be saved');
    return saved;
  }

  /** Compatibility entry point used by the editor: `customItems` are the agent's complete set of manual lines. */
  async generateMonthlyTranscript(input: MonthlyTranscriptInput, userId: number): Promise<TranscriptWithDetails> {
    return this.generateTranscript(input.propertyId, input.billingMonth, userId, {
      landlordName: input.landlordName,
      landlordContact: input.landlordContact,
      notes: input.notes,
      includeBills: input.includeBills,
      manualItems: input.customItems?.map((i) => ({
        description: i.description, amount: i.amount, isDeductible: i.isDeductible, retainedByAgent: i.retainedByAgent, category: i.category,
      })),
    });
  }

  /** One click for the whole portfolio: every property with invoices that month and a draft (or no) transcript. */
  async generateAllForMonth(userId: number, billingMonth: string): Promise<BulkTranscriptResult> {
    const out: BulkTranscriptResult = { generated: 0, skippedLocked: 0, noInvoices: 0, failed: 0, totalPayable: 0, results: [] };
    const props = await database.db!.query('SELECT id, name FROM properties WHERE user_id = ? AND is_restricted = 0 ORDER BY name', [userId]);
    for (const p of props.values || []) {
      const propertyId = Number(p.id); const name = String(p.name);
      try {
        if (!(await this.isDynamicTranscriptAvailable(propertyId, billingMonth))) { out.noInvoices++; out.results.push({ propertyId, name, outcome: 'no_invoices' }); continue; }
        const existing = await this.getTranscriptRow(propertyId, billingMonth);
        if (existing && existing.status !== 'draft') { out.skippedLocked++; out.results.push({ propertyId, name, outcome: 'locked' }); continue; }
        const t = await this.generateTranscript(propertyId, billingMonth, userId);
        out.generated++; out.totalPayable = Math.round((out.totalPayable + t.netAmountToLandlord) * 100) / 100;
        out.results.push({ propertyId, name, outcome: 'generated', netPayable: t.netAmountToLandlord });
      } catch (error) {
        out.failed++; out.results.push({ propertyId, name, outcome: 'failed', error: error instanceof Error ? error.message : String(error) });
      }
    }
    return out;
  }

  /** Refresh the numbers, then lock the statement. What the landlord is sent is exactly what was computed here. */
  async finalizeTranscriptForMonth(propertyId: number, billingMonth: string, userId: number): Promise<TranscriptWithDetails> {
    const existing = await this.getTranscriptRow(propertyId, billingMonth);
    if (existing && existing.status !== 'draft') {
      const t = await this.getTranscriptForMonth(propertyId, billingMonth);
      if (t) return t;
    }
    await this.generateTranscript(propertyId, billingMonth, userId);
    await database.db!.run(
      `UPDATE monthly_transcripts SET status = 'finalized', finalized_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
        WHERE property_id = ? AND billing_month = ? AND status = 'draft'`,
      [propertyId, billingMonth]
    );
    const property = await database.getPropertyById(propertyId);
    if (property) this.pushTranscriptLive(property.userId, propertyId, billingMonth);
    return (await this.getTranscriptForMonth(propertyId, billingMonth))!;
  }

  /** Re-open a finalized/sent transcript as a draft so new payments can be included. The landlord is told when it is sent again. */
  async reopenTranscript(propertyId: number, billingMonth: string, userId: number): Promise<TranscriptWithDetails> {
    await database.db!.run(
      `UPDATE monthly_transcripts
          SET status = 'draft', finalized_at = NULL, sent_date = NULL, acknowledged_date = NULL, updated_at = CURRENT_TIMESTAMP
        WHERE property_id = ? AND billing_month = ?`,
      [propertyId, billingMonth]
    );
    return this.generateTranscript(propertyId, billingMonth, userId);
  }

  // ---- persistence helpers ----

  private async propertyIncludeBillsDefault(propertyId: number): Promise<boolean> {
    const r = await database.db!.query('SELECT COALESCE(include_bills_default, 1) AS v FROM properties WHERE id = ?', [propertyId]);
    return Number(r.values?.[0]?.v ?? 1) === 1;
  }

  private async replaceManualItems(propertyId: number, billingMonth: string, items: ManualItemInput[]): Promise<void> {
    await database.db!.run(`DELETE FROM transcript_items WHERE property_id = ? AND billing_month = ? AND COALESCE(source, 'manual') = 'manual'`, [propertyId, billingMonth]);
    let credit = 0; let agreed = 0;
    for (const item of items) {
      const amount = Math.round((Number(item.amount) || 0) * 100) / 100;
      const description = String(item.description ?? '').trim();
      if (amount <= 0 || !description) continue;
      const sort = item.isDeductible ? ReportsDatabase.SORT.agreed + agreed++ : ReportsDatabase.SORT.credit + credit++;
      await database.db!.run(
        `INSERT INTO transcript_items (property_id, billing_month, description, amount, type, category, is_deductible, sort_order, source, retained_by_agent)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?)`,
        [propertyId, billingMonth, description, amount, item.isDeductible ? 'deductible' : 'custom', item.category || '', item.isDeductible ? 1 : 0, sort, item.isDeductible && item.retainedByAgent ? 1 : 0]
      );
    }
  }

  private async writeAutoLines(propertyId: number, billingMonth: string, view: PropertyMonthView): Promise<void> {
    await database.db!.run(`DELETE FROM transcript_items WHERE property_id = ? AND billing_month = ? AND source = 'auto'`, [propertyId, billingMonth]);
    const typeOf: Record<string, TranscriptItem['type']> = { rent: 'rent', water: 'water', power: 'power', other: 'custom', commission: 'deductible' };
    const category: Record<string, string> = { rent: 'Rent', water: 'Utilities', power: 'Utilities', other: 'Bills', commission: 'Agent commission' };
    for (const line of view.statement.lines) {
      if (!(line.type in typeOf)) continue;       // manual lines are already stored
      if (line.amount <= 0 && line.type !== 'rent') continue;
      await database.db!.run(
        `INSERT INTO transcript_items (property_id, billing_month, description, amount, type, category, is_deductible, sort_order, source, retained_by_agent)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'auto', 0)`,
        [propertyId, billingMonth, line.label, line.amount, typeOf[line.type], category[line.type], line.kind === 'deduction' ? 1 : 0, ReportsDatabase.SORT[line.type as 'rent' | 'water' | 'power' | 'other' | 'commission']]
      );
    }
  }

  private async writeTranscriptRow(
    propertyId: number, billingMonth: string, userId: number, view: PropertyMonthView,
    meta: { landlordName: string; landlordContact: string; notes: string }
  ): Promise<void> {
    const t = view.totals;
    // The legacy columns hold what is IN the landlord's statement (the viewer and the PDF add them up): bills only when the bills
    // switch is on, and the agent's extra credits under "other". The true collected figures live in the v2 columns below.
    const credits = view.statement.lines.filter((l) => l.type === 'credit').reduce((s, l) => s + l.amount, 0);
    const lineAmount = (type: string) => view.statement.lines.find((l) => l.type === type)?.amount ?? 0;
    const water = lineAmount('water');
    const power = lineAmount('power');
    const other = Math.round((lineAmount('other') + credits) * 100) / 100;
    const values = [
      meta.landlordName, meta.landlordContact, view.commissionRatePct, t.rentCollected, water, power, other,
      view.statement.deductions, view.agent.commission, view.statement.netPayable, meta.notes,
      view.includeBills ? 1 : 0, t.rentCollected, t.billsCollected, t.systemCollected, t.directCollected,
      view.agent.collectionCost, view.agent.netCommission, view.agent.agentFees, t.outstandingRent,
    ];
    const existing = await database.db!.query('SELECT id FROM monthly_transcripts WHERE property_id = ? AND billing_month = ?', [propertyId, billingMonth]);
    if (existing.values && existing.values.length > 0) {
      await database.db!.run(
        `UPDATE monthly_transcripts SET
           landlord_name = ?, landlord_contact = ?, agent_commission_rate = ?, gross_rent_collected = ?,
           total_water_charges = ?, total_power_charges = ?, total_other_charges = ?, total_deductibles = ?,
           agent_commission = ?, net_amount_to_landlord = ?, notes = ?,
           include_bills = ?, rent_collected = ?, bills_collected = ?, system_collected = ?, direct_collected = ?,
           collection_cost = ?, net_commission = ?, agent_fees = ?, outstanding_rent = ?, accounting_version = 2,
           updated_at = CURRENT_TIMESTAMP
         WHERE property_id = ? AND billing_month = ?`,
        [...values, propertyId, billingMonth]
      );
    } else {
      await database.db!.run(
        `INSERT INTO monthly_transcripts (
           landlord_name, landlord_contact, agent_commission_rate, gross_rent_collected,
           total_water_charges, total_power_charges, total_other_charges, total_deductibles,
           agent_commission, net_amount_to_landlord, notes,
           include_bills, rent_collected, bills_collected, system_collected, direct_collected,
           collection_cost, net_commission, agent_fees, outstanding_rent, accounting_version,
           property_id, billing_month, generated_by, status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 2, ?, ?, ?, 'draft')`,
        [...values, propertyId, billingMonth, userId]
      );
    }
  }

  /** Mirror the statement to the cloud right away when online (Landlord Watch reads it). Never blocks or throws. */
  private pushTranscriptLive(userId: number, propertyId: number, billingMonth: string): void {
    void syncCoordinator.submit(userId, { kind: 'transcript', key: `${propertyId}:${billingMonth}`, propertyId, payload: { month: billingMonth } }).catch(() => undefined);
  }

  // ==================== STATUS ====================

  async finalizeTranscript(transcriptId: number): Promise<void> {
    const row = await this.getTranscriptById(transcriptId);
    if (!row) return;
    await this.finalizeTranscriptForMonth(row.propertyId, row.billingMonth, row.generatedBy);
  }

  async markTranscriptSent(transcriptId: number): Promise<void> {
    await database.db!.run(
      `UPDATE monthly_transcripts SET status = 'sent', sent_date = CURRENT_DATE, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'finalized'`,
      [transcriptId]
    );
  }

  async updateTranscriptStatus(
    transcriptId: number,
    status: "draft" | "finalized" | "sent" | "acknowledged",
    transcriptNotes?: string,
    _notes?: string
  ): Promise<void> {
    if (status === 'finalized') {
      const row = await this.getTranscriptById(transcriptId);
      if (row && row.status === 'draft') { await this.finalizeTranscriptForMonth(row.propertyId, row.billingMonth, row.generatedBy); }
      if (transcriptNotes !== undefined) await database.db!.run('UPDATE monthly_transcripts SET notes = ? WHERE id = ?', [transcriptNotes, transcriptId]);
      return;
    }
    let query = `UPDATE monthly_transcripts SET status = ?, updated_at = CURRENT_TIMESTAMP`;
    const values: Array<string | number> = [status];
    if (status === 'sent') query += ', sent_date = CURRENT_DATE';
    else if (status === 'acknowledged') query += ', acknowledged_date = CURRENT_DATE';
    if (transcriptNotes !== undefined) { query += ', notes = ?'; values.push(transcriptNotes); }
    query += ' WHERE id = ?';
    values.push(transcriptId);
    await database.db!.run(query, values);
  }

  // ==================== LISTS ====================

  /** Months with invoices, newest first. A month with no generated transcript appears as a virtual row (id 0, isGenerated false). */
  async getTranscriptsByProperty(propertyId: number, limit: number = 12): Promise<MonthlyTranscript[]> {
    const property = await database.getPropertyById(propertyId);
    if (!property) return [];
    const months = await database.db!.query(
      `SELECT DISTINCT billing_month FROM invoices WHERE property_id = ? ORDER BY billing_month DESC LIMIT ?`,
      [propertyId, limit]
    );
    const out: MonthlyTranscript[] = [];
    for (const m of months.values || []) {
      const billingMonth = String(m.billing_month);
      const row = await this.getTranscriptRow(propertyId, billingMonth);
      if (row) { out.push({ ...row, isGenerated: true }); continue; }
      const view = await accountingService.getPropertyMonth(propertyId, billingMonth);
      if (!view) continue;
      const now = new Date().toISOString();
      out.push({
        id: 0, propertyId, billingMonth, landlordName: '', landlordContact: '', agentCommissionRate: property.agentCommissionRate,
        grossRentCollected: view.totals.rentCollected, totalWaterCharges: view.totals.water, totalPowerCharges: view.totals.power, totalOtherCharges: view.totals.other,
        totalDeductibles: view.statement.deductions, agentCommission: view.agent.commission, netAmountToLandlord: view.statement.netPayable,
        status: 'draft', notes: '', generatedBy: property.userId, createdAt: now, updatedAt: now, isGenerated: false,
        includeBills: view.includeBills, rentCollected: view.totals.rentCollected, billsCollected: view.totals.billsCollected,
        collectionCost: view.agent.collectionCost, netCommission: view.agent.netCommission, outstandingRent: view.totals.outstandingRent, accountingVersion: 2,
      });
    }
    return out.sort((a, b) => b.billingMonth.localeCompare(a.billingMonth));
  }

  async getTranscriptsByUser(userId: number, limit: number = 50): Promise<MonthlyTranscript[]> {
    const query = `
      SELECT mt.* FROM monthly_transcripts mt
      JOIN properties p ON mt.property_id = p.id
      WHERE p.user_id = ? AND p.is_restricted = 0
      ORDER BY mt.billing_month DESC
      LIMIT ?
    `;
    const result = await database.db!.query(query, [userId, limit]);
    return this.mapToTranscripts(result.values || []);
  }

  private async getSummaryTranscript(propertyId: number, billingMonth: string): Promise<MonthlyTranscript | null> {
    const result = await database.db!.query('SELECT * FROM monthly_transcripts WHERE property_id = ? AND billing_month = ?', [propertyId, billingMonth]);
    if (result.values && result.values.length > 0) return this.mapToTranscript(result.values[0]);
    return null;
  }

  /** Legacy lookup by database id (kept for older callers). New code uses getTranscriptForMonth. */
  async getTranscriptWithDetails(transcriptId: number): Promise<TranscriptWithDetails> {
    const row = await this.getTranscriptById(transcriptId);
    if (!row) throw new Error('Transcript not found');
    const t = await this.getTranscriptForMonth(row.propertyId, row.billingMonth);
    if (!t) throw new Error('Transcript not found');
    return t;
  }

  private async getTranscriptItemsByMonth(propertyId: number, billingMonth: string): Promise<TranscriptItem[]> {
    const result = await database.db!.query(
      'SELECT * FROM transcript_items WHERE property_id = ? AND billing_month = ? ORDER BY sort_order ASC, id ASC',
      [propertyId, billingMonth]
    );
    return this.mapToTranscriptItems(result.values || []);
  }

  // ==================== MANUAL ITEM EDITS ====================

  /** Edit one of the agent's own lines. Auto lines are rebuilt from the invoices and cannot be edited. */
  async updateTranscriptItem(id: number, updates: Partial<TranscriptItemInput>): Promise<void> {
    const found = await database.db!.query(`SELECT property_id, billing_month, COALESCE(source, 'manual') AS source FROM transcript_items WHERE id = ?`, [id]);
    const item: any = found.values?.[0];
    if (!item) return;
    if (item.source !== 'manual') throw new Error('This line is calculated from the invoices and cannot be edited. Use the bills switch or add your own line.');
    const fields: string[] = []; const values: Array<string | number> = [];
    if (updates.description !== undefined) { fields.push('description = ?'); values.push(updates.description); }
    if (updates.amount !== undefined) { fields.push('amount = ?'); values.push(updates.amount); }
    if (updates.category !== undefined) { fields.push('category = ?'); values.push(updates.category); }
    if (updates.isDeductible !== undefined) { fields.push('is_deductible = ?', 'type = ?'); values.push(updates.isDeductible ? 1 : 0, updates.isDeductible ? 'deductible' : 'custom'); }
    if (updates.retainedByAgent !== undefined) { fields.push('retained_by_agent = ?'); values.push(updates.retainedByAgent ? 1 : 0); }
    if (updates.sortOrder !== undefined) { fields.push('sort_order = ?'); values.push(updates.sortOrder); }
    if (fields.length === 0) return;
    fields.push('updated_at = CURRENT_TIMESTAMP'); values.push(id);
    await database.db!.run(`UPDATE transcript_items SET ${fields.join(', ')} WHERE id = ?`, values);
    await this.refreshIfDraft(Number(item.property_id), String(item.billing_month));
  }

  async deleteTranscriptItem(id: number): Promise<void> {
    const found = await database.db!.query(`SELECT property_id, billing_month, COALESCE(source, 'manual') AS source FROM transcript_items WHERE id = ?`, [id]);
    const item: any = found.values?.[0];
    if (!item || item.source !== 'manual') return;
    await database.db!.run('DELETE FROM transcript_items WHERE id = ?', [id]);
    await this.refreshIfDraft(Number(item.property_id), String(item.billing_month));
  }

  private async refreshIfDraft(propertyId: number, billingMonth: string): Promise<void> {
    const row = await this.getTranscriptRow(propertyId, billingMonth);
    if (row && row.status === 'draft') await this.generateTranscript(propertyId, billingMonth, row.generatedBy);
  }

  // ==================== DELETION ====================

  async deleteTranscript(transcriptId: number): Promise<void> {
    const transcript = await this.getTranscriptById(transcriptId);
    if (!transcript) throw new Error('Transcript not found');
    if (transcript.status !== 'draft') throw new Error('Only draft transcripts can be deleted');
    await database.db!.run('DELETE FROM transcript_items WHERE property_id = ? AND billing_month = ?', [transcript.propertyId, transcript.billingMonth]);
    await database.db!.run('DELETE FROM monthly_transcripts WHERE id = ?', [transcriptId]);
  }

  // ==================== AVAILABILITY ====================

  async isDynamicTranscriptAvailable(propertyId: number, billingMonth: string): Promise<boolean> {
    try {
      const property = await database.getPropertyById(propertyId);
      if (!property || property.isRestricted) return false;
      const view = await accountingService.getPropertyMonth(propertyId, billingMonth); // includes one-off invoices
      return (view?.invoices.length ?? 0) > 0;
    } catch (error) {
      console.error('[Transcript] Error checking availability:', error);
      return false;
    }
  }

  // ==================== RENT RECORD METHODS (UNCHANGED) ====================
  // These methods remain unchanged as they were already dynamic

  async generateRentRecordSheet(propertyId: number, billingMonth: string): Promise<RentRecordWithDetails> {
    try {
      console.log(`[RentRecord] Starting dynamic generation for property ${propertyId}, month ${billingMonth}`);
      
      // Get property and validate access
      const property = await database.getPropertyById(propertyId);
      if (!property) {
        console.error(`[RentRecord] Property ${propertyId} not found`);
        throw new Error('Property not found');
      }

      if (property.isRestricted) {
        console.error(`[RentRecord] Property ${propertyId} is restricted`);
        throw new Error('Cannot generate record sheet for restricted property');
      }

      console.log(`[RentRecord] Property found: ${property.name}, max units: ${property.maxUnits}`);

      // ALWAYS generate from live data - no database persistence
      const recordSheet = await this.generateDynamicRentRecord(propertyId, billingMonth, property);
      
      console.log(`[RentRecord] Successfully generated dynamic record sheet with ${recordSheet.entries.length} entries`);
      
      return recordSheet;
    } catch (error) {
      console.error('[RentRecord] Error generating rent record sheet:', error);
      throw error;
    }
  }

  private async getCurrentInvoiceData(propertyId: number, billingMonth: string) {
    const invoices = await database.getInvoices({ propertyId, billingMonth });
    return { invoices };
  }

  private async generateDynamicRentRecord(
    propertyId: number, 
    billingMonth: string, 
    property: any
  ): Promise<RentRecordWithDetails> {
    console.log(`[RentRecord] Generating dynamic record from live data`);
    
    // Get ALL current tenants (fresh data)
    const tenants = await database.getTenantsByProperty(propertyId);
    console.log(`[RentRecord] Found ${tenants.length} tenants for property ${propertyId}`);
    
    // Get fresh invoice data
    const invoiceData = await this.getCurrentInvoiceData(propertyId, billingMonth);
    const { invoices } = invoiceData;
    
    console.log(`[RentRecord] Found ${invoices.length} invoices for ${billingMonth}`);

    // Calculate fresh totals
    let totalRentExpected = 0;
    let totalRentCollected = 0;
    let totalArrears = 0;
    const occupiedUnits = tenants.filter(t => t.isActive).length;

    // Generate entries dynamically from live data
    const entries: RentRecordEntry[] = [];
    let entryId = 1; // Dynamic ID for consistent interface

    for (const tenant of tenants) {
      const invoice = invoices.find(inv => inv.tenantId === tenant.id);
      
      let waterCharges = 0;
      let powerCharges = 0;
      let totalDue = tenant.rentAmount;
      let amountPaid = 0;
      let paymentStatus: 'paid' | 'partial' | 'unpaid' | 'overpaid' = 'unpaid';
      let paymentDate: string | undefined;
      let invoiceArrears = 0;

      if (invoice) {
        waterCharges = (invoice.waterCurrentReading - invoice.waterPreviousReading) * 
          invoice.waterUnitPrice + invoice.waterStandingFee;
        powerCharges = (invoice.powerCurrentReading - invoice.powerPreviousReading) * 
          invoice.powerUnitPrice;
        totalDue = invoice.totalAmount;
        amountPaid = invoice.amountPaid;
        invoiceArrears = invoice.arrears || 0;
        paymentDate = invoice.paidDate || undefined;

        if (invoice.isPaid) {
          paymentStatus = 'paid';
        } else if (amountPaid > 0) {
          paymentStatus = amountPaid > totalDue ? 'overpaid' : 'partial';
        }
      }

      // Calculate balance: what's still owed
      const balance = totalDue - amountPaid;
      
      // Update running totals
      totalRentExpected += totalDue;
      totalRentCollected += amountPaid;
      totalArrears += invoiceArrears;

      console.log(`[RentRecord] Tenant ${tenant.id}: Expected ${totalDue}, Collected ${amountPaid}, Arrears ${invoiceArrears}, Balance ${balance}`);

      // Create dynamic entry
      entries.push({
        id: entryId++,
        recordSheetId: 0, // Dynamic - no DB persistence
        tenantId: tenant.id,
        tenantName: tenant.name,
        unitNumber: tenant.unitNumber || '',
        rentAmount: tenant.rentAmount,
        waterCharges,
        powerCharges,
        otherCharges: invoice?.otherCharges || 0,
        totalDue,
        amountPaid,
        balance,
        paymentStatus,
        paymentDate,
        notes: '',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      });
    }

    const collectionRate = totalRentExpected > 0 ? 
      (totalRentCollected / totalRentExpected) * 100 : 0;

    console.log(`[RentRecord] Final totals - Expected: ${totalRentExpected}, Collected: ${totalRentCollected}, Arrears: ${totalArrears}, Rate: ${collectionRate.toFixed(2)}%`);

    // Create dynamic record sheet
    const recordSheet: RentRecordSheet = {
      id: 0, // Dynamic - no DB persistence
      propertyId,
      billingMonth,
      totalUnits: property.maxUnits,
      occupiedUnits,
      totalRentExpected,
      totalRentCollected,
      totalArrears,
      collectionRate,
      status: 'current',
      generatedBy: 0, // Dynamic
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    // Calculate summary statistics
    const onTimePayments = entries.filter(e => e.paymentStatus === 'paid' && 
      e.paymentDate && new Date(e.paymentDate) <= new Date(`${billingMonth}-05`)).length;
    const latePayments = entries.filter(e => e.paymentStatus === 'paid' && 
      e.paymentDate && new Date(e.paymentDate) > new Date(`${billingMonth}-05`)).length;
    const defaulters = entries.filter(e => e.paymentStatus === 'unpaid').length;

    // Calculate average collection days
    let totalDays = 0;
    let paidCount = 0;
    for (const entry of entries) {
      if (entry.paymentStatus === 'paid' && entry.paymentDate) {
        const paymentDate = new Date(entry.paymentDate);
        const monthStart = new Date(`${billingMonth}-01`);
        const days = Math.ceil((paymentDate.getTime() - monthStart.getTime()) / (1000 * 60 * 60 * 24));
        totalDays += days;
        paidCount++;
      }
    }

    const averageCollectionDays = paidCount > 0 ? Math.round(totalDays / paidCount) : 0;

    return {
      ...recordSheet,
      property,
      entries,
      summary: {
        onTimePayments,
        latePayments,
        defaulters,
        averageCollectionDays
      }
    };
  }

  async getRentRecordWithDetails(recordSheetId: number): Promise<RentRecordWithDetails> {
    // For backward compatibility - if called with ID 0, treat as dynamic request
    if (recordSheetId === 0) {
      throw new Error('Dynamic rent records should be generated via generateRentRecordSheet');
    }

    // Legacy DB-based lookup (backward compatibility)
    const recordSheet = await this.getRentRecordById(recordSheetId);
    if (!recordSheet) {
      console.error(`[RentRecord] Record sheet ${recordSheetId} not found when fetching details`);
      throw new Error('Rent record sheet not found');
    }

    const property = await database.getPropertyById(recordSheet.propertyId);
    if (!property) {
      console.error(`[RentRecord] Property ${recordSheet.propertyId} not found when fetching details`);
      throw new Error('Property not found');
    }

    // For legacy records, regenerate dynamically to ensure fresh data
    console.log(`[RentRecord] Converting legacy record ${recordSheetId} to dynamic generation`);
    return await this.generateDynamicRentRecord(recordSheet.propertyId, recordSheet.billingMonth, property);
  }

  async getRentRecordsByProperty(propertyId: number, limit: number = 12): Promise<RentRecordSheet[]> {
    // For backward compatibility, return dynamic records based on recent months
    console.log(`[RentRecord] Generating dynamic rent records list for property ${propertyId}`);
    
    const property = await database.getPropertyById(propertyId);
    if (!property) {
      return [];
    }

    // Generate records for the last 12 months dynamically
    const records: RentRecordSheet[] = [];
    const currentDate = new Date();
    
    for (let i = 0; i < limit; i++) {
      const monthDate = new Date(currentDate.getFullYear(), currentDate.getMonth() - i, 1);
      const billingMonth = `${monthDate.getFullYear()}-${String(monthDate.getMonth() + 1).padStart(2, '0')}`;
      
      // Check if there's any invoice data for this month
      const invoices = await database.getInvoices({
        propertyId,
        billingMonth
      });

      // Only include months with invoice data
      if (invoices.length > 0) {
        try {
          const dynamicRecord = await this.generateDynamicRentRecord(propertyId, billingMonth, property);
          records.push({
            id: i + 1, // Dynamic ID for UI consistency
            propertyId: dynamicRecord.propertyId,
            billingMonth: dynamicRecord.billingMonth,
            totalUnits: dynamicRecord.totalUnits,
            occupiedUnits: dynamicRecord.occupiedUnits,
            totalRentExpected: dynamicRecord.totalRentExpected,
            totalRentCollected: dynamicRecord.totalRentCollected,
            totalArrears: dynamicRecord.totalArrears,
            collectionRate: dynamicRecord.collectionRate,
            status: dynamicRecord.status,
            generatedBy: dynamicRecord.generatedBy,
            createdAt: dynamicRecord.createdAt,
            updatedAt: dynamicRecord.updatedAt
          });
        } catch (error) {
          console.warn(`[RentRecord] Could not generate record for ${billingMonth}:`, error);
        }
      }
    }

    return records.sort((a, b) => b.billingMonth.localeCompare(a.billingMonth));
  }

  async archiveRentRecord(recordSheetId: number): Promise<void> {
    // For backward compatibility - archiving dynamic records is not applicable
    console.warn('[RentRecord] archiveRentRecord called on dynamic record - operation not applicable');
    
    if (recordSheetId === 0) {
      console.log('[RentRecord] Dynamic records do not need archiving');
      return;
    }

    // Legacy DB archiving for existing records
    const query = `
      UPDATE rent_record_sheets 
      SET status = 'archived', updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `;
    await database.db!.run(query, [recordSheetId]);
  }

  async isDynamicRentRecordAvailable(propertyId: number, billingMonth: string): Promise<boolean> {
    try {
      const property = await database.getPropertyById(propertyId);
      if (!property || property.isRestricted) {
        return false;
      }

      const invoices = await database.getInvoices({
        propertyId,
        billingMonth
      });

      return invoices.length > 0;
    } catch (error) {
      console.error('[RentRecord] Error checking dynamic availability:', error);
      return false;
    }
  }

  // ==================== REPORTING & ANALYTICS (BACKWARD COMPATIBILITY) ====================

  async getPropertyPerformanceReport(propertyId: number, startMonth: string, endMonth: string): Promise<{
    property: Property;
    monthlyData: Array<{
      month: string;
      rentCollected: number;
      collectionRate: number;
      totalTenants: number;
      paidTenants: number;
      agentCommission: number;
      netToLandlord: number;
    }>;
    summary: {
      totalPeriodRent: number;
      averageCollectionRate: number;
      totalCommissionEarned: number;
      totalRemittedToLandlord: number;
    };
  }> {
    const property = await database.getPropertyById(propertyId);
    if (!property) {
      throw new Error('Property not found');
    }

    // Generate dynamic data for the period
    const monthlyData = [];
    let currentDate = new Date(startMonth + '-01');
    const endDate = new Date(endMonth + '-01');

    while (currentDate <= endDate) {
      const month = `${currentDate.getFullYear()}-${String(currentDate.getMonth() + 1).padStart(2, '0')}`;
      
      try {
        // Check if data exists for this month
        const isAvailable = await this.isDynamicRentRecordAvailable(propertyId, month);
        
        if (isAvailable) {
          const rentRecord = await this.generateDynamicRentRecord(propertyId, month, property);
          const summaryTranscript = await this.getSummaryTranscript(propertyId, month);
          
          monthlyData.push({
            month,
            rentCollected: rentRecord.totalRentCollected,
            collectionRate: rentRecord.collectionRate,
            totalTenants: rentRecord.occupiedUnits,
            paidTenants: rentRecord.entries.filter(e => e.paymentStatus === 'paid').length,
            agentCommission: summaryTranscript?.agentCommission || 0,
            netToLandlord: summaryTranscript?.netAmountToLandlord || 0
          });
        }
      } catch (error) {
        console.warn(`Error generating report data for ${month}:`, error);
      }

      currentDate.setMonth(currentDate.getMonth() + 1);
    }

    // Calculate summary
    const totalPeriodRent = monthlyData.reduce((sum, month) => sum + month.rentCollected, 0);
    const averageCollectionRate = monthlyData.length > 0 ? 
      monthlyData.reduce((sum, month) => sum + month.collectionRate, 0) / monthlyData.length : 0;
    const totalCommissionEarned = monthlyData.reduce((sum, month) => sum + month.agentCommission, 0);
    const totalRemittedToLandlord = monthlyData.reduce((sum, month) => sum + month.netToLandlord, 0);

    return {
      property,
      monthlyData,
      summary: {
        totalPeriodRent,
        averageCollectionRate,
        totalCommissionEarned,
        totalRemittedToLandlord
      }
    };
  }

  async getAgentCommissionReport(userId: number, year: number): Promise<{
    totalCommission: number;
    monthlyBreakdown: Array<{
      month: string;
      commission: number;
      propertiesManaged: number;
      totalRentCollected: number;
      averageCommissionRate: number;
    }>;
    topPerformingProperties: Array<{
      propertyName: string;
      totalCommission: number;
      collectionRate: number;
    }>;
  }> {
    // Use DB-stored summaries for compatibility
    const monthlyQuery = `
      SELECT 
        mt.billing_month,
        SUM(mt.agent_commission) as total_commission,
        COUNT(DISTINCT mt.property_id) as properties_managed,
        SUM(mt.gross_rent_collected) as total_rent_collected,
        AVG(mt.agent_commission_rate) as avg_commission_rate
      FROM monthly_transcripts mt
      JOIN properties p ON mt.property_id = p.id
      WHERE p.user_id = ? AND p.is_restricted = 0 
        AND mt.billing_month LIKE ? 
        AND mt.status IN ('finalized', 'sent', 'acknowledged')
      GROUP BY mt.billing_month
      ORDER BY mt.billing_month ASC
    `;

    const yearPattern = `${year}-%`;
    const monthlyResult = await database.db!.query(monthlyQuery, [userId, yearPattern]);
    
    const monthlyBreakdown = (monthlyResult.values || []).map(row => ({
      month: row.billing_month,
      commission: row.total_commission || 0,
      propertiesManaged: row.properties_managed || 0,
      totalRentCollected: row.total_rent_collected || 0,
      averageCommissionRate: row.avg_commission_rate || 0
    }));

    const totalCommission = monthlyBreakdown.reduce((sum, month) => sum + month.commission, 0);

    // Top performing properties
    const topPropertiesQuery = `
      SELECT 
        p.name as property_name,
        SUM(mt.agent_commission) as total_commission,
        AVG(
          CASE WHEN EXISTS (
            SELECT 1 FROM transcript_items ti 
            WHERE ti.property_id = p.id AND ti.billing_month = mt.billing_month
          ) THEN 85.0 ELSE 0 END
        ) as avg_collection_rate
      FROM monthly_transcripts mt
      JOIN properties p ON mt.property_id = p.id
      WHERE p.user_id = ? AND p.is_restricted = 0 
        AND mt.billing_month LIKE ?
        AND mt.status IN ('finalized', 'sent', 'acknowledged')
      GROUP BY p.id, p.name
      ORDER BY total_commission DESC
      LIMIT 10
    `;

    const topPropertiesResult = await database.db!.query(topPropertiesQuery, [userId, yearPattern]);
    
    const topPerformingProperties = (topPropertiesResult.values || []).map(row => ({
      propertyName: row.property_name,
      totalCommission: row.total_commission || 0,
      collectionRate: row.avg_collection_rate || 0
    }));

    return {
      totalCommission,
      monthlyBreakdown,
      topPerformingProperties
    };
  }

  async getLandlordRemittanceHistory(propertyId: number, limit: number = 12): Promise<Array<{
    month: string;
    grossIncome: number;
    totalDeductions: number;
    agentCommission: number;
    netRemitted: number;
    status: string;
    sentDate?: string;
    acknowledgedDate?: string;
  }>> {
    // Use DB-stored summaries for compatibility
    const query = `
      SELECT 
        billing_month,
        gross_rent_collected + total_water_charges + total_power_charges + total_other_charges as gross_income,
        total_deductibles,
        agent_commission,
        net_amount_to_landlord,
        status,
        sent_date,
        acknowledged_date
      FROM monthly_transcripts 
      WHERE property_id = ?
      ORDER BY billing_month DESC 
      LIMIT ?
    `;

    const result = await database.db!.query(query, [propertyId, limit]);
    
    return (result.values || []).map(row => ({
      month: row.billing_month,
      grossIncome: row.gross_income || 0,
      totalDeductions: row.total_deductibles || 0,
      agentCommission: row.agent_commission || 0,
      netRemitted: row.net_amount_to_landlord || 0,
      status: row.status,
      sentDate: row.sent_date,
      acknowledgedDate: row.acknowledged_date
    }));
  }

  // ==================== EXPORT FUNCTIONALITY ====================

  async exportTranscriptToPDF(transcriptId: number): Promise<{
    transcript: TranscriptWithDetails;
    pdfData: string; // Base64 encoded PDF data
  }> {
    const transcript = await this.getTranscriptWithDetails(transcriptId);
    
    // This would integrate with a PDF generation library
    // For now, return the transcript data that can be used by a PDF component
    const pdfData = `data:application/pdf;base64,${this.generateTranscriptPDFBase64(transcript)}`;
    
    return {
      transcript,
      pdfData
    };
  }

  async exportRentRecordToPDF(recordSheetId: number): Promise<{
    recordSheet: RentRecordWithDetails;
    pdfData: string; // Base64 encoded PDF data
  }> {
    const recordSheet = await this.getRentRecordWithDetails(recordSheetId);
    
    // This would integrate with a PDF generation library
    const pdfData = `data:application/pdf;base64,${this.generateRentRecordPDFBase64(recordSheet)}`;
    
    return {
      recordSheet,
      pdfData
    };
  }

  private generateTranscriptPDFBase64(transcript: TranscriptWithDetails): string {
    // Placeholder for PDF generation logic
    // In a real implementation, this would use libraries like PDFKit or jsPDF
    // to generate a professional transcript document
    return btoa(`Professional Transcript for ${transcript.property.name} - ${transcript.billingMonth}`);
  }

  private generateRentRecordPDFBase64(recordSheet: RentRecordWithDetails): string {
    // Placeholder for PDF generation logic
    // In a real implementation, this would generate a professional rent record sheet
    return btoa(`Rent Record Sheet for ${recordSheet.property.name} - ${recordSheet.billingMonth}`);
  }

  // ==================== UTILITY METHODS ====================

  async getTranscriptSummaryStats(userId: number, year?: number): Promise<{
    totalTranscripts: number;
    draftTranscripts: number;
    finalizedTranscripts: number;
    sentTranscripts: number;
    totalCommissionEarned: number;
    totalAmountRemitted: number;
    averageProcessingTime: number; // Days from creation to sending
  }> {
    let whereClause = `WHERE p.user_id = ? AND p.is_restricted = 0`;
    const params: string[] = [userId.toString()];

    if (year) {
      whereClause += ` AND mt.billing_month LIKE ?`;
      params.push(`${year}-%`);
    }

    const query = `
      SELECT 
        COUNT(*) as total_transcripts,
        COUNT(CASE WHEN mt.status = 'draft' THEN 1 END) as draft_transcripts,
        COUNT(CASE WHEN mt.status = 'finalized' THEN 1 END) as finalized_transcripts,
        COUNT(CASE WHEN mt.status = 'sent' THEN 1 END) as sent_transcripts,
        SUM(mt.agent_commission) as total_commission,
        SUM(mt.net_amount_to_landlord) as total_remitted,
        AVG(
          CASE WHEN mt.sent_date IS NOT NULL 
          THEN julianday(mt.sent_date) - julianday(mt.created_at)
          ELSE NULL END
        ) as avg_processing_days
      FROM monthly_transcripts mt
      JOIN properties p ON mt.property_id = p.id
      ${whereClause}
    `;

    const result = await database.db!.query(query, params);
    const stats = result.values?.[0] || {};

    return {
      totalTranscripts: stats.total_transcripts || 0,
      draftTranscripts: stats.draft_transcripts || 0,
      finalizedTranscripts: stats.finalized_transcripts || 0,
      sentTranscripts: stats.sent_transcripts || 0,
      totalCommissionEarned: stats.total_commission || 0,
      totalAmountRemitted: stats.total_remitted || 0,
      averageProcessingTime: Math.round(stats.avg_processing_days || 0)
    };
  }

  async getRentCollectionTrends(propertyId: number, months: number = 12): Promise<Array<{
    month: string;
    expectedAmount: number;
    collectedAmount: number;
    collectionRate: number;
    tenantCount: number;
    onTimePayments: number;
  }>> {
    // Generate dynamic trends
    const trends = [];
    const property = await database.getPropertyById(propertyId);
    if (!property) return [];

    const currentDate = new Date();
    
    for (let i = months - 1; i >= 0; i--) {
      const monthDate = new Date(currentDate.getFullYear(), currentDate.getMonth() - i, 1);
      const month = `${monthDate.getFullYear()}-${String(monthDate.getMonth() + 1).padStart(2, '0')}`;
      
      try {
        const isAvailable = await this.isDynamicRentRecordAvailable(propertyId, month);
        
        if (isAvailable) {
          const rentRecord = await this.generateDynamicRentRecord(propertyId, month, property);
          
          trends.push({
            month,
            expectedAmount: rentRecord.totalRentExpected,
            collectedAmount: rentRecord.totalRentCollected,
            collectionRate: rentRecord.collectionRate,
            tenantCount: rentRecord.occupiedUnits,
            onTimePayments: rentRecord.summary.onTimePayments
          });
        }
      } catch (error) {
        console.warn(`Error generating trend data for ${month}:`, error);
      }
    }

    return trends;
  }

  // ==================== PRIVATE QUERY METHODS ====================

  private async getTranscriptById(id: number): Promise<MonthlyTranscript | null> {
    const query = 'SELECT * FROM monthly_transcripts WHERE id = ?';
    const result = await database.db!.query(query, [id]);
    
    if (result.values && result.values.length > 0) {
      return this.mapToTranscript(result.values[0]);
    }
    return null;
  }

  // private async getTranscriptItems(transcriptId: number): Promise<TranscriptItem[]> {
  //   console.warn('[Transcript] getTranscriptItems by transcriptId is deprecated, use getTranscriptItemsByMonth instead');
    
  //   // For backward compatibility, try to get items by transcript ID
  //   const query = `
  //     SELECT * FROM transcript_items 
  //     WHERE transcript_id = ? 
  //     ORDER BY sort_order ASC
  //   `;
  //   const result = await database.db!.query(query, [transcriptId]);
  //   return this.mapToTranscriptItems(result.values || []);
  // }

  private async getRentRecordById(id: number): Promise<RentRecordSheet | null> {
    const query = 'SELECT * FROM rent_record_sheets WHERE id = ?';
    const result = await database.db!.query(query, [id]);
    
    if (result.values && result.values.length > 0) {
      return this.mapToRentRecord(result.values[0]);
    }
    return null;
  }

  // ==================== MAPPING FUNCTIONS ====================

  private mapToTranscript(row: any): MonthlyTranscript {
    return {
      id: row.id,
      propertyId: row.property_id,
      billingMonth: row.billing_month,
      landlordName: row.landlord_name,
      landlordContact: row.landlord_contact,
      agentCommissionRate: row.agent_commission_rate,
      grossRentCollected: row.gross_rent_collected,
      totalWaterCharges: row.total_water_charges,
      totalPowerCharges: row.total_power_charges,
      totalOtherCharges: row.total_other_charges,
      totalDeductibles: row.total_deductibles,
      agentCommission: row.agent_commission,
      netAmountToLandlord: row.net_amount_to_landlord,
      status: row.status,
      notes: row.notes,
      generatedBy: row.generated_by,
      sentDate: row.sent_date,
      acknowledgedDate: row.acknowledged_date,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      isGenerated: true,
      includeBills: row.include_bills === null || row.include_bills === undefined ? true : Number(row.include_bills) === 1,
      rentCollected: Number(row.rent_collected) || 0,
      billsCollected: Number(row.bills_collected) || 0,
      systemCollected: Number(row.system_collected) || 0,
      directCollected: Number(row.direct_collected) || 0,
      collectionCost: Number(row.collection_cost) || 0,
      netCommission: Number(row.net_commission) || 0,
      agentFees: Number(row.agent_fees) || 0,
      outstandingRent: Number(row.outstanding_rent) || 0,
      accountingVersion: Number(row.accounting_version) || 1,
      finalizedAt: row.finalized_at || undefined
    };
  }

  private mapToTranscripts(rows: any[]): MonthlyTranscript[] {
    return rows.map(row => this.mapToTranscript(row));
  }

  private mapToTranscriptItem(row: any): TranscriptItem {
    return {
      id: row.id,
      transcriptId: row.transcript_id || 0, // For backward compatibility
      description: row.description,
      amount: row.amount,
      type: row.type,
      category: row.category,
      isDeductible: Boolean(row.is_deductible),
      sortOrder: row.sort_order,
      source: row.source === 'auto' ? 'auto' : 'manual',
      retainedByAgent: Boolean(row.retained_by_agent),
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  private mapToTranscriptItems(rows: any[]): TranscriptItem[] {
    return rows.map(row => this.mapToTranscriptItem(row));
  }

  private mapToRentRecord(row: any): RentRecordSheet {
    return {
      id: row.id,
      propertyId: row.property_id,
      billingMonth: row.billing_month,
      totalUnits: row.total_units,
      occupiedUnits: row.occupied_units,
      totalRentExpected: row.total_rent_expected,
      totalRentCollected: row.total_rent_collected,
      totalArrears: row.total_arrears,
      collectionRate: row.collection_rate,
      status: row.status,
      generatedBy: row.generated_by,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }
}

// ==================== SINGLETON INSTANCE ====================
export const reportsDatabase = new ReportsDatabase();