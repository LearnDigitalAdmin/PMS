// Highest id ever issued or seen per table, per signed-in user. Ids must never be reused, even after a delete:
// deletes are soft in the cloud (deleted: true), so a reused id would silently overwrite that tombstone/history.
const who = (): string => { try { return String(JSON.parse(localStorage.getItem('currentUser') || 'null')?.id ?? '0'); } catch { return '0'; } };
const key = (kind: string) => `idHW:${who()}:${kind}`;
export const idHighWater = {
  get(kind: 'properties' | 'invoices'): number { try { return Number(localStorage.getItem(key(kind))) || 0; } catch { return 0; } },
  bump(kind: 'properties' | 'invoices', id: number): void { try { if (Number.isFinite(id) && id > this.get(kind)) localStorage.setItem(key(kind), String(id)); } catch { /* storage unavailable: local MAX still applies */ } },
};
