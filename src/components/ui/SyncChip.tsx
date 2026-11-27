// Live sync state in the top bar: online/offline, how many changes are waiting, and a tap to sync now.
import React from 'react';
import { AlertTriangle, Cloud, CloudOff, HardDrive, Loader2 } from 'lucide-react';
import { useSyncStatus } from '../../hooks/useSyncStatus';
import { syncCoordinator } from '../../services/sync/SyncCoordinator';

const SyncChip: React.FC = () => {
  const s = useSyncStatus();
  const waiting = s.pending > 0 ? `${s.pending} change${s.pending === 1 ? '' : 's'}` : '';
  let icon = <Cloud className="w-3 h-3 text-green-300 md:h-3.5 md:w-3.5 md:text-emerald-500" />;
  let label = s.lastSyncedAt ? `Synced ${new Date(s.lastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'Online';
  let title = 'Everything is saved to the cloud as you work.';
  if (s.state === 'local_only') { icon = <HardDrive className="w-3 h-3 opacity-80 md:h-3.5 md:w-3.5" />; label = 'On this device'; title = 'Your plan keeps data on this device only. Upgrade to sync to the cloud.'; }
  else if (s.state === 'offline') { icon = <CloudOff className="w-3 h-3 text-red-300 md:h-3.5 md:w-3.5 md:text-red-500" />; label = waiting ? `Offline · ${waiting} saved here` : 'Offline'; title = 'You are offline. Everything is saved on this device and syncs the moment you are back online.'; }
  else if (s.state === 'syncing') { icon = <Loader2 className="w-3 h-3 animate-spin text-yellow-300 md:h-3.5 md:w-3.5 md:text-amber-500" />; label = 'Syncing…'; title = 'Syncing now.'; }
  else if (s.state === 'error') { icon = <AlertTriangle className="w-3 h-3 text-yellow-300 md:h-3.5 md:w-3.5 md:text-amber-500" />; label = `Sync problem${waiting ? ` · ${waiting} waiting` : ''}`; title = `${s.lastError ?? 'Could not sync.'} Tap to try again.`; }
  else if (waiting) { label = `${waiting} waiting`; title = 'Sending your latest changes.'; }

  const disabled = s.state === 'local_only' || s.state === 'syncing' || !s.online;
  return (
    <button
      type="button" onClick={() => void syncCoordinator.syncNow('manual')} disabled={disabled} title={title}
      aria-live="polite" aria-label={`Sync status: ${label}. ${disabled ? '' : 'Tap to sync now.'}`}
      className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-xs hover:bg-white/10 md:hover:bg-surface-muted disabled:hover:bg-transparent"
    >
      {icon}<span>{label}</span>
    </button>
  );
};

export default SyncChip;
