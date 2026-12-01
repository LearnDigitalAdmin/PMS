// Thin handles to the already-initialised Firebase app (FirebaseSync.tsx owns initializeApp). Importing the SDK here, not
// FirebaseSync, avoids a circular import (FirebaseSync -> moneySync -> this file).
import { getApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';

export const REGION = 'africa-south1';
export const fdb = () => getFirestore(getApp());
export const currentAuthUser = () => getAuth(getApp()).currentUser;
export function callable<Req, Res>(name: string) {
  return httpsCallable<Req, Res>(getFunctions(getApp(), REGION), name);
}
/** HttpsError -> the contract's error string. The SDK exposes it as `message` (e.g. 'already-registered') and `details`. */
export function errorCode(e: unknown): string {
  const err = e as { message?: string; code?: string };
  return String(err?.message ?? err?.code ?? 'unknown');
}
export const isOnline = () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false);
