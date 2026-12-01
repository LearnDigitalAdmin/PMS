// Client-side audit writer (contract 11, P1): append-only docs at users/{root}/audit/{id}. Best-effort: auditing never blocks the
// action it records (offline or denied => dropped with a console warning; the server-side callables audit their own work).
import { doc, setDoc } from 'firebase/firestore';
import { fdb } from './firebase';
import { makeAudit } from './audit.logic';
import { currentSession, } from './runtime';
import { actorOf } from './stamp';

export async function writeAudit(action: string, entity: { kind: string; id: string | number }, summary: string, opts?: { before?: unknown; after?: unknown; officeId?: string }): Promise<void> {
  const s = currentSession();
  if (!s || !s.multiUser) return;
  try {
    const actor = actorOf(s);
    const entry = makeAudit(opts?.officeId ? { ...actor, officeId: opts.officeId } : actor, action, entity, summary, opts);
    await setDoc(doc(fdb(), `users/${s.rootId}/audit/${entry.id}`), JSON.parse(JSON.stringify(entry)));
  } catch (e) {
    console.warn('audit skipped:', e);
  }
}
