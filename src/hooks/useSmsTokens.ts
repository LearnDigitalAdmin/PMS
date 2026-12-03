import { useSyncExternalStore } from 'react';
import { doc, getDocFromServer, onSnapshot } from 'firebase/firestore';
import { db } from '../services/database/FirebaseSync';

/**
 * Live SMS credit balance (users/{id}.tokens, Firestore only; never SQLite).
 * ONE shared listener per account, so the top bar, Communications and the SMS modal can never disagree.
 * A cached snapshot never overwrites a value already confirmed by the server (that was the stale-number
 * flicker when switching tabs), and the balance is re-read from the server when the tab regains focus.
 */
interface Snap { tokens: number | null; loading: boolean }
interface Entry { snap: Snap; serverSeen: boolean; subs: Set<() => void>; unsub?: () => void }
const entries = new Map<string, Entry>();
const NONE: Snap = { tokens: null, loading: false };
const LOADING: Snap = { tokens: null, loading: true };

function apply(e: Entry, tokens: number | null, fromCache: boolean) {
  if (fromCache && e.serverSeen) return;
  if (!fromCache) e.serverSeen = true;
  if (e.snap.tokens === tokens && !e.snap.loading) return;
  e.snap = { tokens, loading: false };
  e.subs.forEach((f) => f());
}

function subscribeTo(id: string, cb: () => void): () => void {
  let e = entries.get(id);
  if (!e) { e = { snap: LOADING, serverSeen: false, subs: new Set() }; entries.set(id, e); }
  e.subs.add(cb);
  if (!e.unsub) {
    const entry = e;
    entry.unsub = onSnapshot(doc(db, 'users', id), { includeMetadataChanges: true },
      (s) => apply(entry, s.exists() ? Number(s.data()?.tokens ?? 0) : 0, s.metadata.fromCache),
      (err) => { console.error('useSmsTokens: listener error', err); entry.snap = { tokens: entry.snap.tokens, loading: false }; entry.subs.forEach((f) => f()); });
  }
  return () => {
    const cur = entries.get(id);
    if (!cur) return;
    cur.subs.delete(cb);
    if (cur.subs.size === 0) { cur.unsub?.(); entries.delete(id); }
  };
}

/** Force a server read now (after a send or purchase, and when the tab regains focus). */
export async function refreshSmsTokens(userId: number | string | undefined): Promise<void> {
  const id = userId ? String(userId) : '';
  const e = id ? entries.get(id) : undefined;
  if (!e) return;
  try { const s = await getDocFromServer(doc(db, 'users', id)); apply(e, s.exists() ? Number(s.data()?.tokens ?? 0) : 0, false); } catch { /* offline: keep last value */ }
}

if (typeof document !== 'undefined') {
  const refreshAll = () => { if (document.visibilityState === 'visible') entries.forEach((_, id) => void refreshSmsTokens(id)); };
  document.addEventListener('visibilitychange', refreshAll);
  window.addEventListener('focus', refreshAll);
}

export function useSmsTokens(userId: number | string | undefined) {
  const id = userId ? String(userId) : '';
  const snap = useSyncExternalStore(
    (cb) => (id ? subscribeTo(id, cb) : () => {}),
    () => (id ? entries.get(id)?.snap ?? LOADING : NONE),
    () => NONE,
  );
  return snap;
}
