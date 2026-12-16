import { isEnterpriseTier } from '../../services/tier';
import PageHeader, { HeaderAction } from '../../components/ui/PageHeader';
import React, { useState, useEffect, useMemo } from 'react';
import { useOfficeFilter } from '../../components/shell/officeFilterCtx';
import { 
  Search, 
  Filter, 
  Plus, 
  Download, 
  Calendar,
  ChevronLeft,
  ChevronRight,
  FileText,
  RefreshCw,
  Share,
  Eye,
  CheckCircle,
  Clock,
  AlertCircle
} from 'lucide-react';
import { database, type InvoiceWithDetails, type Property, type InvoiceFilters, type Invoice, type Payment, type User, type Company } from '../../services/database/Database';
import { generateInvoicePDF, saveAndOfferShare, generatePDFFilename } from '../../services/pdf/PDFService';
import { shareInvoiceSummary, shareViaWhatsApp, shareViaEmail } from '../../services/sharing/ShareService';
import { isInvoicePaid, requestReceiptForPaidInvoice } from '../../services/pdf/ReceiptService';
import AddInvoice from './AddInvoice';
import AnInvoice from './AnInvoice';
import TrialStatsBanner from '../../components/ui/TrialStatsBanner';
import { invoiceStatus, invoiceBalance, isInvoiceOverdue, isInvoiceInDefault } from '../../utils/InvoiceStatus';

interface InvoicesProps {
  onNavigate?: (page: string, params?: any) => void;
  user: User | null;
  userCompany: Company | null;
}

