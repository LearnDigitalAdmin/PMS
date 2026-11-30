// Error copy for the member/office callables (contract section 9). Works with Firebase HttpsError (code 'functions/…', message = contract string) and the mock.
export interface ExistingMatch { uid: string; nameMasked: string; phoneMasked: string; emailMasked: string; kinds: string[]; ownsPmsAccount: boolean; memberOfRootId: string | null }
export type MemberErrorKey = 'already-registered' | 'owns-pms-account' | 'already-member-elsewhere' | 'plan-limit' | 'forbidden-role' | 'office-required' | 'admin-required' | 'ID_LEASE_EXHAUSTED' | 'unknown';
export interface MemberError { key: MemberErrorKey; message: string; matches?: ExistingMatch[]; limit?: number; have?: number }

const KEYS: MemberErrorKey[] = ['already-registered', 'owns-pms-account', 'already-member-elsewhere', 'plan-limit', 'forbidden-role', 'office-required', 'admin-required', 'ID_LEASE_EXHAUSTED'];

export function memberError(e: unknown): MemberError {
  const err = (e ?? {}) as { message?: string; code?: string; details?: { matches?: ExistingMatch[]; limit?: number; have?: number } };
  const raw = `${err.message ?? ''}`;
  const key = KEYS.find((k) => raw.includes(k)) ?? 'unknown';
  const d = err.details ?? {};
  const copy: Record<MemberErrorKey, string> = {
    'already-registered': 'This person is already registered on Samuhia. Check the details below and confirm it is the same person to add them.',
    'owns-pms-account': 'This person already owns their own Plot Yangu account, so they cannot be added as a team member.',
    'already-member-elsewhere': 'This person is already a team member on another Plot Yangu account. They can belong to only one account at a time.',
    'plan-limit': `Your plan has reached its limit${d.limit !== undefined ? ` (${d.have ?? '?'} of ${d.limit} used)` : ''}. Upgrade the plan or remove someone first.`,
    'forbidden-role': 'You are not allowed to add this kind of team member.',
    'office-required': 'Choose an office for this person.',
    'admin-required': 'An office needs an administrator. Fill in the administrator details.',
    'ID_LEASE_EXHAUSTED': 'Connect once to keep adding.',
    unknown: 'Something went wrong. Please try again.',
  };
  return { key, message: copy[key], matches: d.matches, limit: d.limit, have: d.have };
}
