// "Rent transaction fees" — the extra cost of rent paid THROUGH THE SYSTEM (M-Pesa), listed per plan with the tenant's cut
// already taken off. Every number comes from the same fee schedule the accounting engine is tested against, so what is
// promised here is exactly what is charged and exactly what the books record.
import React, { useMemo, useState } from 'react';
import { feeTable, PLAN_TIERS, TENANT_SURCHARGE_CAP_MINOR, type PlanTier } from '../../services/accounting/feeSchedule';

const PLAN_LABEL: Record<PlanTier, string> = {
  free: 'Free', solo: 'Solo', business: 'Business', pro: 'Professional', enterprise: 'Enterprise',
};
const SAMPLES = [5000, 10000, 30000, 100000];
const kes = (n: number): string => `KES ${n.toLocaleString('en-KE', { maximumFractionDigits: 2, minimumFractionDigits: Number.isInteger(n) ? 0 : 2 })}`;
const pct = (n: number): string => `${n.toLocaleString('en-KE', { maximumFractionDigits: 2 })}%`;

interface Props {
  /** 'app' uses the app's theme tokens; 'marketing' is for the dark public page. */
  tone?: 'app' | 'marketing';
  /** Highlight the visitor's own plan. */
  currentTier?: string | null;
}

const RentTransactionFees: React.FC<Props> = ({ tone = 'app', currentTier }) => {
  const [rent, setRent] = useState(10000);
  const rows = useMemo(() => feeTable(Math.max(100, rent)), [rent]);
  const m = tone === 'marketing';
  const text = m ? 'text-blue-100/90' : 'text-ink';
  const muted = m ? 'text-blue-100/60' : 'text-ink-muted';
  const card = m ? 'bg-white/10 border-white/15' : 'bg-surface-muted border-line';
  const head = m ? 'text-white' : 'text-ink';
  const rowLine = m ? 'border-white/10' : 'border-line';
  const accent = m ? 'bg-emerald-400/15' : 'bg-green-50 dark:bg-green-500/10';
  const cap = TENANT_SURCHARGE_CAP_MINOR / 100;

  return (
    <section aria-labelledby="rent-fees-title" className={`rounded-2xl border p-4 md:p-6 ${card}`}>
      <h3 id="rent-fees-title" className={`text-lg md:text-xl font-bold ${head}`}>Rent transaction fees</h3>
      <p className={`text-sm mt-1 ${muted}`}>
        Charged only when a tenant pays rent through the system. Cash, bank or direct M-Pesa recorded by you cost nothing extra.
        This is on top of your plan price.
      </p>

      <div className="flex flex-wrap items-center gap-2 mt-4">
        <label className={`text-sm font-medium ${text}`} htmlFor="rent-fee-sample">Monthly rent</label>
        <div className="flex items-center gap-1">
          <span className={`text-sm ${muted}`}>KES</span>
          <input
            id="rent-fee-sample" type="number" inputMode="numeric" min={100} step={500} value={rent}
            onChange={(e) => setRent(Math.max(0, Math.round(Number(e.target.value) || 0)))}
            className={`w-28 rounded-lg border px-2 py-1 text-sm ${m ? 'bg-white/10 border-white/25 text-white' : 'bg-surface border-line text-ink'}`}
          />
        </div>
        {SAMPLES.map((s) => (
          <button
            key={s} type="button" onClick={() => setRent(s)}
            className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${rent === s ? (m ? 'bg-white/25 border-white/40 text-white' : 'bg-purple-600 border-purple-600 text-white') : (m ? 'border-white/25 text-blue-100/80 hover:bg-white/10' : 'border-line text-ink-muted hover:bg-surface')}`}
          >
            {s.toLocaleString('en-KE')}
          </button>
        ))}
      </div>

      <div className="overflow-x-auto mt-4 -mx-1 px-1">
        <table className={`w-full min-w-[34rem] text-sm text-left ${text}`}>
          <thead>
            <tr className={`border-b ${rowLine} ${muted} text-xs uppercase tracking-wide`}>
              <th scope="col" className="py-2 pr-3 font-semibold">Plan</th>
              <th scope="col" className="py-2 pr-3 font-semibold text-right">Platform fee</th>
              <th scope="col" className="py-2 pr-3 font-semibold text-right">Paystack share</th>
              <th scope="col" className="py-2 pr-3 font-semibold text-right">You pay</th>
              <th scope="col" className="py-2 pr-3 font-semibold text-right">Tenant pays</th>
              <th scope="col" className="py-2 font-semibold text-right">You receive</th>
            </tr>
          </thead>
          <tbody>
            {PLAN_TIERS.map((tier, i) => {
              const r = rows[i];
              const mine = currentTier && (currentTier === tier || (tier === 'free' && (currentTier === 'low' || currentTier === 'starter')) || (tier === 'pro' && currentTier === 'professional'));
              return (
                <tr key={tier} className={`border-b last:border-0 ${rowLine} ${mine ? accent : ''}`}>
                  <th scope="row" className="py-2.5 pr-3 font-semibold">
                    {PLAN_LABEL[tier]}{mine && <span className={`ml-2 text-[10px] font-bold uppercase ${muted}`}>your plan</span>}
                  </th>
                  <td className="py-2.5 pr-3 text-right tabular-nums">{pct(r.platformPct)}</td>
                  <td className="py-2.5 pr-3 text-right tabular-nums">{pct(r.paystackSharePct)}</td>
                  <td className="py-2.5 pr-3 text-right tabular-nums font-semibold">{pct(r.totalPct)} <span className={`font-normal ${muted}`}>({kes(r.costKes)})</span></td>
                  <td className="py-2.5 pr-3 text-right tabular-nums">{kes(r.tenantPays)}</td>
                  <td className="py-2.5 text-right tabular-nums font-semibold">{kes(r.youReceive)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <ul className={`mt-4 space-y-1.5 text-xs ${muted}`}>
        <li><strong className={text}>Platform fee</strong> is a percentage of the rent, lower on higher plans.</li>
        <li>
          <strong className={text}>Paystack share</strong> is Paystack's 1.5% minus the tenant's own 0.5% convenience charge
          (capped at {kes(cap)}), which the tenant pays on top of the rent. The tenant's cut is already taken off, so you never pay it.
          Above KES 30,000 the cap makes your share a little higher.
        </li>
        <li><strong className={text}>You receive</strong> is the rent less these fees; the tenant pays the rent plus their small charge.</li>
        <li>
          <strong className={text}>Agencies:</strong> these costs come out of your commission. A landlord is always paid the rent less your
          commission and agreed costs, never less transaction or platform fees.
        </li>
      </ul>
    </section>
  );
};

export default RentTransactionFees;
