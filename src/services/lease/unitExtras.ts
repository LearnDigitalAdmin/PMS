// A lease comes ready-made from the unit: the condition report is ticked from the unit's condition status, meter readings are the unit's current
// readings, and the "other charges" sentence is built from the unit's rates and the property's fixed fees. Nothing to type.
import { database } from '../database/Database';
import { chargesText, emptyUnitConfig } from '../billing/billing';
import { emptyCondition, type Cond, type UnitCondition } from './unitCondition';

const TICK: Record<'new' | 'maintained' | 'old', Cond> = { new: 'good', maintained: 'good', old: 'fair' };
const LABEL = { new: 'New', maintained: 'Maintained', old: 'Old (normal visible wear)' } as const;

export async function leaseExtrasForUnit(propertyId: number, unitNumber: string): Promise<{ condition: UnitCondition; charges: string } | null> {
  try {
    const [property, units] = await Promise.all([database.getPropertyById(propertyId), database.getUnitsByProperty(propertyId)]);
    const unit = units.find((u) => u.unitNumber === unitNumber); if (!unit) return null;
    const cfg = unit.config ?? emptyUnitConfig();
    const base = emptyCondition();
    const tick = TICK[unit.condition] ?? 'good';
    return {
      condition: {
        ...base, items: base.items.map((i) => ({ ...i, condition: tick })),
        waterMeter: cfg.water.has ? String(cfg.water.reading) : 'No meter', powerMeter: cfg.power.has ? String(cfg.power.reading) : 'No meter',
        notes: `Overall condition of the unit at handover: ${LABEL[unit.condition] ?? 'Maintained'}. All items marked from this status; the tenant may add omissions within 7 days.`,
        recordedAt: new Date().toISOString().slice(0, 10),
      },
      charges: chargesText(cfg, property?.config?.fixedFees ?? [], units.length, units.filter((u) => u.status === 'occupied').length),
    };
  } catch { return null; }
}
