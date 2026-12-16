import FixedFeesEditor from '../../components/billing/FixedFeesEditor';
import type { PropertyConfig } from '../../services/billing/billing';
import React, { memo } from 'react';
import { X, ImageIcon } from 'lucide-react';
import UnitsBuilder from './UnitsBuilder';
import LandlordForm from '../../components/landlord/LandlordForm';
import type { LandlordDraft } from '../../services/landlord/landlordApi';
import type { UnitSpec } from '../../services/database/Units';

interface PropertyFormData {
  name: string;
  address: string;
  description: string;
  agentCommissionRate: number;
  maxUnits: number;
  image: string;
  companyId?: number;
  billingMode: 'rent_only' | 'full';
  ownerPhone: string;
  ownerEmail: string;
  officeId?: string;
  config?: PropertyConfig;
}

interface PropertyModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  onSubmit: () => void;
  formData: PropertyFormData;
  setFormData: (data: PropertyFormData) => void;
  formErrors: Partial<PropertyFormData>;
  companies: any[];
  imagePreview: string;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  handleImageUpload: (event: React.ChangeEvent<HTMLInputElement>) => void;
  removeImage: () => void;
  MAX_FREE_UNITS: number;
  /** PYP-NNNN, shown read-only once the property has synced. */
  ownerId?: string | null;
  unitSpecs: UnitSpec[];
  setUnitSpecs: (specs: UnitSpec[]) => void;
  unitError?: string;
  /** True in the edit modal: new units are optional there. */
  isEdit?: boolean;
  /** Agency accounts: offices a new property can be placed in ('HO' is always offered). */
  offices?: { id: string; name: string }[];
  /** Office preselected in the picker (the header office switcher's choice). */
  defaultOfficeId?: string;
  /** Agency accounts: landlord details + payout + agreement terms, collected when the property is added. */
  landlord?: LandlordDraft;
  setLandlord?: (v: LandlordDraft) => void;
  landlordInternal?: boolean;
}

