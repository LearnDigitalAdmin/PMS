// Process-wide handles the data layer reads (set once by the session bootstrap, cleared on sign-out). Keeping them here lets
// Database.tsx stay free of Firebase and of any knowledge about who is signed in beyond these two small functions.
import type { IdLeaser } from './idLease.ts';
import type { IdKind } from './idLease.logic.ts';
import type { SessionLite } from './stamp.ts';

let leaser: IdLeaser | null = null;
let session: SessionLite | null = null;
let officeCodes: Record<string, string> = {};

export function configureRuntime(next: { leaser?: IdLeaser | null; session?: SessionLite | null; officeCodes?: Record<string, string> }): void {
  if (next.leaser !== undefined) leaser = next.leaser;
  if (next.session !== undefined) session = next.session;
  if (next.officeCodes !== undefined) officeCodes = next.officeCodes;
}
export function clearRuntime(): void { leaser = null; session = null; officeCodes = {}; }

export function currentSession(): SessionLite | null { return session; }
export function officeCodeOf(officeId: string): string | null { return officeCodes[officeId] ?? null; }

/** Next leased id, or null when the account is not multi-user / nothing is configured (caller uses its legacy generator). */
export async function leaseNext(kind: IdKind): Promise<number | null> {
  return leaser ? leaser.next(kind) : null;
}
