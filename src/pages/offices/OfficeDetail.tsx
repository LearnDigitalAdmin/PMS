// One office: its own dashboard (the view its admin sees), My Agents, and the Paystack delegation toggle.
import React, { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Building2 } from 'lucide-react';
import PageHeader from '../../components/ui/PageHeader';
import { EmptyState, Inline, Section } from '../../components/ui/states';
import { officeService, usePermissions, useSession } from '../shared/ports';
import AgencyDashboard from '../dashboard/AgencyDashboard';
import { AgentsPanel } from '../staff/MyAgents';

const OfficeDetail: React.FC = () => {
  const { officeId = '' } = useParams(); const { offices } = useSession(); const { can } = usePermissions(); const o = offices.find((x) => x.id === officeId);
  const [mode, setMode] = useState(o?.paystackMode ?? 'ho'); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  if (!o) return <EmptyState title="Office not found" action={<Link to="/offices" className="text-sm text-brand-600">Back to offices</Link>} />;
  const toggle = async () => { const next = mode === 'ho' ? 'own' : 'ho'; setBusy(true); setErr(null); try { await officeService.setPaystack(o.id, next); setMode(next); } catch { setErr('Could not change the payment setup.'); } finally { setBusy(false); } };
  return (
    <div className="space-y-5">
      <PageHeader title={o.name} subtitle={`Code ${o.code}`} icon={Building2} />
      <Link to="/offices" className="text-xs text-brand-600 hover:underline">All offices</Link>
      <AgencyDashboard officeId={o.id} embedded />
      <Section title="My Agents"><AgentsPanel officeId={o.id} /></Section>
      <Section title="Payments">
        {can('office.delegatePaystack') ? (
          <div className="space-y-2">
            <label className="flex min-h-10 items-center gap-3 text-sm text-ink"><input type="checkbox" role="switch" className="h-5 w-5" checked={mode === 'own'} disabled={busy} onChange={toggle} />Let this office set up its own Paystack account</label>
            <p className="text-xs text-ink-subtle">{mode === 'own' ? 'The office admin sets up payments. Money from this office settles to their account.' : 'Money from this office settles to the Head Office account.'}</p>
          </div>
        ) : mode === 'own' && can('office.ownPaystack', { officeId: o.id }) ? <Link to="/settings" className="inline-flex min-h-10 items-center rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white">Set up payments</Link>
          : <p className="text-sm text-ink-muted">Payments settle to the Head Office account.</p>}
        {err && <div className="mt-2"><Inline tone="error">{err}</Inline></div>}
      </Section>
    </div>
  );
};
export default OfficeDetail;
