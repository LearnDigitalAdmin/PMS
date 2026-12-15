// Unit condition report: attached to every tenancy agreement as Schedule 1 (move-in condition; compared on vacating for the deposit).
export type Cond = '' | 'good' | 'fair' | 'poor' | 'na';
export interface ConditionItem { area: string; item: string; condition: Cond; notes: string }
export interface UnitCondition { items: ConditionItem[]; waterMeter: string; powerMeter: string; keys: number; notes: string; recordedAt?: string }
export const COND_LABEL: Record<Cond, string> = { '': '____', good: 'Good', fair: 'Fair', poor: 'Poor', na: 'N/A' };

const rows: [string, string[]][] = [
  ['Living area', ['Walls and paint', 'Floor', 'Ceiling', 'Windows and curtain rails', 'Door and lock', 'Sockets and lights']],
  ['Bedrooms', ['Walls and paint', 'Floor', 'Windows', 'Door and lock', 'Wardrobe / fittings', 'Sockets and lights']],
  ['Kitchen', ['Sink and taps', 'Cabinets / counter', 'Walls and floor', 'Sockets and lights']],
  ['Bathroom / toilet', ['Toilet and cistern', 'Basin and taps', 'Shower and drainage', 'Walls, floor and door']],
  ['General', ['Water supply', 'Electricity supply', 'Gate / security fittings', 'Balcony / outside area']],
];
/** Blank checklist: nothing is marked "good" unless someone actually inspected. */
export const emptyCondition = (): UnitCondition => ({
  items: rows.flatMap(([area, its]) => its.map((item) => ({ area, item, condition: '' as Cond, notes: '' }))),
  waterMeter: '', powerMeter: '', keys: 2, notes: '',
});
