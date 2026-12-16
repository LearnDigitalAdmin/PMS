import { defaultDueDate, describeLines, emptyUnitConfig, otherChargeLines, sumLines } from '../../services/billing/billing';
import React, { useState, useEffect } from 'react';
import { firebaseSyncService } from '../../services/database/FirebaseSync';
import { ChevronLeft, ChevronRight, Check, Calculator, Calendar, Zap, Droplets, FileText, Save, AlertCircle, Info, CreditCard, Users, Settings } from 'lucide-react';
import { database, type Property, type Tenant, type Invoice, type InvoiceInput, type Settlement } from '../../services/database/Database';
import {
  type PaymentInstructions as GlobalPaymentInstructions,
  getGlobalPaymentInstructions,
  hasAnyPaymentInstructions
} from '../../services/settings/PaymentSettings';
import { isOneOff } from '../../utils/FormatUtils';

// Sentinel tenantId used throughout this wizard to mean "every active tenant
// in the property" rather than one specific tenant. Real tenant IDs are
// always positive, so a negative sentinel can never collide with one.
const ALL_TENANTS_ID = -1;

type InvoiceKind = 'monthly' | 'oneoff_rent' | 'oneoff_other';

// interface AddInvoiceProps {
//   propertyId?: number;
//   tenantId?: number;
//   invoiceId?: number;
//   onSave?: (invoice: Invoice) => void;
//   onCancel?: () => void;
// }

interface AddInvoiceProps {
  propertyId?: number;
  tenantId?: number;
  invoiceId?: number;
  onSave?: (invoice: Invoice) => void;
  onCancel?: () => void;
  isModal?: boolean; // Add this line
  userId: number; // Add this line
  onNavigate?: (page: string, params?: any) => void;
}

// Update the FormData interface to include payment instructions
interface FormData {
  propertyId: number;
  tenantId: number;
  billingMonth: string;
  rentAmount: number;
  standingFees: number;
  waterCurrentReading: number;
  waterPreviousReading: number;
  waterStandingFee: number;
  waterUnitPrice: number;
  includeWaterStanding: boolean;
  powerCurrentReading: number;
  powerPreviousReading: number;
  powerUnitPrice: number;
  includePower: boolean;
  otherCharges: number;
  otherChargesDescription: string;
  dueDate: string;
  paymentInstructions: GlobalPaymentInstructions; // Read-only fork of the global settings — see PaymentSettings.ts
}

interface FormErrors {
  propertyId?: string;
  tenantId?: string;
  billingMonth?: string;
  rentAmount?: string;
  waterCurrentReading?: string;
  waterUnitPrice?: string;
  powerCurrentReading?: string;
  powerUnitPrice?: string;
  otherCharges?: string;
  dueDate?: string;
}

