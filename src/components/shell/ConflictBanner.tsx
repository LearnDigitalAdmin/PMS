import React from 'react';
import { Link } from 'react-router-dom';
import { AlertOctagon } from 'lucide-react';
import { usePermissions } from '../../pages/shared/ports';
import { useOpenConflicts } from '../../pages/shared/data';

/** Persistent red banner while any payment conflict is open. There is no dismiss: only resolving the conflict clears it. */
const ConflictBanner: React.FC = () => {
  const { can } = usePermissions(); const open = useOpenConflicts(can('conflict.view'));
  if (!can('conflict.view') || open.length === 0) return null;
  return (
    <div role="alert" className="sticky top-[var(--ribbon-height,0px)] z-30 mb-4 rounded-xl border border-red-300 bg-red-600 px-4 py-2.5 text-sm text-white shadow">
      <Link to="/logs" className="flex items-center gap-2 font-semibold underline-offset-2 hover:underline focus:outline-none focus:ring-2 focus:ring-white">
        <AlertOctagon className="h-5 w-5 shrink-0" aria-hidden="true" />
        <span className="min-w-0">{open.length} payment conflict{open.length === 1 ? '' : 's'} need{open.length === 1 ? 's' : ''} a decision. Open Logs.</span>
      </Link>
    </div>
  );
};
export default ConflictBanner;
