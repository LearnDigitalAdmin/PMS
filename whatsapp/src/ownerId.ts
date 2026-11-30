/** Property owner ids: PYP-NNNN, a 4-digit scaling number that simply grows to 5 digits after PYP-9999. */
export const OWNER_ID_PATTERN = /^PYP-\d{4,}$/;

export function formatOwnerId(n: number): string {
  if (!Number.isSafeInteger(n) || n < 1) throw new Error(`Invalid owner counter: ${n}`);
  return `PYP-${String(n).padStart(4, "0")}`;
}

/**
 * Allocates (or returns the already allocated) PYP-NNNN owner id of a property. One transactional counter keeps every id unique and the
 * per-property index document makes it idempotent: a retry, a second device or the desk delegate all get the same id back.
 * Shared by the allocatePropertyOwnerId callable and the desk delegate so there is ONE implementation.
 */
export async function allocateOwnerIdFor(
  db: import("firebase-admin/firestore").Firestore, userId: string, propertyId: string,
): Promise<string> {
  const { FieldValue } = await import("firebase-admin/firestore");
  const counterRef = db.collection("counters").doc("propertyOwnerId");
  const indexRef = db.collection("propertyOwnerIds").doc(`${userId}_${propertyId}`);
  return db.runTransaction(async (tx) => {
    const existing = await tx.get(indexRef);
    const known = existing.data()?.ownerId;
    if (typeof known === "string" && OWNER_ID_PATTERN.test(known)) return known;
    const counter = await tx.get(counterRef);
    const next = Number(counter.data()?.last ?? 0) + 1;
    const id = formatOwnerId(next);
    tx.set(counterRef, { last: next }, { merge: true });
    tx.set(indexRef, { ownerId: id, userId, propertyId, createdAt: FieldValue.serverTimestamp() });
    tx.set(db.collection("propertyOwnerIds").doc(id), { ownerId: id, userId, propertyId, createdAt: FieldValue.serverTimestamp() });
    return id;
  });
}