const AddInvoice: React.FC<AddInvoiceProps> = ({
  propertyId: initialPropertyId,
  tenantId: initialTenantId,
  invoiceId,
  onSave,
  onCancel,
  onNavigate,
  isModal = false,
  userId
}) => {
  const [currentStep, setCurrentStep] = useState(0);
  const [properties, setProperties] = useState<Property[]>([]);
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState<FormErrors>({});
  const [showDiscardDialog, setShowDiscardDialog] = useState(false);

  const [formData, setFormData] = useState<FormData>({
  propertyId: initialPropertyId || 0,
  tenantId: initialTenantId || 0,
  billingMonth: new Date().toISOString().slice(0, 7),
  rentAmount: 0,
  standingFees: 0,
  waterCurrentReading: 0,
  waterPreviousReading: 0,
  waterStandingFee: 0,
  waterUnitPrice: 0,
  includeWaterStanding: false,
  powerCurrentReading: 0,
  powerPreviousReading: 0,
  powerUnitPrice: 0,
  includePower: false,
  otherCharges: 0,
  otherChargesDescription: '',
  dueDate: '',
  paymentInstructions: getGlobalPaymentInstructions() // Forked once from global settings — see PaymentSettings.ts
});

  // Bulk mode ("All Tenants") skips per-tenant rent entry and utility metering
  // entirely, since those can't be filled in for many tenants at once.
  const [kind, setKind] = useState<InvoiceKind>('monthly');
  const [oneAmount, setOneAmount] = useState(0);
  const [oneDesc, setOneDesc] = useState('');
  const [saveError, setSaveError] = useState('');
  const oneOff = kind !== 'monthly';
  const [rentSettlement, setRentSettlement] = useState<Settlement>('commission');
  const [dueEdited, setDueEdited] = useState(false);
  const [bulkReadings, setBulkReadings] = useState<Record<number, { water?: number; power?: number }>>({});
  const [meteredTenants, setMeteredTenants] = useState<{ id: number; name: string; unit: string; water?: number; power?: number }[]>([]);
  // Due date follows the billing month (the 5th) until the user edits it.
  useEffect(() => { if (!invoiceId && !dueEdited && formData.billingMonth) setFormData(prev => ({ ...prev, dueDate: defaultDueDate(prev.billingMonth) })); }, [formData.billingMonth, dueEdited, invoiceId]);
  // Bulk: metered units need this month's reading.
  useEffect(() => {
    if (formData.tenantId !== ALL_TENANTS_ID || !formData.propertyId) { setMeteredTenants([]); return; }
    void (async () => {
      const [ts, us] = await Promise.all([database.getTenantsByProperty(formData.propertyId), database.getUnitsByProperty(formData.propertyId)]);
      setMeteredTenants(ts.filter(t => t.isActive).flatMap(t => { const c = us.find(u => u.id === t.unitId)?.config; return c && (c.water.has || c.power.has) ? [{ id: t.id, name: t.name, unit: t.unitNumber || '', water: c.water.has ? c.water.reading : undefined, power: c.power.has ? c.power.reading : undefined }] : []; }));
    })();
  }, [formData.tenantId, formData.propertyId]);
  const [otherSettlement, setOtherSettlement] = useState<Settlement | ''>('');
  const rentSettlementField = (
    <label className="block text-sm font-medium text-ink-soft">
      Who gets this rent?
      <select value={rentSettlement} onChange={(e) => setRentSettlement(e.target.value as Settlement)} className="mt-2 w-full px-3 py-2 border border-line-strong rounded-lg">
        <option value="commission">Landlord, less agency commission</option>
        <option value="full">Landlord, settle in full</option>
        <option value="agency">Agency money (not paid to landlord)</option>
      </select>
    </label>
  );
  const otherSettlementField = (
    <label className="block text-sm font-medium text-ink-soft">
      Who gets this charge?
      <select value={otherSettlement} onChange={(e) => setOtherSettlement(e.target.value as Settlement | '')} className="mt-2 w-full px-3 py-2 border border-line-strong rounded-lg">
        <option value="">{oneOff ? 'Choose...' : "Landlord (follows the property's bills setting)"}</option>
        <option value="full">Landlord, settle in full</option>
        <option value="commission">Landlord, less agency commission</option>
        <option value="agency">Agency money (not paid to landlord)</option>
      </select>
    </label>
  );

  const isBulkMode = formData.tenantId === ALL_TENANTS_ID;
  const selectedPropertyForTenant = properties.find(p => p.id === formData.propertyId);
  const isRentOnlyProperty = selectedPropertyForTenant?.billingMode === 'rent_only';

  const stepDefs = oneOff
    ? [{ key: 'property' as const, title: 'One-off Invoice', icon: FileText }]
    : isBulkMode
    ? [
        { key: 'property' as const, title: 'Property & Tenant', icon: FileText },
        { key: 'other' as const, title: 'Other Charges', icon: Calculator },
        { key: 'payment' as const, title: 'Payment Details', icon: CreditCard },
        { key: 'summary' as const, title: 'Summary', icon: Check }
      ]
    : [
        { key: 'property' as const, title: 'Property & Tenant', icon: FileText },
        { key: 'rent' as const, title: 'Rent Details', icon: FileText },
        { key: 'water' as const, title: 'Water Billing', icon: Droplets },
        { key: 'power' as const, title: 'Power Billing', icon: Zap },
        { key: 'other' as const, title: 'Other Charges', icon: Calculator },
        { key: 'payment' as const, title: 'Payment Details', icon: CreditCard },
        { key: 'summary' as const, title: 'Summary', icon: Check }
      ];

  const steps = stepDefs; // kept as `steps` for the progress bar/nav below
  const currentStepKey = stepDefs[currentStep]?.key ?? stepDefs[0].key;

  // If bulk/individual mode changes (tenant selection on step 0) after the
  // user has moved further into the wizard, keep currentStep in range.
  useEffect(() => {
    if (currentStep > stepDefs.length - 1) {
      setCurrentStep(stepDefs.length - 1);
    }
  }, [stepDefs.length, currentStep]);

  // If the selected property has no utility billing at all, tenant selection
  // is always "All Tenants" — there's nothing else to pick.
  useEffect(() => {
    if (isRentOnlyProperty && !oneOff && formData.tenantId !== ALL_TENANTS_ID) {
      setFormData(prev => ({ ...prev, tenantId: ALL_TENANTS_ID }));
    }
  }, [isRentOnlyProperty, oneOff]);

  // Update the updateFormData function
  const updateFormData = (field: keyof FormData, value: any) => {
    setFormData(prev => ({ ...prev, [field]: value }));

    // Clear error for this field
    if (errors[field as keyof FormErrors]) {
      setErrors(prev => ({ ...prev, [field]: undefined }));
    }
  };

  useEffect(() => {
    loadInitialData();
  }, []);

  useEffect(() => {
    if (formData.propertyId) {
      loadTenants();
    }
  }, [formData.propertyId]);

  useEffect(() => {
    if (formData.tenantId) {
      loadTenantDetails();
      loadPreviousReadings();
    }
  }, [formData.tenantId, formData.billingMonth]);

  const loadInitialData = async () => {
    setLoading(true);
    try {
      // Load properties (assuming userId = 1 for demo)
      const propertiesData = await database.getProperties(userId);
      setProperties(propertiesData);

      // If editing existing invoice, load invoice data
      if (invoiceId) {
        const invoice = await database.getInvoiceById(invoiceId);
        if (invoice) {
          await loadInvoiceForEditing(invoice);
        }
      } else {
        // Prepaid: January's invoice is due on 5 January (editable). 5 days after that is grace, then default.
        setFormData(prev => ({ ...prev, dueDate: defaultDueDate(prev.billingMonth || new Date().toISOString().slice(0, 7)) }));
      }
    } catch (error) {
      console.error('Error loading initial data:', error);
    } finally {
      setLoading(false);
    }
  };

  const loadInvoiceForEditing = async (invoice: Invoice) => {
    const property = await database.getPropertyById(invoice.propertyId);
    if (isOneOff(invoice.billingMonth)) {
      const isRent = invoice.rentAmount > 0;
      setKind(isRent ? 'oneoff_rent' : 'oneoff_other');
      setOneAmount(isRent ? invoice.rentAmount : invoice.otherCharges);
      setOneDesc(invoice.otherChargesDescription || '');
    }
    setRentSettlement(invoice.rentSettlement || 'commission');
    setOtherSettlement(invoice.otherSettlement || '');
    //const tenant = await database.getTenantById(invoice.tenantId);
    
    setFormData({
      propertyId: invoice.propertyId,
      tenantId: invoice.tenantId,
      billingMonth: invoice.billingMonth,
      rentAmount: invoice.rentAmount,
      standingFees: 0,
      waterCurrentReading: invoice.waterCurrentReading,
      waterPreviousReading: invoice.waterPreviousReading,
      waterStandingFee: invoice.waterStandingFee,
      waterUnitPrice: invoice.waterUnitPrice,
      includeWaterStanding: invoice.waterStandingFee > 0,
      powerCurrentReading: invoice.powerCurrentReading,
      powerPreviousReading: invoice.powerPreviousReading,
      powerUnitPrice: invoice.powerUnitPrice,
      includePower: invoice.powerUnitPrice > 0,
      otherCharges: invoice.otherCharges,
      otherChargesDescription: invoice.otherChargesDescription || '',
      dueDate: invoice.dueDate || ''
      ,paymentInstructions: getGlobalPaymentInstructions() // Forked from global settings
    });

    // Load tenants for the property
    if (property) {
      const tenantsData = await database.getTenantsByProperty(invoice.propertyId);
      setTenants(tenantsData);
    }
  };

  const loadTenants = async () => {
    if (!formData.propertyId) return;
    
    try {
      const tenantsData = await database.getTenantsByProperty(formData.propertyId);
      setTenants(tenantsData);
      
      // If no tenant selected but we have tenants, and there's an initial tenantId
      if (!formData.tenantId && initialTenantId && tenantsData.some(t => t.id === initialTenantId)) {
        setFormData(prev => ({ ...prev, tenantId: initialTenantId }));
      }
    } catch (error) {
      console.error('Error loading tenants:', error);
    }
  };

  // Replace the existing handleSave function with this updated version:
const handleSave = async () => {
  if (!validateCurrentStep()) return;

  setSaveError('');
  setLoading(true);
  try {
    // New invoices only: pull recent cloud invoices first (e.g. ones created in Samuhia Desk) so the next
    // local ID can't collide with one, and the bulk de-dup sees them.
    if (!invoiceId) {
      await firebaseSyncService.pullBeforeCreate(userId, 'invoices');
    }

    // Bulk path: "All Tenants" was selected — generate one invoice per active
    // tenant, forking each tenant's own rentAmount (never a shared amount),
    // with no water/power metering. otherCharges (if any) applies flatly to
    // every generated invoice, not divided among tenants.
    if (isBulkMode && !invoiceId) {
      const result = await database.createBulkRentInvoices({
        propertyId: formData.propertyId,
        billingMonth: formData.billingMonth,
        dueDate: formData.dueDate,
        otherCharges: formData.otherCharges,
        otherChargesDescription: formData.otherChargesDescription,
        otherSettlement: otherSettlement || null,
        readings: bulkReadings
      });

      if (result.created.length === 0 && result.skipped.length > 0) {
        alert(
          `No invoices were created. ${result.skipped.length} tenant(s) were skipped ` +
          `(most likely already invoiced for this billing month).`
        );
      } else if (result.skipped.length > 0) {
        console.log(`Skipped ${result.skipped.length} tenant(s):`, result.skipped);
      }

      if (onSave && result.created.length > 0) {
        onSave(result.created[result.created.length - 1]);
      } else {
        onNavigate?.('invoices');
      }
      return;
    }

    if (oneOff) {
      const isRent = kind === 'oneoff_rent';
      const data = {
        tenantId: formData.tenantId,
        propertyId: formData.propertyId,
        rentAmount: isRent ? oneAmount : 0,
        otherCharges: isRent ? 0 : oneAmount,
        otherChargesDescription: oneDesc.trim(),
        rentSettlement: isRent ? rentSettlement : null,
        otherSettlement: isRent ? null : otherSettlement || null,
        dueDate: formData.dueDate
      };
      let saved: Invoice;
      if (invoiceId) {
        await database.updateInvoice(invoiceId, data);
        saved = await database.getInvoiceById(invoiceId) as Invoice;
      } else {
        saved = await database.createInvoice({ ...data, id: 0, billingMonth: `ONCE-${Date.now()}` });
      }
      if (onSave) onSave(saved); else onNavigate?.('invoices');
      return;
    }

    // A second monthly invoice for the same tenant+month is dropped by cloud sync, so refuse it visibly.
    if (!invoiceId) {
      const existing = await database.getInvoices({ tenantId: formData.tenantId, billingMonth: formData.billingMonth });
      if (existing.length > 0) {
        throw new Error(`${existing[0].invoiceNumber} already exists for this tenant and month. Use a one-off invoice for extra charges.`);
      }
    }

    const invoiceData: InvoiceInput = {
      id: formData.tenantId,
      tenantId: formData.tenantId,
      propertyId: formData.propertyId,
      billingMonth: formData.billingMonth,
      rentAmount: formData.rentAmount,
      waterCurrentReading: formData.waterCurrentReading,
      waterPreviousReading: formData.waterPreviousReading,
      waterStandingFee: formData.includeWaterStanding ? formData.waterStandingFee : 0,
      waterUnitPrice: formData.waterUnitPrice,
      powerCurrentReading: formData.includePower ? formData.powerCurrentReading : 0,
      powerPreviousReading: formData.includePower ? formData.powerPreviousReading : 0,
      powerUnitPrice: formData.includePower ? formData.powerUnitPrice : 0,
      otherCharges: formData.otherCharges,
      otherChargesDescription: formData.otherChargesDescription,
      dueDate: formData.dueDate,
      rentSettlement,
      otherSettlement: otherSettlement || null
    };

    let savedInvoice: Invoice;
    console.log('INVOICE ID:', invoiceId);
    if (invoiceId) {
      await database.updateInvoice(invoiceId, invoiceData);
      savedInvoice = await database.getInvoiceById(invoiceId) as Invoice;
    } else {
      savedInvoice = await database.createInvoice(invoiceData);
      await database.rollMeterReadings(formData.tenantId, invoiceData.waterCurrentReading, invoiceData.powerCurrentReading);
    }

    // Call onSave if provided, otherwise navigate back to invoices
    if (onSave) {
      onSave(savedInvoice);
    } else {
      onNavigate?.('invoices');
    }
  } catch (error) {
    console.error('Error saving invoice:', error);
    const message = error instanceof Error ? error.message : String(error);
    setSaveError(message);
    alert(`Invoice not saved: ${message}`);
  } finally {
    setLoading(false);
  }
};

  const loadTenantDetails = async () => {
    if (!formData.tenantId || formData.tenantId === ALL_TENANTS_ID) return;

    try {
      const tenant = await database.getTenantById(formData.tenantId);
      if (tenant) {
        setFormData(prev => ({
          ...prev,
          rentAmount: tenant.rentAmount,
          standingFees: tenant.standingFees
        }));
      }
    } catch (error) {
      console.error('Error loading tenant details:', error);
    }
  };

  const loadPreviousReadings = async () => {
    if (!formData.tenantId || formData.tenantId === ALL_TENANTS_ID || !formData.billingMonth) return;

    try {
      // Get previous month's invoice for meter readings
      const previousMonth = getPreviousMonth(formData.billingMonth);
      const previousInvoices = await database.getInvoices({
        tenantId: formData.tenantId,
        billingMonth: previousMonth
      });
      
      if (previousInvoices.length > 0) {
        const lastInvoice = previousInvoices[0];
        setFormData(prev => ({
          ...prev,
          waterPreviousReading: lastInvoice.waterCurrentReading,
          powerPreviousReading: lastInvoice.powerCurrentReading,
          waterUnitPrice: lastInvoice.waterUnitPrice || prev.waterUnitPrice,
          powerUnitPrice: lastInvoice.powerUnitPrice || prev.powerUnitPrice,
          waterStandingFee: lastInvoice.waterStandingFee || prev.waterStandingFee
        }));
      }
      await applyUnitBilling();
    } catch (error) {
      console.error('Error loading previous readings:', error);
    }
  };

  /** Fill prices, standing fee, previous readings and the fixed-fee charges from the tenant's unit + the property (nothing to type per tenant). */
  const applyUnitBilling = async () => {
    const tenant = await database.getTenantById(formData.tenantId);
    if (!tenant?.unitId) return;
    const [unit, prop, units] = await Promise.all([database.getUnitById(tenant.unitId), database.getPropertyById(formData.propertyId), database.getUnitsByProperty(formData.propertyId)]);
    if (!unit || !prop) return;
    const cfg = unit.config ?? emptyUnitConfig();
    const lines = otherChargeLines(cfg, prop.config?.fixedFees ?? [], units.length, units.filter(u => u.status === 'occupied').length);
    setFormData(prev => ({
      ...prev,
      ...(cfg.water.has ? { waterPreviousReading: cfg.water.reading, waterUnitPrice: cfg.water.price, waterStandingFee: cfg.water.standing, includeWaterStanding: cfg.water.standing > 0 } : {}),
      ...(cfg.power.has ? { includePower: true, powerPreviousReading: cfg.power.reading, powerUnitPrice: cfg.power.price } : {}),
      ...(lines.length ? { otherCharges: sumLines(lines), otherChargesDescription: describeLines(lines) } : {})
    }));
    if (lines.length) setOtherSettlement(prev => prev || 'agency');   // fixed-fee money is a pass-through the agent pays to the vendor
  };

  const getPreviousMonth = (monthString: string) => {
    const date = new Date(monthString + '-01');
    date.setMonth(date.getMonth() - 1);
    return date.toISOString().slice(0, 7);
  };

  const calculateTotals = () => {
    const waterConsumption = Math.max(0, formData.waterCurrentReading - formData.waterPreviousReading);
    const waterAmount = Math.round(waterConsumption * formData.waterUnitPrice) +
                       (formData.includeWaterStanding ? formData.waterStandingFee : 0);
    
    const powerConsumption = Math.max(0, formData.powerCurrentReading - formData.powerPreviousReading);
    const powerAmount = formData.includePower ? Math.round(powerConsumption * formData.powerUnitPrice) : 0;
    
    const totalAmount = formData.rentAmount + waterAmount + powerAmount + formData.otherCharges;
    
    return {
      waterConsumption,
      waterAmount,
      powerConsumption,
      powerAmount,
      totalAmount
    };
  };

  const validateCurrentStep = (): boolean => {
    const newErrors: FormErrors = {};

    switch (currentStepKey) {
      case 'property': // Property & Tenant
        if (!formData.propertyId) newErrors.propertyId = 'Please select a property';
        if (!formData.tenantId) newErrors.tenantId = 'Please select a tenant';
        if (!oneOff && !formData.billingMonth) newErrors.billingMonth = 'Please select billing month';
        if (oneOff) {
          if (formData.tenantId === ALL_TENANTS_ID) newErrors.tenantId = 'Please select a tenant';
          if (!(oneAmount > 0)) newErrors.rentAmount = 'Amount must be greater than 0';
          if (kind === 'oneoff_other' && !oneDesc.trim()) newErrors.otherCharges = 'Please describe the charge';
          if (!formData.dueDate) newErrors.dueDate = 'Please select a due date';
          if (kind === 'oneoff_other' && !otherSettlement) newErrors.otherCharges = 'Describe the charge and choose who gets it';
        }
        break;

      case 'rent': // Rent Details (individual-tenant mode only)
        if (formData.rentAmount <= 0) newErrors.rentAmount = 'Rent amount must be greater than 0';
        break;

      case 'water': // Water Billing (individual-tenant mode only)
        if (formData.waterCurrentReading < formData.waterPreviousReading) {
          newErrors.waterCurrentReading = 'Current reading cannot be less than previous reading';
        }
        if (formData.waterUnitPrice < 0) newErrors.waterUnitPrice = 'Unit price cannot be negative';
        break;

      case 'power': // Power Billing (individual-tenant mode only)
        if (formData.includePower) {
          if (formData.powerCurrentReading < formData.powerPreviousReading) {
            newErrors.powerCurrentReading = 'Current reading cannot be less than previous reading';
          }
          if (formData.powerUnitPrice <= 0) newErrors.powerUnitPrice = 'Unit price must be greater than 0';
        }
        break;

      case 'other': // Other Charges
        if (formData.otherCharges < 0) newErrors.otherCharges = 'Other charges cannot be negative';
        break;

      case 'payment': // Payment Details
        if (!formData.dueDate) newErrors.dueDate = 'Please select a due date';
        break;
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleNext = () => {
    if (validateCurrentStep() && currentStep < stepDefs.length - 1) {
      setCurrentStep(currentStep + 1);
    }
  };

  const handlePrevious = () => {
    if (currentStep > 0) {
      setCurrentStep(currentStep - 1);
    }
  };

  // const updateFormData = (field: keyof FormData, value: any) => {
  //   setFormData(prev => ({ ...prev, [field]: value }));
  //   // Clear error for this field
  //   if (errors[field as keyof FormErrors]) {
  //     setErrors(prev => ({ ...prev, [field]: undefined }));
  //   }
  // };

  const selectedProperty = selectedPropertyForTenant;
  const selectedTenant = tenants.find(t => t.id === formData.tenantId);
  const totals = calculateTotals();

  const renderStep = () => {
    switch (currentStepKey) {
      case 'property': // Property & Tenant Selection
        return (
          <div className="space-y-6">
            <div>
              <label className="block text-sm font-medium text-ink-soft mb-2">
                Invoice Type
              </label>
              <select
                value={kind}
                disabled={!!invoiceId}
                onChange={(e) => {
                  setKind(e.target.value as InvoiceKind);
                  setErrors({});
                  if (formData.tenantId === ALL_TENANTS_ID) updateFormData('tenantId', 0);
                }}
                className="w-full px-3 py-2 border border-line-strong rounded-lg"
              >
                <option value="monthly">Monthly rent and utilities</option>
                <option value="oneoff_rent">Rent, not tied to a month</option>
                <option value="oneoff_other">Non-rent charge, not tied to a month</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-ink-soft mb-2">
                Property *
              </label>
              <select
                value={formData.propertyId || ''}
                onChange={(e) => updateFormData('propertyId', parseInt(e.target.value))}
                className={`w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 ${
                  errors.propertyId ? 'border-red-500' : 'border-line-strong'
                }`}
                disabled={!!initialPropertyId}
              >
                <option value="">Select a property</option>
                {properties.map(property => (
                  <option key={property.id} value={property.id}>
                    {property.name}
                  </option>
                ))}
              </select>
              {errors.propertyId && (
                <p className="text-red-500 text-sm mt-1">{errors.propertyId}</p>
              )}
            </div>

            <div>
              <label className="block text-sm font-medium text-ink-soft mb-2">
                Tenant *
              </label>
              <select
                value={formData.tenantId || ''}
                onChange={(e) => updateFormData('tenantId', parseInt(e.target.value))}
                className={`w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 ${
                  errors.tenantId ? 'border-red-500' : 'border-line-strong'
                }`}
                disabled={!formData.propertyId || !!initialTenantId || (isRentOnlyProperty && !oneOff)}
              >
                <option value="">Select a tenant</option>
                {!oneOff && <option value={ALL_TENANTS_ID}>All Tenants</option>}
                {(oneOff || !isRentOnlyProperty) && tenants.map(tenant => (
                  <option key={tenant.id} value={tenant.id}>
                    {tenant.name} {tenant.unitNumber && `(Unit ${tenant.unitNumber})`}
                  </option>
                ))}
              </select>
              {errors.tenantId && (
                <p className="text-red-500 text-sm mt-1">{errors.tenantId}</p>
              )}
              {isRentOnlyProperty && !oneOff && (
                <p className="text-ink-subtle text-xs mt-1">
                  This property is billed as rent only, so invoices are always generated for all tenants at once.
                </p>
              )}
            </div>

            {isBulkMode && (
              <div className="bg-purple-50 dark:bg-purple-500/10 p-4 rounded-lg">
                <div className="flex items-start gap-2">
                  <Users className="w-5 h-5 text-purple-500 mt-0.5 flex-shrink-0" />
                  <div>
                    <h4 className="font-medium text-purple-900 dark:text-purple-300 mb-1">Creating invoices for all tenants</h4>
                    <p className="text-purple-700 dark:text-purple-300 text-sm">
                      One invoice is generated per active tenant from the unit's own set-up: rent, water/power prices and
                      standing fees, and fixed fees (unit and property) are filled in for you. Enter this month's meter
                      readings below for metered units; a unit without a reading is billed no consumption. Tenants who
                      already have an invoice for this billing month are skipped.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {isBulkMode && meteredTenants.length > 0 && (
              <div className="border border-line rounded-lg p-3">
                <h4 className="font-medium text-sm mb-2">Meter readings for {formData.billingMonth}</h4>
                <div className="grid grid-cols-[1fr_110px_110px] gap-2 text-xs text-ink-subtle mb-1"><span>Tenant / unit</span><span>Water (last)</span><span>Power (last)</span></div>
                {meteredTenants.map((t) => (
                  <div key={t.id} className="grid grid-cols-[1fr_110px_110px] gap-2 items-center mb-1.5">
                    <span className="text-sm truncate">{t.name} <span className="text-ink-subtle">{t.unit}</span></span>
                    {t.water !== undefined ? <input type="number" min={t.water} className="px-2 py-1.5 border border-line rounded-lg text-sm" placeholder={String(t.water)} value={bulkReadings[t.id]?.water ?? ''} onChange={(e) => setBulkReadings(r => ({ ...r, [t.id]: { ...r[t.id], water: e.target.value === '' ? undefined : Number(e.target.value) } }))} /> : <span className="text-xs text-ink-subtle">-</span>}
                    {t.power !== undefined ? <input type="number" min={t.power} className="px-2 py-1.5 border border-line rounded-lg text-sm" placeholder={String(t.power)} value={bulkReadings[t.id]?.power ?? ''} onChange={(e) => setBulkReadings(r => ({ ...r, [t.id]: { ...r[t.id], power: e.target.value === '' ? undefined : Number(e.target.value) } }))} /> : <span className="text-xs text-ink-subtle">-</span>}
                  </div>
                ))}
              </div>
            )}

            {oneOff && (
              <>
                <label className="block text-sm font-medium text-ink-soft">
                  Amount (KES) *
                  <input type="number" value={oneAmount || ''} onChange={(e) => setOneAmount(parseFloat(e.target.value) || 0)}
                    className="mt-2 w-full px-3 py-2 border border-line-strong rounded-lg" placeholder="0.00" />
                </label>
                {errors.rentAmount && <p className="text-red-500 text-sm">{errors.rentAmount}</p>}
                <label className="block text-sm font-medium text-ink-soft">
                  Description {kind === 'oneoff_other' && '*'}
                  <input type="text" value={oneDesc} onChange={(e) => setOneDesc(e.target.value)}
                    className="mt-2 w-full px-3 py-2 border border-line-strong rounded-lg"
                    placeholder={kind === 'oneoff_rent' ? 'e.g. Rent deposit, 10 days pro-rata' : 'e.g. Repairs, penalty, service fee'} />
                </label>
                {kind === 'oneoff_rent' ? rentSettlementField : otherSettlementField}
                {errors.otherCharges && <p className="text-red-500 text-sm">{errors.otherCharges}</p>}
                <label className="block text-sm font-medium text-ink-soft">
                  Due Date *
                  <input type="date" value={formData.dueDate} onChange={(e) => { setDueEdited(true); updateFormData('dueDate', e.target.value); }}
                    className="mt-2 w-full px-3 py-2 border border-line-strong rounded-lg" />
                </label>
                {errors.dueDate && <p className="text-red-500 text-sm">{errors.dueDate}</p>}
              </>
            )}

            {!oneOff && <div>
              <label className="block text-sm font-medium text-ink-soft mb-2">
                Billing Month *
              </label>
              <input
                type="month"
                value={formData.billingMonth}
                onChange={(e) => updateFormData('billingMonth', e.target.value)}
                className={`w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 ${
                  errors.billingMonth ? 'border-red-500' : 'border-line-strong'
                }`}
              />
              {errors.billingMonth && (
                <p className="text-red-500 text-sm mt-1">{errors.billingMonth}</p>
              )}
            </div>}

            {!oneOff && selectedProperty && selectedTenant && (
              <div className="bg-blue-50 dark:bg-blue-500/10 p-4 rounded-lg">
                <h4 className="font-medium text-blue-900 dark:text-blue-300 mb-2">Selected Details</h4>
                <p className="text-blue-700 dark:text-blue-300 text-sm">Property: {selectedProperty.name}</p>
                <p className="text-blue-700 dark:text-blue-300 text-sm">Tenant: {selectedTenant.name}</p>
                <p className="text-blue-700 dark:text-blue-300 text-sm">Month: {new Date(formData.billingMonth).toLocaleString('default', { month: 'long', year: 'numeric' })}</p>
              </div>
            )}
          </div>
        );

      case 'rent': // Rent Details
        return (
          <div className="space-y-6">
            <div>
              <label className="block text-sm font-medium text-ink-soft mb-2">
                Monthly Rent *
              </label>
              <div className="relative">
                <span className="absolute left-3 top-2 text-ink-subtle">KES</span>
                <input
                  type="number"
                  value={formData.rentAmount}
                  onChange={(e) => updateFormData('rentAmount', parseFloat(e.target.value) || 0)}
                  className={`w-full pl-12 pr-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 ${
                    errors.rentAmount ? 'border-red-500' : 'border-line-strong'
                  }`}
                  placeholder="0.00"
                />
              </div>
              {errors.rentAmount && (
                <p className="text-red-500 text-sm mt-1">{errors.rentAmount}</p>
              )}
            </div>

            <div>
              <label className="block text-sm font-medium text-ink-soft mb-2">
                Standing Fees
              </label>
              <div className="relative">
                <span className="absolute left-3 top-2 text-ink-subtle">KES</span>
                <input
                  type="number"
                  value={formData.standingFees}
                  onChange={(e) => updateFormData('standingFees', parseFloat(e.target.value) || 0)}
                  className="w-full pl-12 pr-3 py-2 border border-line-strong rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  placeholder="0.00"
                />
              </div>
              <p className="text-ink-subtle text-sm mt-1">Additional monthly charges</p>
            </div>

            {rentSettlementField}

            {selectedTenant && (
              <div className="bg-green-50 dark:bg-green-500/10 p-4 rounded-lg">
                <h4 className="font-medium text-green-900 dark:text-green-300 mb-2">Tenant Information</h4>
                <p className="text-green-700 dark:text-green-300 text-sm">Default Rent: KES {selectedTenant.rentAmount.toLocaleString()}</p>
                <p className="text-green-700 dark:text-green-300 text-sm">Standing Fees: KES {selectedTenant.standingFees.toLocaleString()}</p>
                {selectedTenant.leaseStart && (
                  <p className="text-green-700 dark:text-green-300 text-sm">Lease Start: {new Date(selectedTenant.leaseStart).toLocaleDateString()}</p>
                )}
              </div>
            )}
          </div>
        );

      case 'water': // Water Billing
        return (
          <div className="space-y-6">
            <div className="flex items-center gap-2 mb-4">
              <Droplets className="w-5 h-5 text-blue-500" />
              <h3 className="text-lg font-medium">Water Billing</h3>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-ink-soft mb-2">
                  Previous Reading
                </label>
                <input
                  type="number"
                  value={formData.waterPreviousReading}
                  onChange={(e) => updateFormData('waterPreviousReading', parseFloat(e.target.value) || 0)}
                  className="w-full px-3 py-2 border border-line-strong rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  placeholder="0"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-ink-soft mb-2">
                  Current Reading *
                </label>
                <input
                  type="number"
                  value={formData.waterCurrentReading}
                  onChange={(e) => updateFormData('waterCurrentReading', parseFloat(e.target.value) || 0)}
                  className={`w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 ${
                    errors.waterCurrentReading ? 'border-red-500' : 'border-line-strong'
                  }`}
                  placeholder="0"
                />
                {errors.waterCurrentReading && (
                  <p className="text-red-500 text-sm mt-1">{errors.waterCurrentReading}</p>
                )}
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-ink-soft mb-2">
                Unit Price (KES per unit)
              </label>
              <input
                type="number"
                step="0.01"
                value={formData.waterUnitPrice}
                onChange={(e) => updateFormData('waterUnitPrice', parseFloat(e.target.value) || 0)}
                className={`w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 ${
                  errors.waterUnitPrice ? 'border-red-500' : 'border-line-strong'
                }`}
                placeholder="0.00"
              />
              {errors.waterUnitPrice && (
                <p className="text-red-500 text-sm mt-1">{errors.waterUnitPrice}</p>
              )}
            </div>

            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                id="includeWaterStanding"
                checked={formData.includeWaterStanding}
                onChange={(e) => updateFormData('includeWaterStanding', e.target.checked)}
                className="w-4 h-4 text-blue-600 dark:text-blue-400 rounded focus:ring-blue-500"
              />
              <label htmlFor="includeWaterStanding" className="text-sm font-medium text-ink-soft">
                Include standing fee
              </label>
            </div>

            {formData.includeWaterStanding && (
              <div>
                <label className="block text-sm font-medium text-ink-soft mb-2">
                  Standing Fee (KES)
                </label>
                <input
                  type="number"
                  value={formData.waterStandingFee}
                  onChange={(e) => updateFormData('waterStandingFee', parseFloat(e.target.value) || 0)}
                  className="w-full px-3 py-2 border border-line-strong rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  placeholder="0.00"
                />
              </div>
            )}

            <div className="bg-blue-50 dark:bg-blue-500/10 p-4 rounded-lg">
              <h4 className="font-medium text-blue-900 dark:text-blue-300 mb-2">Water Bill Calculation</h4>
              <p className="text-blue-700 dark:text-blue-300 text-sm">Consumption: {totals.waterConsumption} units</p>
              <p className="text-blue-700 dark:text-blue-300 text-sm">Amount: KES {totals.waterAmount.toLocaleString()}</p>
            </div>
          </div>
        );

      case 'power': // Power Billing
        return (
          <div className="space-y-6">
            <div className="flex items-center gap-2 mb-4">
              <Zap className="w-5 h-5 text-yellow-500" />
              <h3 className="text-lg font-medium">Power Billing</h3>
            </div>

            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                id="includePower"
                checked={formData.includePower}
                onChange={(e) => updateFormData('includePower', e.target.checked)}
                className="w-4 h-4 text-blue-600 dark:text-blue-400 rounded focus:ring-blue-500"
              />
              <label htmlFor="includePower" className="text-sm font-medium text-ink-soft">
                Include power billing
              </label>
            </div>

            {formData.includePower && (
              <>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-ink-soft mb-2">
                      Previous Reading
                    </label>
                    <input
                      type="number"
                      value={formData.powerPreviousReading}
                      onChange={(e) => updateFormData('powerPreviousReading', parseFloat(e.target.value) || 0)}
                      className="w-full px-3 py-2 border border-line-strong rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                      placeholder="0"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-ink-soft mb-2">
                      Current Reading *
                    </label>
                    <input
                      type="number"
                      value={formData.powerCurrentReading}
                      onChange={(e) => updateFormData('powerCurrentReading', parseFloat(e.target.value) || 0)}
                      className={`w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 ${
                        errors.powerCurrentReading ? 'border-red-500' : 'border-line-strong'
                      }`}
                      placeholder="0"
                    />
                    {errors.powerCurrentReading && (
                      <p className="text-red-500 text-sm mt-1">{errors.powerCurrentReading}</p>
                    )}
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-medium text-ink-soft mb-2">
                    Unit Price (KES per kWh) *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={formData.powerUnitPrice}
                    onChange={(e) => updateFormData('powerUnitPrice', parseFloat(e.target.value) || 0)}
                    className={`w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 ${
                      errors.powerUnitPrice ? 'border-red-500' : 'border-line-strong'
                    }`}
                    placeholder="0.00"
                  />
                  {errors.powerUnitPrice && (
                    <p className="text-red-500 text-sm mt-1">{errors.powerUnitPrice}</p>
                  )}
                </div>

                <div className="bg-yellow-50 dark:bg-yellow-500/10 p-4 rounded-lg">
                  <h4 className="font-medium text-yellow-900 dark:text-yellow-300 mb-2">Power Bill Calculation</h4>
                  <p className="text-yellow-700 dark:text-yellow-300 text-sm">Consumption: {totals.powerConsumption} kWh</p>
                  <p className="text-yellow-700 dark:text-yellow-300 text-sm">Amount: KES {totals.powerAmount.toLocaleString()}</p>
                </div>
              </>
            )}

            {!formData.includePower && (
              <div className="text-center py-8 text-ink-subtle">
                <Zap className="w-12 h-12 mx-auto mb-2 text-ink-faint" />
                <p>Power billing is optional for this invoice</p>
              </div>
            )}
          </div>
        );

      case 'other': // Other Charges
        return (
          <div className="space-y-6">
            <div className="flex items-center gap-2 mb-4">
              <Calculator className="w-5 h-5 text-green-500" />
              <h3 className="text-lg font-medium">Other Charges</h3>
            </div>

            <div>
              <label className="block text-sm font-medium text-ink-soft mb-2">
                Amount (KES)
              </label>
              <input
                type="number"
                value={formData.otherCharges}
                onChange={(e) => updateFormData('otherCharges', parseFloat(e.target.value) || 0)}
                className={`w-full px-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 ${
                  errors.otherCharges ? 'border-red-500' : 'border-line-strong'
                }`}
                placeholder="0.00"
              />
              {errors.otherCharges && (
                <p className="text-red-500 text-sm mt-1">{errors.otherCharges}</p>
              )}
            </div>

            <div>
              <label className="block text-sm font-medium text-ink-soft mb-2">
                Description
              </label>
              <textarea
                value={formData.otherChargesDescription}
                onChange={(e) => updateFormData('otherChargesDescription', e.target.value)}
                className="w-full px-3 py-2 border border-line-strong rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 resize-none"
                rows={3}
                placeholder="e.g., Late payment fee, Maintenance charge, etc."
              />
            </div>

            {otherSettlementField}

            <div className="bg-surface-muted p-4 rounded-lg">
              <h4 className="font-medium text-ink-soft mb-2">Common Charges</h4>
              <div className="grid grid-cols-2 gap-2 text-sm">
                <button
                  type="button"
                  onClick={() => {
                    updateFormData('otherCharges', 500);
                    updateFormData('otherChargesDescription', 'Late payment fee');
                  }}
                  className="text-left p-2 hover:bg-surface-sunken rounded"
                >
                  Late payment fee (KES 500)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    updateFormData('otherCharges', 1000);
                    updateFormData('otherChargesDescription', 'Maintenance charge');
                  }}
                  className="text-left p-2 hover:bg-surface-sunken rounded"
                >
                  Maintenance (KES 1,000)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    updateFormData('otherCharges', 200);
                    updateFormData('otherChargesDescription', 'Security fee');
                  }}
                  className="text-left p-2 hover:bg-surface-sunken rounded"
                >
                  Security fee (KES 200)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    updateFormData('otherCharges', 300);
                    updateFormData('otherChargesDescription', 'Garbage collection');
                  }}
                  className="text-left p-2 hover:bg-surface-sunken rounded"
                >
                  Garbage (KES 300)
                </button>
              </div>
            </div>

            {formData.otherCharges > 0 && (
              <div className="bg-green-50 dark:bg-green-500/10 p-4 rounded-lg">
                <h4 className="font-medium text-green-900 dark:text-green-300 mb-2">Additional Charges</h4>
                <p className="text-green-700 dark:text-green-300 text-sm">Amount: KES {formData.otherCharges.toLocaleString()}</p>
                {formData.otherChargesDescription && (
                  <p className="text-green-700 dark:text-green-300 text-sm">Description: {formData.otherChargesDescription}</p>
                )}
                {isBulkMode && (
                  <p className="text-green-700 dark:text-green-300 text-xs mt-2">
                    This amount will be added to every tenant's invoice — it is not split between tenants.
                  </p>
                )}
              </div>
            )}
          </div>
        );

      case 'payment': // Payment Details (read-only fork of global settings)
        return (
          <div className="space-y-6">
            <div className="flex items-center gap-2 mb-4">
              <CreditCard className="w-5 h-5 text-purple-500" />
              <h3 className="text-lg font-medium">Payment Instructions</h3>
            </div>

            <div className="bg-blue-50 dark:bg-blue-500/10 p-4 rounded-lg">
              <div className="flex items-start gap-2">
                <Info className="w-5 h-5 text-blue-500 mt-0.5 flex-shrink-0" />
                <div>
                  <h4 className="font-medium text-blue-900 dark:text-blue-300 mb-1">Managed in Settings</h4>
                  <p className="text-blue-700 dark:text-blue-300 text-sm">
                    Payment instructions are set once in your Profile and automatically included on every
                    invoice you create. To change them, update your Profile settings — not this invoice.
                  </p>
                </div>
              </div>
            </div>

            {hasAnyPaymentInstructions(formData.paymentInstructions) ? (
              <div className="bg-purple-50 dark:bg-purple-500/10 p-4 rounded-lg">
                <h4 className="font-medium text-purple-900 dark:text-purple-300 mb-2">This invoice will include:</h4>
                <div className="text-purple-700 dark:text-purple-300 text-sm space-y-1">
                  {formData.paymentInstructions.mpesaTillNumber && (
                    <p>• M-Pesa Till Number: {formData.paymentInstructions.mpesaTillNumber}</p>
                  )}
                  {formData.paymentInstructions.bankName && formData.paymentInstructions.accountNumber && (
                    <p>• Bank Transfer: {formData.paymentInstructions.bankName} - Account: {formData.paymentInstructions.accountNumber}</p>
                  )}
                  {formData.paymentInstructions.customInstructions && (
                    <p>• {formData.paymentInstructions.customInstructions}</p>
                  )}
                </div>
              </div>
            ) : (
              <div className="bg-surface-muted p-4 rounded-lg flex items-start gap-2">
                <Settings className="w-5 h-5 text-ink-faint mt-0.5 flex-shrink-0" />
                <div>
                  <h4 className="font-medium text-ink-soft mb-1">No payment instructions set yet</h4>
                  <p className="text-ink-subtle text-sm">
                    This invoice will be created without payment details. Add them in Profile settings and
                    they'll automatically apply to future invoices.
                  </p>
                </div>
              </div>
            )}

            <div>
              <label className="block text-sm font-medium text-ink-soft mb-2">
                Due Date *
              </label>
              <div className="relative">
                <Calendar className="absolute left-3 top-2.5 w-4 h-4 text-ink-faint" />
                <input
                  type="date"
                  value={formData.dueDate}
                  onChange={(e) => { setDueEdited(true); updateFormData('dueDate', e.target.value); }}
                  className={`w-full pl-10 pr-3 py-2 border rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 ${
                    errors.dueDate ? 'border-red-500' : 'border-line-strong'
                  }`}
                />
              </div>
              {errors.dueDate && (
                <p className="text-red-500 text-sm mt-1">{errors.dueDate}</p>
              )}
            </div>
          </div>
        );

        case 'summary': // Summary
        return (
          <div className="space-y-6">
            <div className="flex items-center gap-2 mb-4">
              <Check className="w-5 h-5 text-green-500" />
              <h3 className="text-lg font-medium">Invoice Summary</h3>
            </div>

            <div className="bg-surface border border-line rounded-lg overflow-hidden">
              <div className="bg-surface-muted px-4 py-3 border-b">
                <h4 className="font-medium text-ink">Invoice Details</h4>
              </div>
              <div className="p-4 space-y-3">
                <div className="flex justify-between">
                  <span className="text-ink-muted">Property:</span>
                  <span className="font-medium">{selectedProperty?.name}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-ink-muted">Tenant:</span>
                  <span className="font-medium">
                    {isBulkMode ? `All active tenants (${tenants.filter(t => t.isActive).length})` : selectedTenant?.name}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-ink-muted">Billing Month:</span>
                  <span className="font-medium">
                    {new Date(formData.billingMonth).toLocaleString('default', { month: 'long', year: 'numeric' })}
                  </span>
                </div>
              </div>
            </div>

            <div className="bg-surface border border-line rounded-lg overflow-hidden">
              <div className="bg-surface-muted px-4 py-3 border-b">
                <h4 className="font-medium text-ink">Charges Breakdown</h4>
              </div>
              <div className="p-4 space-y-3">
                {isBulkMode ? (
                  <>
                    <div className="flex justify-between">
                      <span className="text-ink-muted">Monthly Rent:</span>
                      <span className="font-medium">Each tenant's own rent amount</span>
                    </div>
                    {formData.otherCharges > 0 && (
                      <div>
                        <div className="flex justify-between">
                          <span className="text-ink-muted">Other Charges (per tenant):</span>
                          <span className="font-medium">KES {formData.otherCharges.toLocaleString()}</span>
                        </div>
                        {formData.otherChargesDescription && (
                          <div className="text-xs text-ink-subtle ml-4">
                            {formData.otherChargesDescription}
                          </div>
                        )}
                      </div>
                    )}
                    <p className="text-xs text-ink-subtle">
                      Each tenant's invoice total is their own rent{formData.otherCharges > 0 ? ' plus the other charges above' : ''}. Water and power are not included.
                    </p>
                  </>
                ) : (
                  <>
                    <div className="flex justify-between">
                      <span className="text-ink-muted">Monthly Rent:</span>
                      <span className="font-medium">KES {formData.rentAmount.toLocaleString()}</span>
                    </div>

                    {totals.waterAmount > 0 && (
                      <div>
                        <div className="flex justify-between">
                          <span className="text-ink-muted">Water Bill:</span>
                          <span className="font-medium">KES {totals.waterAmount.toLocaleString()}</span>
                        </div>
                        <div className="text-xs text-ink-subtle ml-4">
                          {totals.waterConsumption} units @ KES {formData.waterUnitPrice}
                          {formData.includeWaterStanding && ` + KES ${formData.waterStandingFee} standing fee`}
                        </div>
                      </div>
                    )}

                    {formData.includePower && totals.powerAmount > 0 && (
                      <div>
                        <div className="flex justify-between">
                          <span className="text-ink-muted">Power Bill:</span>
                          <span className="font-medium">KES {totals.powerAmount.toLocaleString()}</span>
                        </div>
                        <div className="text-xs text-ink-subtle ml-4">
                          {totals.powerConsumption} kWh @ KES {formData.powerUnitPrice}
                        </div>
                      </div>
                    )}

                    {formData.otherCharges > 0 && (
                      <div>
                        <div className="flex justify-between">
                          <span className="text-ink-muted">Other Charges:</span>
                          <span className="font-medium">KES {formData.otherCharges.toLocaleString()}</span>
                        </div>
                        {formData.otherChargesDescription && (
                          <div className="text-xs text-ink-subtle ml-4">
                            {formData.otherChargesDescription}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="border-t pt-3">
                      <div className="flex justify-between text-lg font-semibold">
                        <span>Total Amount:</span>
                        <span className="text-blue-600 dark:text-blue-400">KES {totals.totalAmount.toLocaleString()}</span>
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>

            {hasAnyPaymentInstructions(formData.paymentInstructions) && (
              <div className="bg-surface border border-line rounded-lg overflow-hidden">
                <div className="bg-surface-muted px-4 py-3 border-b">
                  <h4 className="font-medium text-ink">Payment Instructions</h4>
                </div>
                <div className="p-4 space-y-2 text-sm">
                  {formData.paymentInstructions.mpesaTillNumber && (
                    <p><span className="font-medium">M-Pesa Till:</span> {formData.paymentInstructions.mpesaTillNumber}</p>
                  )}
                  {formData.paymentInstructions.bankName && formData.paymentInstructions.accountNumber && (
                    <p><span className="font-medium">Bank Transfer:</span> {formData.paymentInstructions.bankName} - {formData.paymentInstructions.accountNumber}</p>
                  )}
                  {formData.paymentInstructions.customInstructions && (
                    <p><span className="font-medium">Additional:</span> {formData.paymentInstructions.customInstructions}</p>
                  )}
                </div>
              </div>
            )}

            <div className="bg-blue-50 dark:bg-blue-500/10 p-4 rounded-lg">
              <div className="flex items-start gap-2">
                <Info className="w-5 h-5 text-blue-500 mt-0.5 flex-shrink-0" />
                <div>
                  <h4 className="font-medium text-blue-900 dark:text-blue-300 mb-1">Ready to Create {isBulkMode ? 'Invoices' : 'Invoice'}</h4>
                  <p className="text-blue-700 dark:text-blue-300 text-sm">
                    {isBulkMode
                      ? 'Review the details above. One invoice will be created for each active tenant using their own rent amount.'
                      : 'Review all details above. Once saved, you can edit the invoice later if needed. The tenant will be able to view and pay this invoice.'}
                  </p>
                </div>
              </div>
            </div>
          </div>
        );

      default:
        return null;
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-surface-muted flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto"></div>
          <p className="mt-4 text-ink-muted">Loading...</p>
        </div>
      </div>
    );
  }

  // Replace the main return statement with this conditional layout:
return (
  <div className={isModal 
      ? "ui-modal-page" 
      : "min-h-screen bg-surface-muted"}>
    {/* Header */}
    <div className={`bg-surface shadow-sm ${isModal ? 'flex-shrink-0 border-b border-line' : ''}`}>
      <div className="max-w-4xl mx-auto px-4 py-3 sm:py-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <button
              onClick={() => setShowDiscardDialog(true)}
              className="p-2 hover:bg-surface-sunken rounded-lg"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <h1 className="truncate text-lg sm:text-xl font-semibold text-ink">
              {invoiceId ? 'Edit Invoice' : 'Create New Invoice'}
            </h1>
          </div>
          <div className="shrink-0 text-xs sm:text-sm text-ink-subtle">
            Step {currentStep + 1} of {steps.length}
          </div>
        </div>
      </div>
    </div>

    {/* Progress Bar */}
    <div className={`bg-surface border-b ${isModal ? 'flex-shrink-0' : ''}`}>
      <div className="max-w-4xl mx-auto px-4 py-4">
        <div className="flex items-center justify-between mb-2">
          {steps.map((step, index) => (
            <div key={index} className="flex items-center">
              <div
                className={`flex items-center justify-center w-8 h-8 rounded-full ${
                  index <= currentStep
                    ? 'bg-blue-600 text-white'
                    : 'bg-track text-ink-subtle'
                }`}
              >
                {index < currentStep ? (
                  <Check className="w-4 h-4" />
                ) : (
                  <step.icon className="w-4 h-4" />
                )}
              </div>
              {index < steps.length - 1 && (
                <div
                  className={`w-full h-1 mx-2 ${
                    index < currentStep ? 'bg-blue-600' : 'bg-track'
                  }`}
                />
              )}
            </div>
          ))}
        </div>
        <div className="flex justify-between text-xs text-ink-subtle">
          {steps.map((step, index) => (
            <span key={index} className={index <= currentStep ? 'text-blue-600 dark:text-blue-400' : ''}>
              {step.title}
            </span>
          ))}
        </div>
      </div>
    </div>

    {/* Content */}
    <div className={`${isModal ? 'min-h-0 flex-1 overflow-y-auto overscroll-contain' : 'flex-grow'}`}>
      <div className="max-w-2xl mx-auto px-4 py-4 sm:py-8">
        <div className="bg-surface rounded-lg shadow-sm p-4 sm:p-6">
          {renderStep()}
          {saveError && <p role="alert" className="mt-4 text-red-500 text-sm">{saveError}</p>}
        </div>
      </div>
    </div>

    {/* Navigation */}
    <div className={`bg-surface border-t shadow-lg ${isModal ? 'flex-shrink-0 pb-[env(safe-area-inset-bottom,0px)]' : 'fixed bottom-0 left-0 right-0'}`}>
      <div className="max-w-2xl mx-auto px-4 py-4">
        <div className="flex justify-between">
          <button
            onClick={handlePrevious}
            disabled={currentStep === 0}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg ${
              currentStep === 0
                ? 'text-ink-faint cursor-not-allowed'
                : 'text-ink-muted hover:bg-surface-muted'
            }`}
          >
            <ChevronLeft className="w-4 h-4" />
            Previous
          </button>

          {currentStep === steps.length - 1 ? (
            <button
              onClick={handleSave}
              disabled={loading}
              className="flex items-center gap-2 bg-blue-600 text-white px-6 py-2 rounded-lg hover:bg-blue-700 disabled:opacity-50"
            >
              <Save className="w-4 h-4" />
              {loading ? 'Saving...' : (invoiceId ? 'Update Invoice' : (isBulkMode ? 'Create Invoices' : 'Create Invoice'))}
            </button>
          ) : (
            <button
              onClick={handleNext}
              className="flex items-center gap-2 bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700"
            >
              Next
              <ChevronRight className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>
    </div>

    {/* Discard Dialog */}
    {showDiscardDialog && (
      <div className="ui-modal-backdrop z-[110]" role="alertdialog" aria-modal="true" aria-label="Discard changes">
        <div className="ui-modal ui-modal-sm">
          <div className="ui-modal-body">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 shrink-0 bg-red-100 dark:bg-red-500/15 rounded-full flex items-center justify-center">
                <AlertCircle className="w-5 h-5 text-red-600 dark:text-red-400" />
              </div>
              <h3 className="text-lg font-semibold">Discard Changes?</h3>
            </div>
            <p className="text-ink-muted mb-6">
              Are you sure you want to discard this invoice? All entered data will be lost.
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => setShowDiscardDialog(false)}
                className="flex-1 px-4 py-2 border border-line-strong text-ink-soft rounded-lg hover:bg-surface-muted"
              >
                Continue Editing
              </button>
              <button
                onClick={() => {
                  setShowDiscardDialog(false);
                  onCancel?.();
                }}
                className="flex-1 px-4 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700"
              >
                Discard
              </button>
            </div>
          </div>
        </div>
      </div>
    )}
  </div>
);
};

export default AddInvoice;

