/* eslint-disable @typescript-eslint/no-explicit-any -- SQLite rows and Firestore documents are untyped at this boundary */
// Signing in as a MEMBER (office admin, agent, caretaker, manager, accountant). The legacy login finds the person's own users/{nationalId}
// document (a plain stub marked memberOf). The local database, however, is keyed by the ROOT account: every row belongs to the
// root, and the sync paths are users/{rootId}/... So after the Firebase sign-in we open the member's context (claims refresh:
// invited -> active; session) and present the legacy flow with a user whose id/tier/storage/company are the ROOT's and whose
// name/email/phone stay the member's (so offline sign-in with their own email and password keeps working).
import { currentAuthUser } from './firebase';
import { bootstrapSession, getSession } from './sessionStore';

export class MemberLoginError extends Error {}

export async function adaptMemberLogin<T extends Record<string, any>>(firestoreUser: T): Promise<T> {
  const isMember = !!firestoreUser?.memberOf || firestoreUser?.creationType === 'member';
  if (!isMember) return firestoreUser;
  const fb = currentAuthUser();
  if (!fb) throw new MemberLoginError('Not signed in.');
  const root = await bootstrapSession(fb);
  const s = getSession();
  if (!root || !s.ready || !s.rootId) {
    throw new MemberLoginError('Could not open the account you were added to. Check your connection and try again.');
  }
  if (!['manager', 'caretaker', 'office_admin', 'agent', 'accountant'].includes(s.me.role)) {
    throw new MemberLoginError('Your access to this account is not active. Ask the account owner.');
  }
  const rootId = Number(s.rootId);
  return {
    ...firestoreUser,
    id: rootId,
    localId: rootId,
    tier: (root.tier as string) || 'free',
    type: (root.type as string) || 'paid',
    storage: root.storage !== false,
    isPremium: root.isPremium ?? true,
    company: root.company ?? firestoreUser.company,
  };
}
