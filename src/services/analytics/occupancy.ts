export interface UnitFact { rent: number; occupied: boolean }

/** occupied units / total units, 0..1 (0 when there are no units). */
export const occupancyRate = (units: UnitFact[]): number => (units.length === 0 ? 0 : units.filter((u) => u.occupied).length / units.length);
/** Sum of every unit's rent: what the property would earn at 100% occupancy. */
export const potentialRent = (units: UnitFact[]): number => units.reduce((s, u) => s + (u.rent || 0), 0);
/** potentialRent minus the rent of occupied units: what vacancy costs per month. */
export const vacancyLoss = (units: UnitFact[]): number => potentialRent(units) - units.filter((u) => u.occupied).reduce((s, u) => s + (u.rent || 0), 0);
