import { Building2, Eye, ArrowRight } from 'lucide-react';
import { enterWatchMode } from '../../watch/session';

interface RoleGateProps {
  /** Agent / manager path: continue to the normal sign-in (false) or sign-up (true). */
  onManage: (signUp: boolean) => void;
  /** "Just looking": show the website without choosing. */
  onBrowse: () => void;
}

/** First screen for anyone who is not signed in: pick what you need, with a plain label of who each option is for. */
export default function RoleGate({ onManage, onBrowse }: RoleGateProps) {
  return (
    <div className="force-light flex min-h-screen items-center justify-center bg-gradient-to-br from-blue-600 via-purple-600 to-indigo-800 px-4 py-8">
      <div className="w-full max-w-xl rounded-3xl bg-white p-6 shadow-2xl sm:p-8">
        <h1 className="text-center text-2xl font-bold text-gray-900">What do you need today?</h1>
        <p className="mt-1 text-center text-sm text-gray-500">Pick the one that describes you. You can change it later.</p>

        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          <section className="flex flex-col rounded-2xl border-2 border-blue-200 bg-blue-50 p-4" aria-labelledby="rg-manage">
            <span className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-blue-600 text-white"><Building2 className="h-6 w-6" aria-hidden="true" /></span>
            <span className="mb-1 w-fit rounded-full bg-blue-600 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-white">Agents &amp; managers</span>
            <h2 id="rg-manage" className="mt-1 text-lg font-bold text-blue-900">I manage properties</h2>
            <p className="mt-1 flex-1 text-sm text-blue-900/80">Agents, property managers and landlords who run their own properties on Plot Yangu: billing tenants and collecting rent. This needs an account.</p>
            <button type="button" onClick={() => onManage(true)} className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 font-semibold text-white hover:bg-blue-700">
              Create account <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
            <button type="button" onClick={() => onManage(false)} className="mt-2 w-full rounded-xl border border-blue-300 bg-white px-4 py-2.5 text-sm font-semibold text-blue-700 hover:bg-blue-100">
              I already have an account: Sign in
            </button>
          </section>

          <section className="flex flex-col rounded-2xl border-2 border-emerald-200 bg-emerald-50 p-4" aria-labelledby="rg-owner">
            <span className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-600 text-white"><Eye className="h-6 w-6" aria-hidden="true" /></span>
            <span className="mb-1 w-fit rounded-full bg-emerald-600 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-white">Landlords with an agent</span>
            <h2 id="rg-owner" className="mt-1 text-lg font-bold text-emerald-900">An agent manages my property</h2>
            <p className="mt-1 flex-1 text-sm text-emerald-900/80">You are the landlord and your agent runs your property on Plot Yangu. Landlord Watch shows rent paid and what you will receive. No account, no password: just a code to your phone or email.</p>
            <button type="button" onClick={enterWatchMode} className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-3 font-semibold text-white hover:bg-emerald-700">
              Open Landlord Watch <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </section>
        </div>

        <button type="button" onClick={onBrowse} className="mt-5 block w-full text-center text-sm font-medium text-gray-500 underline hover:text-gray-700">
          Just looking? See what Plot Yangu does
        </button>
      </div>
    </div>
  );
}