const PropertyModal: React.FC<PropertyModalProps> = memo(({
  isOpen,
  onClose,
  title,
  onSubmit,
  formData,
  setFormData,
  formErrors,
  companies,
  imagePreview,
  fileInputRef,
  handleImageUpload,
  removeImage,
  MAX_FREE_UNITS: _MAX_FREE_UNITS,
  ownerId,
  unitSpecs,
  setUnitSpecs,
  unitError,
  isEdit,
  landlord,
  setLandlord,
  landlordInternal,
  offices,
  defaultOfficeId
}) => {
  if (!isOpen) return null;

  const handleInputChange = (field: keyof PropertyFormData, value: string | number | undefined) => {
    setFormData({ ...formData, [field]: value });
  };

  return (
    <div className="ui-modal-backdrop" role="dialog" aria-modal="true" aria-label={title}>
      <div className="ui-modal ui-modal-lg">
        <div className="ui-modal-header !items-center">
          <h2 className="min-w-0 text-lg sm:text-xl font-bold text-ink">{title}</h2>
          <button
            onClick={onClose}
            aria-label="Close"
            className="ui-modal-close !my-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        
        <div className="ui-modal-body space-y-4">
          {/* Company Selection */}
          {companies && companies.length > 0 && (
            <div>
              <label className="block text-sm font-medium text-ink-soft mb-2">
                Company (Optional)
              </label>
              <select
                value={formData.companyId || ''}
                onChange={(e) => handleInputChange('companyId', e.target.value ? Number(e.target.value) : undefined)}
                className="w-full px-4 py-3 border border-line rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all"
              >
                <option value="">Select Company (Optional)</option>
                {companies.map((company: any) => (
                  <option key={company.id} value={company.id}>
                    {company.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Fixed fees sit at the top: they decide what every unit's invoice and the landlord statement show */}
          <FixedFeesEditor value={formData.config ?? { fixedFees: [] }} onChange={(config) => setFormData({ ...formData, config })} />

          {/* Property Name */}
          <div>
            <label className="block text-sm font-medium text-ink-soft mb-2">
              Property Name *
            </label>
            <input
              type="text"
              value={formData.name}
              onChange={(e) => handleInputChange('name', e.target.value)}
              className={`w-full px-4 py-3 border rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all ${
                formErrors.name ? 'border-red-500' : 'border-line'
              }`}
              placeholder="Enter property name"
              autoComplete="off"
            />
            {formErrors.name && (
              <p className="text-red-500 text-sm mt-1">{formErrors.name}</p>
            )}
          </div>

          {/* Owner phone (required) */}
          <div>
            <label className="block text-sm font-medium text-ink-soft mb-2">
              Owner Phone (Safaricom)
            </label>
            <input
              type="tel"
              inputMode="tel"
              value={formData.ownerPhone}
              onChange={(e) => handleInputChange('ownerPhone', e.target.value)}
              className={`w-full px-4 py-3 border rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all ${
                formErrors.ownerPhone ? 'border-red-500' : 'border-line'
              }`}
              placeholder="0712 345 678"
              autoComplete="off"
            />
            {formErrors.ownerPhone && (
              <p className="text-red-500 text-sm mt-1">{formErrors.ownerPhone}</p>
            )}
            <label className="block text-sm font-medium text-ink-soft mb-2 mt-4">Owner Email</label>
            <input
              type="email"
              inputMode="email"
              value={formData.ownerEmail}
              onChange={(e) => handleInputChange('ownerEmail', e.target.value)}
              className={`w-full px-4 py-3 border rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all ${
                formErrors.ownerEmail ? 'border-red-500' : 'border-line'
              }`}
              placeholder="owner@example.com"
              autoComplete="off"
            />
            {formErrors.ownerEmail
              ? <p className="text-red-500 text-sm mt-1">{formErrors.ownerEmail}</p>
              : <p className="text-ink-subtle text-xs mt-1">Phone or email is required. Landlord Watch codes go to the email first, and the owner can sign in with it.</p>}
            {ownerId && (
              <p className="text-ink-subtle text-xs mt-1">Owner ID: <span className="font-semibold text-ink-soft">{ownerId}</span></p>
            )}
          </div>

          {landlord && setLandlord && !isEdit && (
            <div className="border border-line rounded-2xl p-4">
              <div className="font-medium text-ink mb-1">Landlord &amp; management agreement</div>
              <p className="text-xs text-ink-subtle mb-3">Landlord phone above is used for alerts. A legal agreement is generated and sent to the landlord when you save.</p>
              <LandlordForm value={landlord} onChange={setLandlord} hidePhone hideCommission internal={landlordInternal} />
            </div>
          )}

          {/* Address */}
          <div>
            <label className="block text-sm font-medium text-ink-soft mb-2">
              Address
            </label>
            <input
              type="text"
              value={formData.address}
              onChange={(e) => handleInputChange('address', e.target.value)}
              className="w-full px-4 py-3 border border-line rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all"
              placeholder="Enter property address"
              autoComplete="off"
            />
          </div>

          {/* Description */}
          <div>
            <label className="block text-sm font-medium text-ink-soft mb-2">
              Description
            </label>
            <textarea
              value={formData.description}
              onChange={(e) => handleInputChange('description', e.target.value)}
              rows={3}
              className="w-full px-4 py-3 border border-line rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all resize-none"
              placeholder="Enter property description"
            />
          </div>

          {/* Units */}
          <UnitsBuilder specs={unitSpecs} onChange={setUnitSpecs} error={unitError} optional={isEdit} />

          {/* Image Upload */}
          <div>
            <label className="block text-sm font-medium text-ink-soft mb-2">
              Property Image
            </label>
            
            {imagePreview ? (
              <div className="relative">
                <img 
                  src={imagePreview} 
                  alt="Property preview"
                  className="w-full h-48 object-cover rounded-xl border border-line"
                />
                <button
                  type="button"
                  onClick={removeImage}
                  className="absolute top-2 right-2 p-1 bg-red-500 text-white rounded-full hover:bg-red-600 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <div 
                onClick={() => fileInputRef.current?.click()}
                className="w-full h-48 border-2 border-dashed border-line-strong rounded-xl flex flex-col items-center justify-center cursor-pointer hover:border-blue-500 hover:bg-blue-50 dark:hover:bg-blue-500/10 transition-all"
              >
                <ImageIcon className="w-12 h-12 text-ink-faint mb-2" />
                <p className="text-ink-subtle text-sm font-medium">Click to upload image</p>
                <p className="text-ink-faint text-xs mt-1">Max 2MB • JPG, PNG, GIF</p>
              </div>
            )}
            
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleImageUpload}
              className="hidden"
            />
          </div>

          {/* Office (agency accounts, new property only) */}
          {!isEdit && offices && offices.length > 0 && (
            <div>
              <label className="block text-sm font-medium text-ink-soft mb-2">Office *</label>
              <select
                value={formData.officeId ?? defaultOfficeId ?? 'HO'}
                onChange={(e) => handleInputChange('officeId', e.target.value)}
                className="w-full px-3 py-3 border border-line rounded-xl bg-surface text-ink"
              >
                <option value="HO">Head Office</option>
                {offices.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
              <p className="mt-1 text-xs text-ink-subtle">Its units, tenants and invoices follow this office.</p>
            </div>
          )}

          {/* Billing Mode */}
          <div>
            <label className="block text-sm font-medium text-ink-soft mb-2">
              Billing Type *
            </label>
            <div className="space-y-2">
              <label className={`flex items-start gap-3 p-3 border rounded-xl cursor-pointer transition-all ${
                formData.billingMode === 'full' ? 'border-blue-500 bg-blue-50 dark:bg-blue-500/10' : 'border-line'
              }`}>
                <input
                  type="radio"
                  name="billingMode"
                  checked={formData.billingMode === 'full'}
                  onChange={() => handleInputChange('billingMode', 'full')}
                  className="mt-1 w-4 h-4 text-blue-600 dark:text-blue-400 focus:ring-blue-500"
                />
                <div>
                  <p className="text-sm font-medium text-ink">Itemized billing</p>
                  <p className="text-xs text-ink-subtle">Invoices can include water, power, and other charges alongside rent. Default.</p>
                </div>
              </label>
              <label className={`flex items-start gap-3 p-3 border rounded-xl cursor-pointer transition-all ${
                formData.billingMode === 'rent_only' ? 'border-blue-500 bg-blue-50 dark:bg-blue-500/10' : 'border-line'
              }`}>
                <input
                  type="radio"
                  name="billingMode"
                  checked={formData.billingMode === 'rent_only'}
                  onChange={() => handleInputChange('billingMode', 'rent_only')}
                  className="mt-1 w-4 h-4 text-blue-600 dark:text-blue-400 focus:ring-blue-500"
                />
                <div>
                  <p className="text-sm font-medium text-ink">Rent only</p>
                  <p className="text-xs text-ink-subtle">No water, waste, or electric billing at this property. Invoices for every tenant can be generated automatically from their rent amount.</p>
                </div>
              </label>
            </div>
          </div>

          {/* Agent Commission Rate */}
          <div>
            <label className="block text-sm font-medium text-ink-soft mb-2">
              Agent Commission Rate (%)
            </label>
            <p className="text-xs text-ink-subtle mb-2">Charged on base rent only. Bills (water, power, garbage...) never earn commission.</p>
            <input
              type="number"
              value={formData.agentCommissionRate}
              onChange={(e) => handleInputChange('agentCommissionRate', Number(e.target.value))}
              min="0"
              max="50"
              step="0.1"
              className={`w-full px-4 py-3 border rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all ${
                formErrors.agentCommissionRate ? 'border-red-500' : 'border-line'
              }`}
              placeholder="0"
            />
            {formErrors.agentCommissionRate && (
              <p className="text-red-500 text-sm mt-1">{formErrors.agentCommissionRate}</p>
            )}
          </div>
        </div>

        <div className="ui-modal-footer !flex-row !gap-3 bg-surface-muted">
          <button
            onClick={onClose}
            className="flex-1 px-4 py-3 text-ink-soft bg-surface border border-line rounded-xl hover:bg-surface-muted transition-all font-medium"
          >
            Cancel
          </button>
          <button
            onClick={onSubmit}
            className="flex-1 px-4 py-3 bg-blue-600 text-white rounded-xl hover:bg-blue-700 transition-all font-medium"
          >
            {title.includes('Add') ? 'Add Property' : 'Save Changes'}
          </button>
        </div>
      </div>
    </div>
  );
});

PropertyModal.displayName = 'PropertyModal';

export default PropertyModal;