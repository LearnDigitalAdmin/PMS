import React from 'react';
import type { FixedFee, PropertyConfig } from '../../services/billing/billing';

const inp = 'w-full px-3 py-2 border border-line rounded-xl text-sm';

/** "Does this property have fixed fees, like garbage collection?" Amount is the monthly total for the whole property. */
const FixedFeesEditor: React.FC<{ value: PropertyConfig; onChange: (v: PropertyConfig) => void }> = ({ value, onChange }) => {
  const fees = value.fixedFees;
  const set = (i: number, p: Partial<FixedFee>) => onChange({ fixedFees: fees.map((f, j) => (j === i ? { ...f, ...p } : f)) });
  return (
    <div className="border border-line rounded-2xl p-4">
      <div className="font-medium text-ink mb-1">Fixed fees (optional)</div>
      <p className="text-xs text-ink-subtle mb-3">Monthly charges for the whole property, such as garbage collection or security. Enter the total; tenants' shares are worked out for you.</p>
      {fees.map((f, i) => (
        <div key={f.id} className="mb-3 p-3 bg-surface-muted rounded-xl space-y-2">
          <div className="flex gap-2">
            <input className={inp} placeholder="e.g. Garbage collection" value={f.name} onChange={(e) => set(i, { name: e.target.value })} />
            <input className={`${inp} w-32`} type="number" min={0} placeholder="KES / month" value={f.amount || ''} onChange={(e) => set(i, { amount: Math.round(Number(e.target.value) || 0) })} />
            <button type="button" className="px-2 text-red-600" onClick={() => onChange({ fixedFees: fees.filter((_, j) => j !== i) })}>×</button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs text-ink-soft">Who pays it?
              <select className={inp} value={f.payer} onChange={(e) => set(i, { payer: e.target.value as FixedFee['payer'] })}><option value="tenant">Tenants (added to their invoice)</option><option value="landlord">Landlord (shown on the statement)</option></select>
            </label>
            {f.payer === 'tenant' && (
              <label className="text-xs text-ink-soft">If fewer tenants than units, the shortfall is paid by
                <select className={inp} value={f.shortfall} onChange={(e) => set(i, { shortfall: e.target.value as FixedFee['shortfall'] })}><option value="landlord">The landlord</option><option value="tenant">The tenants (each share goes up)</option></select>
              </label>
            )}
          </div>
        </div>
      ))}
      <button type="button" className="text-sm text-blue-600" onClick={() => onChange({ fixedFees: [...fees, { id: `f${Date.now().toString(36)}`, name: '', amount: 0, payer: 'tenant', shortfall: 'landlord' }] })}>+ Add a fixed fee</button>
    </div>
  );
};
export default FixedFeesEditor;
