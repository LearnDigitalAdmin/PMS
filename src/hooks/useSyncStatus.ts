import { useSyncExternalStore } from 'react';
import { syncCoordinator, type SyncSnapshot } from '../services/sync/SyncCoordinator';

/** Live sync state for the UI: online/offline, how many changes are waiting, when it last synced. */
export function useSyncStatus(): SyncSnapshot {
  return useSyncExternalStore(syncCoordinator.subscribe, syncCoordinator.getSnapshot, syncCoordinator.getSnapshot);
}
