// Test double only (a .spec.ts file: not built, not deployed). Just enough Firestore for firestoreDelegateStore and allocateOwnerIdFor:
// nested collections, doc get/set/create/update/delete (FieldValue sentinels), getAll, batch, transactions (reads before writes enforced,
// optimistic retry), where ==, orderBy documentId, limit, count().
import type { Firestore } from "firebase-admin/firestore";

const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const kind = (v: unknown): string => (v && typeof v === "object" ? (v as object).constructor.name : "");
function apply(cur: Record<string, unknown>, data: Record<string, unknown>, merge: boolean): Record<string, unknown> {
  const out: Record<string, unknown> = merge ? { ...cur } : {};
  for (const [k, v] of Object.entries(data)) {
    const t = kind(v);
    if (t === "DeleteTransform") delete out[k];
    else if (t === "NumericIncrementTransform") out[k] = (Number(out[k]) || 0) + (v as { operand: number }).operand;
    else if (t === "ArrayUnionTransform") out[k] = [...new Set([...((out[k] as unknown[]) ?? []), ...(v as { elements: unknown[] }).elements])];
    else if (t === "ServerTimestampTransform") out[k] = "<server-timestamp>";
    else if (v !== undefined) out[k] = clone(v);
  }
  return out;
}
const get = (o: unknown, p: string): unknown => p.split(".").reduce<unknown>((a, k) => (a == null ? undefined : (a as Record<string, unknown>)[k]), o);

export class FakeDb {
  docs = new Map<string, Record<string, unknown>>();
  ver = new Map<string, number>();
  tx: { reads: Map<string, number>; wrote: boolean } | null = null;
  seed(m: Record<string, Record<string, unknown>>): this { for (const [p, d] of Object.entries(m)) this.docs.set(p, clone(d)); return this; }
  read(p: string): Record<string, any> | undefined { return clone(this.docs.get(p)) as Record<string, any> | undefined; }
  list(prefix: string): string[] { return [...this.docs.keys()].filter((p) => p.startsWith(prefix)).sort(); }
  private write(p: string, d: Record<string, unknown> | null): void { if (d) this.docs.set(p, d); else this.docs.delete(p); this.ver.set(p, (this.ver.get(p) ?? 0) + 1); }
  collection(path: string): any { return new Col(this, path); }
  async getAll(...refs: Ref[]): Promise<Snap[]> { return Promise.all(refs.map((r) => r.get())); }
  batch(): any {
    const ops: Array<() => Promise<void>> = []; const b: any = {
      set: (r: Ref, d: any, o?: any) => (ops.push(() => r.set(d, o)), b), update: (r: Ref, d: any) => (ops.push(() => r.update(d)), b),
      create: (r: Ref, d: any) => (ops.push(() => r.create(d)), b), delete: (r: Ref) => (ops.push(() => r.delete()), b),
      commit: async () => { for (const o of ops) await o(); },
    }; return b;
  }
  async runTransaction<T>(fn: (t: any) => Promise<T>, attempt = 0): Promise<T> {
    const tx = { reads: new Map<string, number>(), wrote: false }; const pending: Array<() => Promise<void>> = [];
    const t = {
      get: async (r: Ref) => { if (tx.wrote) throw new Error("Firestore transactions require all reads to be executed before all writes."); tx.reads.set(r.path, this.ver.get(r.path) ?? 0); return r.get(); },
      set: (r: Ref, d: any, o?: any) => { tx.wrote = true; pending.push(() => r.set(d, o)); return t; }, update: (r: Ref, d: any) => { tx.wrote = true; pending.push(() => r.update(d)); return t; },
      create: (r: Ref, d: any) => { tx.wrote = true; pending.push(() => r.create(d)); return t; }, delete: (r: Ref) => { tx.wrote = true; pending.push(() => r.delete()); return t; },
    };
    const res = await fn(t); await Promise.resolve();
    for (const [p, v] of tx.reads) if ((this.ver.get(p) ?? 0) !== v) { if (attempt >= 8) throw new Error("ABORTED"); return this.runTransaction(fn, attempt + 1); }
    for (const w of pending) await w(); return res;
  }
  _w(p: string, d: Record<string, unknown> | null) { this.write(p, d); }
  asFirestore(): Firestore { return this as unknown as Firestore; }
}
class Snap {
  constructor(public ref: Ref, private d: Record<string, unknown> | undefined) {}
  get exists(): boolean { return this.d !== undefined; } get id(): string { return this.ref.id; }
  data(): Record<string, unknown> | undefined { return clone(this.d); } get(f: string): any { return clone(get(this.d, f)); }
}
class Ref {
  constructor(private db: FakeDb, public path: string) {} get id(): string { return this.path.split("/").pop()!; }
  collection(n: string): Col { return new Col(this.db, `${this.path}/${n}`); }
  async get(): Promise<Snap> { return new Snap(this, this.db.docs.get(this.path)); }
  async set(d: Record<string, unknown>, o?: { merge?: boolean }): Promise<void> { this.db._w(this.path, apply(this.db.docs.get(this.path) ?? {}, d, !!o?.merge)); }
  async create(d: Record<string, unknown>): Promise<void> { if (this.db.docs.has(this.path)) throw Object.assign(new Error(`ALREADY_EXISTS ${this.path}`), { code: 6 }); this.db._w(this.path, apply({}, d, false)); }
  async update(d: Record<string, unknown>): Promise<void> { const c = this.db.docs.get(this.path); if (!c) throw Object.assign(new Error(`NOT_FOUND ${this.path}`), { code: 5 }); this.db._w(this.path, apply(c, d, true)); }
  async delete(): Promise<void> { this.db._w(this.path, null); }
}
class Col {
  constructor(private db: FakeDb, public path: string, private f: Array<[string, string, unknown]> = [], private lim: number | null = null) {}
  doc(id: string): Ref { return new Ref(this.db, `${this.path}/${id}`); }
  where(f: string, op: string, v: unknown): Col { return new Col(this.db, this.path, [...this.f, [f, op, v]], this.lim); }
  limit(n: number): Col { return new Col(this.db, this.path, this.f, n); }
  private match(): Snap[] {
    const out: Snap[] = [];
    for (const [p, d] of this.db.docs) {
      const parts = p.split("/"); if (parts.slice(0, -1).join("/") !== this.path) continue;
      if (this.f.every(([f, op, v]) => (op === "==" ? get(d, f) === v : op === "in" ? (v as unknown[]).includes(get(d, f)) : false))) out.push(new Snap(new Ref(this.db, p), d));
    }
    return this.lim != null ? out.slice(0, this.lim) : out;
  }
  async get(): Promise<{ docs: Snap[]; empty: boolean; size: number }> { const docs = this.match(); return { docs, empty: !docs.length, size: docs.length }; }
  count(): { get: () => Promise<{ data: () => { count: number } }> } { return { get: async () => ({ data: () => ({ count: this.match().length }) }) }; }
}
