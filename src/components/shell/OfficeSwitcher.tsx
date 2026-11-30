import React from 'react';
import { Building2 } from 'lucide-react';
import { usePermissions, useSession } from '../../pages/shared/ports';
import { useOfficeFilter } from './officeFilterCtx';

/** Header office switcher for Head Office / owner: All offices or one office. Hidden when there are no offices. */
const OfficeSwitcher: React.FC<{ className?: string }> = ({ className = '' }) => {
  const { offices } = useSession(); const { can } = usePermissions(); const { officeId, setOfficeId } = useOfficeFilter();
  if (offices.length === 0 || !(can('office.manage') || can('accounting.ho'))) return null;
  return (
    <label className={`inline-flex items-center gap-1.5 text-xs ${className}`}>
      <Building2 className="h-4 w-4 shrink-0" aria-hidden="true" /><span className="sr-only">Office</span>
      <select value={officeId ?? ''} onChange={(e) => setOfficeId(e.target.value || undefined)} aria-label="Office"
        className="max-w-[9.5rem] truncate rounded-lg border border-line bg-surface px-2 py-1.5 text-xs font-medium text-ink focus:outline-none focus:ring-2 focus:ring-brand-500">
        <option value="">All offices</option><option value="HO">Head Office</option>
        {offices.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      </select>
    </label>
  );
};
export default OfficeSwitcher;