const Invoices: React.FC<InvoicesProps> = ({ user, userCompany }) => {
  const { officeId: headerOfficeId } = useOfficeFilter();
  const [invoices, setInvoices] = useState<InvoiceWithDetails[]>([]);
  const [properties, setProperties] = useState<Property[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [filters, setFilters] = useState<InvoiceFilters>({});
  const [selectedProperty, setSelectedProperty] = useState<number | null>(null);
  const [currentDate, setCurrentDate] = useState(new Date());
  const [showFilters, setShowFilters] = useState(false);
  const [exportModalVisible, setExportModalVisible] = useState(false);
  const [showAddInvoiceModal, setShowAddInvoiceModal] = useState(false);
  const [showInvoiceModal, setShowInvoiceModal] = useState(false);
  const [invoiceId, setInvoiceId] = useState<any>(null);
  const [editingInvoiceId, setEditingInvoiceId] = useState<number | undefined>();
  const [prefilledPropertyId, setPrefilledPropertyId] = useState<number | undefined>();
  const [prefilledTenantId, setPrefilledTenantId] = useState<number | undefined>();
  const [shareModalVisible, setShareModalVisible] = useState(false);
  const [selectedInvoiceForShare, setSelectedInvoiceForShare] = useState<InvoiceWithDetails | null>(null);
  const [processingPDF, setProcessingPDF] = useState<number | null>(null);

  // Company info for PDF generation
  // Company info for PDF generation
  const companyInfo = useMemo(() => {
    // Use user's company for business/enterprise tiers, otherwise use default
    if (user?.tier === 'business' || user?.tier === 'pro' || isEnterpriseTier(user?.tier)) {
      return userCompany ? {
        name: userCompany.name,
        address: userCompany.address || '',
        phone: userCompany.phone || '',
        email: userCompany.email || '',
        website: 'www.samuhia.co.ke'
      } : {
        name: 'PLOT YANGU',
        address: 'Naivasha, Nakuru, Kenya',
        phone: '+254 791 286 165',
        email: 'info@samuhia.co.ke',
        website: 'www.samuhia.co.ke'
      };
    }
    
    // Default company info for free tier users
    return {
      name: 'PLOT YANGU',
      address: 'Naivasha, Nakuru, Kenya',
      phone: '+254 791 286 165',
      email: 'info@samuhia.co.ke',
      website: 'www.samuhia.co.ke'
    };
  }, [user?.tier, userCompany]);


  // const [companyInfo] = useState({
  //   name: 'PLOT YANGU',
  //   address: 'Naivasha, Nakuru, Kenya',
  //   phone: '+254 791 286 165',
  //   email: 'info@samuhia.co.ke',
  //   website: 'www.samuhia.co.ke'
  // });

  useEffect(() => {
    setSelectedProperty(null);
    loadData();
  }, [headerOfficeId]);

  // useEffect(() => {
  //   applyFilters();
  // }, [searchTerm, filters, selectedProperty]);

  useEffect(() => {
  applyFilters(); // This will run on mount AND when currentDate changes
}, [searchTerm, filters, selectedProperty, currentDate, headerOfficeId]); // ← currentDate added here!

// 4. applyFilters() uses the current month:
const applyFilters = async () => {
  const newFilters: InvoiceFilters = {
    ...filters,
    propertyId: selectedProperty || undefined,
    officeId: headerOfficeId,
    billingMonth: getCurrentMonth() // Uses currentDate to get month
  };

  // This queries database for invoices in the selected month
  const result = await database.getInvoices(newFilters);
  let filteredInvoices = result;

  if (searchTerm) {
      filteredInvoices = result.filter(invoice =>
        invoice.invoiceNumber.toLowerCase().includes(searchTerm.toLowerCase()) ||
        invoice.tenantName.toLowerCase().includes(searchTerm.toLowerCase()) ||
        invoice.propertyName.toLowerCase().includes(searchTerm.toLowerCase())
      );
    }
    
  setInvoices(filteredInvoices);
  //setInvoices(result);
};


  const loadData = async () => {
    try {
      setLoading(true);
      await Promise.all([
        loadInvoices(),
        loadProperties()
      ]);
    } catch (error) {
      console.error('Error loading data:', error);
    } finally {
      setLoading(false);
    }
  };

  const loadInvoices = async () => {
    const result = await database.getInvoices({ ...filters, officeId: headerOfficeId });
    setInvoices(result);
  };

  const loadProperties = async () => {
    const result = await database.getProperties(user!.id);
    setProperties(headerOfficeId ? result.filter((p) => (p.officeId ?? 'HO') === headerOfficeId) : result);
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    await loadData();
    setRefreshing(false);
  };

  const getCurrentMonth = () => {
    return `${currentDate.getFullYear()}-${(currentDate.getMonth() + 1).toString().padStart(2, '0')}`;
  };

  const navigateMonth = (direction: 'prev' | 'next') => {
    const newDate = new Date(currentDate);
    if (direction === 'prev') {
      newDate.setMonth(newDate.getMonth() - 1);
    } else {
      newDate.setMonth(newDate.getMonth() + 1);
    }
    setCurrentDate(newDate);
  };


  const getStoredPaymentInstructions = () => {
  try {
    const stored = localStorage.getItem('defaultPaymentInstructions');
    return stored ? JSON.parse(stored) : {};
  } catch {
    return {};
  }
};

const formatPaymentInstructions = (instructions: any) => {
  const parts = [];
  
  if (instructions.mpesaTillNumber) {
    parts.push(`M-Pesa Till Number: ${instructions.mpesaTillNumber}`);
  }
  
  if (instructions.bankName && instructions.accountNumber) {
    parts.push(`Bank Transfer: ${instructions.bankName} - Account: ${instructions.accountNumber}`);
  }
  
  if (instructions.customInstructions) {
    parts.push(instructions.customInstructions);
  }
  
  return parts.length > 0 
    ? parts.join('. ') 
    : 'Please make payment within 7 days of the due date. Contact us for payment methods.';
};

// Update the handleDownloadPDF function
const handleDownloadPDF = async (invoice: InvoiceWithDetails) => {
  try {
    setProcessingPDF(invoice.id);
    
    // Get property details
    const property = properties.find(p => p.id === invoice.propertyId);
    if (!property) {
      throw new Error('Property not found');
    }

    // PAID: the signed receipt replaces the invoice.
    if (isInvoicePaid(invoice)) {
      const paid: Payment[] = await database.getPaymentsByInvoice(invoice.id);
      await requestReceiptForPaidInvoice(invoice, property, paid, undefined, user, companyInfo);
      return;
    }
    
    // Get stored payment instructions
    const storedInstructions = getStoredPaymentInstructions();
    const paymentInstructions = formatPaymentInstructions(storedInstructions);
    
    // Generate PDF with all details
    const pdfBytes = await generateInvoicePDF(
      invoice, 
      property, 
      //payments, 
      companyInfo,
      {
        template: 'standard',
        paymentInstructions: paymentInstructions, // Use dynamic instructions
        includeCompanyLogo: true
      },
      user
    );
    
    const filename = generatePDFFilename(invoice);
    
    // Save to the device, then offer to share
    await saveAndOfferShare(pdfBytes, filename, `Invoice ${invoice.invoiceNumber}`);
    
  } catch (error) {
    console.error('PDF generation failed:', error);
    alert(error instanceof Error ? error.message : 'Failed to generate PDF.');
  } finally {
    setProcessingPDF(null);
  }
};

// Update the handleShareOption function
const handleShareOption = async (method: 'whatsapp' | 'email' | 'pdf' | 'summary') => {
  if (!selectedInvoiceForShare) return;

  const property = properties.find(p => p.id === selectedInvoiceForShare.propertyId);
  if (!property) {
    alert('Property not found');
    return;
  }

  try {
    // Get stored payment instructions for sharing
    const storedInstructions = getStoredPaymentInstructions();
    const payments: Payment[] = await database.getPaymentsByInvoice(selectedInvoiceForShare.id);
    
    switch (method) {
      case 'whatsapp':
        await shareViaWhatsApp(selectedInvoiceForShare, property, payments, companyInfo, storedInstructions, user);
        break;
      case 'email':
        await shareViaEmail(selectedInvoiceForShare, property, payments, companyInfo, storedInstructions, user);
        break;
      case 'pdf':
        await handleDownloadPDF(selectedInvoiceForShare);
        break;
      case 'summary':
        await shareInvoiceSummary(selectedInvoiceForShare, property, storedInstructions);
        break;
    }
    setShareModalVisible(false);
    setSelectedInvoiceForShare(null);
  } catch (error) {
    console.error(`${method} sharing failed:`, error);
    alert(`Failed to share via ${method}. Please try again.`);
  }
};






  // Share functions
  const handleShareInvoice = (invoice: InvoiceWithDetails) => {
    setSelectedInvoiceForShare(invoice);
    setShareModalVisible(true);
  };

  // const handleShareOption = async (method: 'whatsapp' | 'email' | 'pdf' | 'summary') => {
  //   if (!selectedInvoiceForShare) return;

  //   const property = properties.find(p => p.id === selectedInvoiceForShare.propertyId);
  //   if (!property) {
  //     alert('Property not found');
  //     return;
  //   }

  //   try {
  //     switch (method) {
  //       case 'whatsapp':
  //         await shareViaWhatsApp(selectedInvoiceForShare, property);
  //         break;
  //       case 'email':
  //         await shareViaEmail(selectedInvoiceForShare, property);
  //         break;
  //       case 'pdf':
  //         await handleDownloadPDF(selectedInvoiceForShare);
  //         break;
  //       case 'summary':
  //         await shareInvoiceSummary(selectedInvoiceForShare, property);
  //         break;
  //     }
  //     setShareModalVisible(false);
  //     setSelectedInvoiceForShare(null);
  //   } catch (error) {
  //     console.error(`${method} sharing failed:`, error);
  //     alert(`Failed to share via ${method}. Please try again.`);
  //   }
  // };

  // const handleDownloadPDF = async (invoice: InvoiceWithDetails) => {
  //   try {
  //     setProcessingPDF(invoice.id);
      
  //     // Get property details
  //     const property = properties.find(p => p.id === invoice.propertyId);
  //     if (!property) {
  //       throw new Error('Property not found');
  //     }

  //     // Get payment history
  //     const payments: Payment[] = await database.getPaymentsByInvoice(invoice.id);
      
  //     // Generate PDF with all details
  //     const pdfBytes = await generateInvoicePDF(
  //       invoice, 
  //       property, 
  //       payments, 
  //       companyInfo,
  //       {
  //         template: 'standard',
  //         paymentInstructions: 'Please make payment within 7 days of the due date. For M-Pesa payments, use Till Number: 123456. For bank transfers, use Account: 1234567890.',
  //         includeCompanyLogo: true
  //       }
  //     );
      
  //     const filename = generatePDFFilename(invoice);
      
  //     // Share PDF using native sharing
  //     await sharePDF(pdfBytes, filename, `Invoice ${invoice.invoiceNumber}`);
      
  //   } catch (error) {
  //     console.error('PDF generation failed:', error);
  //     alert(error instanceof Error ? error.message : 'Failed to generate PDF.');
  //   } finally {
  //     setProcessingPDF(null);
  //   }
  // };

  const handleViewInvoice = (invoiceId: any) => {
    setInvoiceId(invoiceId);
    setShowInvoiceModal(true);
  };

  const handleCloseInvoice = () => {
    setInvoiceId(null);
    setShowInvoiceModal(false);
  };

  const handleCreateInvoice = (propertyId?: number, tenantId?: number) => {
    setEditingInvoiceId(undefined);
    setPrefilledPropertyId(propertyId);
    setPrefilledTenantId(tenantId);
    setShowAddInvoiceModal(true);
  };

  const handleEditInvoice = (invoiceId: number) => {
    setEditingInvoiceId(invoiceId);
    setPrefilledPropertyId(undefined);
    setPrefilledTenantId(undefined);
    setShowAddInvoiceModal(true);
  };

  const handleCloseModal = () => {
    setShowAddInvoiceModal(false);
    setEditingInvoiceId(undefined);
    setPrefilledPropertyId(undefined);
    setPrefilledTenantId(undefined);
  };

  const handleInvoiceSaved = (_savedInvoice: Invoice) => {
    loadData();
    handleCloseModal();
  };

  const getStatusColor = (invoice: InvoiceWithDetails) => {
    if (invoice.isPaid) return 'text-green-600 dark:text-green-400 bg-green-50 dark:bg-green-500/10 border-green-200 dark:border-green-500/25';
    
    const dueDate = new Date(invoice.dueDate || invoice.createdAt);
    const today = new Date();
    
    if (dueDate < today) return 'text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-500/10 border-red-200 dark:border-red-500/25';
    return 'text-yellow-600 dark:text-yellow-400 bg-yellow-50 dark:bg-yellow-500/10 border-yellow-200 dark:border-yellow-500/25';
  };

  const getStatusIcon = (invoice: InvoiceWithDetails) => {
    if (invoice.isPaid) return <CheckCircle className="w-4 h-4" />;
    
    const dueDate = new Date(invoice.dueDate || invoice.createdAt);
    const today = new Date();
    
    if (dueDate < today) return <AlertCircle className="w-4 h-4" />;
    return <Clock className="w-4 h-4" />;
  };

  const getStatusText = (invoice: InvoiceWithDetails) => {
    if (invoice.isPaid) return 'Paid';
    const partial = invoiceStatus(invoice) === 'partial';
    if (isInvoiceInDefault(invoice)) return partial ? 'Partial · In default' : 'In default';
    if (isInvoiceOverdue(invoice)) return partial ? 'Partial · Grace period' : 'Grace period';
    return partial ? 'Partial' : 'Pending';
  };

  const formatCurrency = (amount: number) => {
    return new Intl.NumberFormat('en-KE', {
      style: 'currency',
      currency: 'KES',
      minimumFractionDigits: 0
    }).format(amount);
  };

  const formatDate = (dateString: string) => {
    return new Date(dateString).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    });
  };

  const summary = useMemo(() => {
    const total = invoices.reduce((sum, inv) => sum + inv.totalAmount, 0);
    // Collected counts what was actually received (a part-paid invoice contributes its amount paid); overdue is the balance still owed
    const paid = invoices.reduce((sum, inv) => sum + (inv.isPaid ? inv.totalAmount : inv.amountPaid || 0), 0);
    const pending = total - paid;
    const overdue = invoices.filter(inv => isInvoiceOverdue(inv)).reduce((sum, inv) => sum + invoiceBalance(inv), 0);

    return { total, paid, pending, overdue };
  }, [invoices]);

  if (loading) {
    return (
      <div className="min-h-screen bg-surface-muted p-4">
        <div className="animate-pulse space-y-4">
          {[1, 2, 3, 4, 5].map(i => (
            <div key={i} className="bg-surface rounded-xl p-4 shadow-sm">
              <div className="flex items-center justify-between">
                <div className="space-y-2 flex-1">
                  <div className="h-4 bg-track rounded w-1/3"></div>
                  <div className="h-3 bg-track rounded w-1/2"></div>
                  <div className="h-3 bg-track rounded w-1/4"></div>
                </div>
                <div className="h-8 bg-track rounded w-20"></div>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title="Invoices"
        subtitle="Billing and payments"
        icon={FileText}
        actions={<HeaderAction icon={Plus} label="New invoice" onClick={() => handleCreateInvoice()} variant="primary" showLabel />}
      />

      <div className="ui-card mb-4 lg:mb-6">
        <div className="px-4 py-6 lg:px-6">
          <TrialStatsBanner userId={user?.id} compact className="mt-4" />

          {/* Summary Cards */}
          <div>
            <h2 className="text-lg font-semibold text-ink mt-4">Summary Estimates</h2>
            <div className="grid grid-cols-2 gap-3 mt-4 lg:grid-cols-4 lg:gap-4">
            <div className="bg-blue-50 dark:bg-blue-500/10 rounded-lg p-3">
              <p className="text-xs text-blue-600 dark:text-blue-400 font-medium">Total</p>
              <p className="text-lg font-bold text-blue-700 dark:text-blue-300">{formatCurrency(summary.total)}</p>
            </div>
            <div className="bg-green-50 dark:bg-green-500/10 rounded-lg p-3">
              <p className="text-xs text-green-600 dark:text-green-400 font-medium">Paid</p>
              <p className="text-lg font-bold text-green-700 dark:text-green-300">{formatCurrency(summary.paid)}</p>
            </div>
            <div className="bg-yellow-50 dark:bg-yellow-500/10 rounded-lg p-3">
              <p className="text-xs text-yellow-600 dark:text-yellow-400 font-medium">Pending</p>
              <p className="text-lg font-bold text-yellow-700 dark:text-yellow-300">{formatCurrency(summary.pending)}</p>
            </div>
            <div className="bg-red-50 dark:bg-red-500/10 rounded-lg p-3">
              <p className="text-xs text-red-600 dark:text-red-400 font-medium">Overdue</p>
              <p className="text-lg font-bold text-red-700 dark:text-red-300">{formatCurrency(summary.overdue)}</p>
            </div>
          </div>
          </div>
        </div>
      </div>

      {/* Controls */}
      <div className="space-y-4 px-4 py-4 md:px-0 md:pb-0 md:pt-0">
        {/* Month Navigation */}
        <div className="ui-card p-3">
          <div className="flex items-center justify-between">
            <button
              onClick={() => navigateMonth('prev')}
              className="p-2 text-ink-subtle hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            
            <div className="flex items-center space-x-2">
              <Calendar className="w-4 h-4 text-ink-subtle" />
              <span className="font-medium text-ink">
                {currentDate.toLocaleDateString('en-GB', {
                  month: 'long',
                  year: 'numeric'
                })}
              </span>
            </div>
            
            <button
              onClick={() => navigateMonth('next')}
              className="p-2 text-ink-subtle hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Search and Filters */}
        <div className="flex space-x-3">
          <div className="flex-1 relative">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-ink-faint w-5 h-5" />
            <input
              type="text"
              placeholder="Search invoices..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-10 pr-4 py-3 bg-surface rounded-lg border border-line focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
            />
          </div>
          
          <button
            onClick={() => setShowFilters(!showFilters)}
            className="bg-surface border border-line rounded-lg p-3 text-ink-muted hover:text-blue-600 dark:hover:text-blue-400 hover:border-blue-300 dark:hover:border-blue-500/40 transition-colors"
          >
            <Filter className="w-5 h-5" />
          </button>
          
          <button
            onClick={handleRefresh}
            disabled={refreshing}
            className="bg-surface border border-line rounded-lg p-3 text-ink-muted hover:text-blue-600 dark:hover:text-blue-400 hover:border-blue-300 dark:hover:border-blue-500/40 transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-5 h-5 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
          
          <button
            onClick={() => setExportModalVisible(true)}
            className="bg-surface border border-line rounded-lg p-3 text-ink-muted hover:text-blue-600 dark:hover:text-blue-400 hover:border-blue-300 dark:hover:border-blue-500/40 transition-colors"
          >
            <Download className="w-5 h-5" />
          </button>
        </div>

        {/* Property Filter */}
        {showFilters && (
          <div className="ui-card p-4 space-y-3">
            <div>
              <label className="block text-sm font-medium text-ink-soft mb-2">
                Filter by Property
              </label>
              <select
                value={selectedProperty || ''}
                onChange={(e) => setSelectedProperty(e.target.value ? parseInt(e.target.value) : null)}
                className="w-full p-3 border border-line rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="">All Properties</option>
                {properties.map(property => (
                  <option key={property.id} value={property.id}>
                    {property.name}
                  </option>
                ))}
              </select>
            </div>
            
            <div>
              <label className="block text-sm font-medium text-ink-soft mb-2">
                Payment Status
              </label>
              <select
                value={filters.isPaid === undefined ? '' : filters.isPaid.toString()}
                onChange={(e) => setFilters(prev => ({
                  ...prev,
                  isPaid: e.target.value === '' ? undefined : e.target.value === 'true'
                }))}
                className="w-full p-3 border border-line rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="">All Statuses</option>
                <option value="true">Paid</option>
                <option value="false">Unpaid</option>
              </select>
            </div>
          </div>
        )}
      </div>

      {/* Invoice List */}
      <div className="space-y-3 px-4 pb-24 md:grid md:grid-cols-2 md:gap-4 md:space-y-0 md:px-0 md:pb-24 md:pt-4 2xl:grid-cols-3">
        {invoices.length === 0 ? (
          <div className="text-center py-12 md:col-span-full">
            <FileText className="w-12 h-12 text-ink-faint mx-auto mb-4" />
            <h3 className="text-lg font-medium text-ink mb-2">No invoices found</h3>
            <p className="text-ink-subtle mb-6">Create your first invoice to get started</p>
          </div>
        ) : (
          invoices.map((invoice) => (
            <div key={invoice.id} className="ui-card ui-card-hover">
              <div className="p-4">
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center space-x-2">
                    <span className="font-medium text-ink">#{invoice.invoiceNumber}</span>
                    <div className={`inline-flex items-center space-x-1 px-2 py-1 rounded-full text-xs font-medium border ${getStatusColor(invoice)}`}>
                      {getStatusIcon(invoice)}
                      <span>{getStatusText(invoice)}</span>
                    </div>
                  </div>
                  <span className="text-lg font-bold text-ink">
                    {formatCurrency(invoice.totalAmount)}
                  </span>
                </div>
                
                <div className="space-y-1 mb-3">
                  <div className="flex justify-between">
                    <span className="text-sm text-ink-subtle">Tenant:</span>
                    <span className="text-sm font-medium">{invoice.tenantName}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-sm text-ink-subtle">Property:</span>
                    <span className="text-sm font-medium">{invoice.propertyName}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-sm text-ink-subtle">Due Date:</span>
                    <span className="text-sm">
                      {invoice.dueDate ? formatDate(invoice.dueDate) : 'Not set'}
                    </span>
                  </div>
                </div>
                
                {invoice.arrears > 0 && (
                  <div className="bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/25 rounded-lg p-2 mb-3">
                    <p className="text-sm text-red-700 dark:text-red-300">
                      Arrears: {formatCurrency(invoice.arrears)}
                    </p>
                  </div>
                )}
                
                <div className="flex space-x-2">
                  <button
                    onClick={() => handleViewInvoice(invoice.id)}
                    className="flex-1 bg-blue-50 dark:bg-blue-500/10 text-blue-600 dark:text-blue-400 py-2 px-4 rounded-lg text-sm font-medium hover:bg-blue-100 dark:hover:bg-blue-500/15 transition-colors flex items-center justify-center space-x-1"
                  >
                    <Eye className="w-4 h-4" />
                    <span>View</span>
                  </button>
                  
                  <button
                    onClick={() => handleEditInvoice(invoice.id)}
                    className="bg-surface-muted text-ink-muted py-2 px-4 rounded-lg text-sm font-medium hover:bg-surface-sunken transition-colors"
                    title="Edit Invoice"
                  >
                    <FileText className="w-4 h-4" />
                  </button>
                  
                  <button
                    onClick={() => handleDownloadPDF(invoice)}
                    disabled={processingPDF === invoice.id}
                    className="bg-surface-muted text-ink-muted py-2 px-4 rounded-lg text-sm font-medium hover:bg-surface-sunken transition-colors disabled:opacity-50 flex items-center justify-center"
                    title="Download PDF"
                  >
                    {processingPDF === invoice.id ? (
                      <div className="w-4 h-4 border-2 border-line-strong border-t-gray-600 rounded-full animate-spin"></div>
                    ) : (
                      <Download className="w-4 h-4" />
                    )}
                  </button>
                  
                  <button
                    onClick={() => handleShareInvoice(invoice)}
                    className="bg-surface-muted text-ink-muted py-2 px-4 rounded-lg text-sm font-medium hover:bg-surface-sunken transition-colors"
                    title="Share Invoice"
                  >
                    <Share className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Export Modal */}
      {exportModalVisible && (
        <div className="ui-modal-backdrop" role="dialog" aria-modal="true" aria-label="Export invoices">
          <div className="ui-modal ui-modal-md">
            <div className="ui-modal-handle" />
            <div className="ui-modal-body space-y-4">
            <h3 className="text-lg font-semibold text-center">Export Invoices</h3>
            
            <div className="space-y-3">
              <button
                onClick={() => setExportModalVisible(false)}
                className="w-full bg-blue-50 dark:bg-blue-500/10 text-blue-600 dark:text-blue-400 py-3 px-4 rounded-lg text-sm font-medium hover:bg-blue-100 dark:hover:bg-blue-500/15 transition-colors text-left"
              >
                Export Selected Invoices as PDF
              </button>
              
              <button
                onClick={() => setExportModalVisible(false)}
                className="w-full bg-green-50 dark:bg-green-500/10 text-green-600 dark:text-green-400 py-3 px-4 rounded-lg text-sm font-medium hover:bg-green-100 dark:hover:bg-green-500/15 transition-colors text-left"
              >
                Export as CSV Report
              </button>
            </div>
            
            <button
              onClick={() => setExportModalVisible(false)}
              className="w-full bg-surface-sunken text-ink-soft py-3 px-4 rounded-lg text-sm font-medium hover:bg-track transition-colors"
            >
              Cancel
            </button>
            </div>
          </div>
        </div>
      )}

      {/* Share Modal */}
      {shareModalVisible && selectedInvoiceForShare && (
        <div className="ui-modal-backdrop" role="dialog" aria-modal="true" aria-label="Share invoice">
          <div className="ui-modal ui-modal-md">
            <div className="ui-modal-handle" />
            <div className="ui-modal-body space-y-4">
            <h3 className="text-lg font-semibold text-center">Share Invoice #{selectedInvoiceForShare.invoiceNumber}</h3>
            
            <div className="space-y-3">
              <button
                onClick={() => handleShareOption('pdf')}
                className="w-full bg-red-50 dark:bg-red-500/10 text-red-600 dark:text-red-400 py-3 px-4 rounded-lg font-medium hover:bg-red-100 dark:hover:bg-red-500/15 transition-colors text-left flex items-center space-x-3"
              >
                <Download className="w-5 h-5" />
                <div>
                  <div className="font-medium">Share PDF Invoice</div>
                  <div className="text-sm opacity-75">Complete invoice as PDF document</div>
                </div>
              </button>
              
              <button
                onClick={() => handleShareOption('whatsapp')}
                className="w-full bg-green-50 dark:bg-green-500/10 text-green-600 dark:text-green-400 py-3 px-4 rounded-lg font-medium hover:bg-green-100 dark:hover:bg-green-500/15 transition-colors text-left flex items-center space-x-3"
              >
                <div className="w-5 h-5 bg-green-500 rounded-full flex items-center justify-center">
                  <span className="text-white text-xs font-bold">W</span>
                </div>
                <div>
                  <div className="font-medium">Share via WhatsApp</div>
                  <div className="text-sm opacity-75">Send invoice details as message</div>
                </div>
              </button>
              
              <button
                onClick={() => handleShareOption('email')}
                className="w-full bg-blue-50 dark:bg-blue-500/10 text-blue-600 dark:text-blue-400 py-3 px-4 rounded-lg font-medium hover:bg-blue-100 dark:hover:bg-blue-500/15 transition-colors text-left flex items-center space-x-3"
              >
                <div className="w-5 h-5 bg-blue-500 rounded-full flex items-center justify-center">
                  <span className="text-white text-xs">@</span>
                </div>
                <div>
                  <div className="font-medium">Share via Email</div>
                  <div className="text-sm opacity-75">Send professional email with invoice details</div>
                </div>
              </button>
              
              <button
                onClick={() => handleShareOption('summary')}
                className="w-full bg-surface-muted text-ink-muted py-3 px-4 rounded-lg font-medium hover:bg-surface-sunken transition-colors text-left flex items-center space-x-3"
              >
                <Share className="w-5 h-5" />
                <div>
                  <div className="font-medium">Share Summary</div>
                  <div className="text-sm opacity-75">Quick text summary of invoice</div>
                </div>
              </button>
            </div>
            
            <button
              onClick={() => {
                setShareModalVisible(false);
                setSelectedInvoiceForShare(null);
              }}
              className="w-full bg-surface-sunken text-ink-soft py-3 px-4 rounded-lg font-medium hover:bg-track transition-colors"
            >
              Cancel
            </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Invoice Modal */}
      {showAddInvoiceModal && (
        <div className="ui-modal-backdrop" role="dialog" aria-modal="true" aria-label="Invoice editor">
          <div className="ui-modal ui-modal-2xl ui-modal-tall">
            <AddInvoice
              propertyId={prefilledPropertyId}
              tenantId={prefilledTenantId}
              invoiceId={editingInvoiceId}
              onSave={handleInvoiceSaved}
              onCancel={handleCloseModal}
              userId={user!.id}
              isModal={true}
            />
          </div>
        </div>
      )}

      {/* View Invoice Modal */}
      {showInvoiceModal && (
        <div className="ui-modal-backdrop" role="dialog" aria-modal="true" aria-label="Invoice">
          <div className="ui-modal ui-modal-2xl ui-modal-tall">
            <AnInvoice
              invoiceId={invoiceId}
              onBack={handleCloseInvoice}
              isModal={true}
              user={user}
            />
          </div>
        </div>
      )}
    </div>
  );
};

export default Invoices;