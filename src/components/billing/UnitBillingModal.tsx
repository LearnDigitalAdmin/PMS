import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { database, type Unit } from '../../services/database/Database';
import { UNIT_CONDITIONS, unitSizeLabel, type UnitCondition } from '../../services/database/Units';
import { emptyUnitConfig, type MeterConfig, type UnitConfig } from '../../services/billing/billing';

const inp = 'w-full px-2 py-1.5 border border-line rounded-lg text-sm';
const num = (s: string) => (s === '' ? 0 : Math.max(0, Number(s) || 0));

const MeterRow: React.FC<{ label: string; m: MeterConfig; onChange: (m: MeterConfig) => void; standing?: boolean }> = ({ label, m, onChange, standing }) => (
  <div className="text-xs">
    <label className="flex items-center gap-2 font-medium"><input type="checkbox" checked={m.has} onChange={(e) => onChange({ ...m, has: e.target.checked })} /> {label} meter</label>
    {m.has && (
      <div className="grid grid-cols-3 gap-2 mt-1">
        <label>Current reading<input className={inp} type="number" min={0} value={m.reading || ''} onChange={(e) => onChange({ ...m, reading: num(e.target.value) })} /></label>
        <label>Price per unit (KES)<input className={inp} type="number" min={0} value={m.price || ''} onChange={(e) => onChange({ ...m, price: num(e.target.value) })} /></label>
        {standing && <label>Standing fee (KES)<input className={inp} type="number" min={0} value={m.standing || ''} onChange={(e) => onChange({ ...m, standing: num(e.target.value) })} /></label>}
      </div>
    )}
  </div>
);

/** Unit billing set-up: condition, water/power meters (reading, price, standing fee) and unit fixed fees. Skippable and editable any time. */
const UnitBillingModal: React.FC<{ propertyId: number; propertyName: string; onClose: () => void }> = ({ propertyId, propertyName, onClose }) => {
  const [units, setUnits] = useState<Unit[]>([]);
  const [cfg, setCfg] = useState<Record<number, UnitConfig>>({});
  const [cond, setCond] = useState<Record<number, UnitCondition>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    void (async () => {
      const us = await database.getUnitsByProperty(propertyId);
      setUnits(us); setCfg(Object.fromEntries(us.map((u) => [u.id, u.config ?? emptyUnitConfig()]))); setCond(Object.fromEntries(us.map((u) => [u.id, u.condition])));
    })();
  }, [propertyId]);

  const up = (id: number, p: Partial<UnitConfig>) => setCfg((c) => ({ ...c, [id]: { ...c[id], ...p } }));
  const save = async (skipMeters: boolean) => {
    setBusy(true); setErr('');
    try {
      for (const u of units) {
        const c = cfg[u.id] ?? emptyUnitConfig();
        // A unit with a meter must have its reading: required unless the agent chose "skip for now".
        if (!skipMeters) for (const [k, m] of [['Water', c.water], ['Power', c.power]] as const) if (m.has && !(m.reading >= 0 && m.price > 0)) throw new Error(`${u.unitNumber}: ${k} meter needs a reading and a price per unit (or untick it / skip for now).`);
        await database.updateUnit(u.id, { condition: cond[u.id], config: { ...c, billingSetUp: skipMeters ? c.billingSetUp : true } });
      }
      onClose();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-3" onClick={onClose}>
      <div className="bg-white rounded-2xl w-full max-w-3xl max-h-[92vh] overflow-y-auto p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex justify-between items-center mb-1"><h2 className="font-semibold">Unit billing &amp; condition · {propertyName}</h2><button onClick={onClose}><X size={18} /></button></div>
        <p className="text-xs text-ink-subtle mb-3">Set each unit's condition (the lease report is filled from it), meters, prices and fixed fees. Invoices and leases then fill themselves in. You can skip now and edit later from the property page.</p>
        {units.map((u) => {
          const c = cfg[u.id] ?? emptyUnitConfig();
          return (
            <div key={u.id} className="border border-line rounded-xl p-3 mb-3 space-y-2">
              <div className="flex items-center justify-between"><b className="text-sm">{u.unitNumber} <span className="font-normal text-ink-subtle">{unitSizeLabel(u.unitSize)}</span></b>
                <select className="border rounded-lg px-2 py-1 text-sm" value={cond[u.id] ?? 'maintained'} onChange={(e) => setCond({ ...cond, [u.id]: e.target.value as UnitCondition })}>{UNIT_CONDITIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></div>
              <MeterRow label="Water" m={c.water} standing onChange={(m) => up(u.id, { water: m })} />
              <MeterRow label="Power" m={c.power} onChange={(m) => up(u.id, { power: m })} />
              <div className="text-xs">Unit fixed fees (e.g. unit security)
                {c.fees.map((f, i) => (<div key={i} className="flex gap-2 mt-1"><input className={inp} placeholder="Name" value={f.name} onChange={(e) => up(u.id, { fees: c.fees.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} /><input className={`${inp} w-28`} type="number" min={0} value={f.amount || ''} onChange={(e) => up(u.id, { fees: c.fees.map((x, j) => (j === i ? { ...x, amount: Math.round(num(e.target.value)) } : x)) })} /><button className="text-red-600" onClick={() => up(u.id, { fees: c.fees.filter((_, j) => j !== i) })}>×</button></div>))}
                <button className="block text-blue-600 mt-1" onClick={() => up(u.id, { fees: [...c.fees, { name: '', amount: 0 }] })}>+ Add fee</button></div>
            </div>
          );
        })}
        {err && <p className="text-sm text-red-600 mb-2">{err}</p>}
        <div className="flex gap-2"><button className="flex-1 py-2.5 rounded-xl bg-blue-600 text-white disabled:opacity-50" disabled={busy} onClick={() => save(false)}>{busy ? 'Saving…' : 'Save'}</button><button className="px-4 py-2.5 rounded-xl border border-line" disabled={busy} onClick={() => save(true)}>Skip meters for now</button></div>
      </div>
    </div>
  );
};
export default UnitBillingModal;
