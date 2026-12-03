import React, { useEffect, useState } from 'react';
import { Palette, Check, Lock } from 'lucide-react';
import {
  type BrandProfile, canWhiteLabel, getBrandProfile, saveBrandProfile, clearBrandProfile, normalizeLogo, safeHex, LOGO_SPEC, DEFAULT_ACCENT,
} from '../../services/settings/BrandingSettings';
import { useSession } from '../../services/multiuser';

const blank = (): BrandProfile => ({ enabled: true, displayName: '', accent: DEFAULT_ACCENT });
const input = 'w-full px-3 py-2 border border-line-strong rounded-lg focus:ring-2 focus:ring-blue-500 dark:bg-gray-700 dark:text-white';

// White-label editor for Pro / Business / Enterprise. Pick HO or an office, upload a logo, save.
const BrandingSettings: React.FC<{ user: { tier?: string } | null }> = ({ user }) => {
  const { offices } = useSession();
  const [scope, setScope] = useState('ho');
  const [p, setP] = useState<BrandProfile>(blank());
  const [msg, setMsg] = useState('');
  const allowed = canWhiteLabel(user);

  useEffect(() => { setP(getBrandProfile(scope) || blank()); setMsg(''); }, [scope]);
  const set = (k: keyof BrandProfile, v: string | boolean) => setP((s) => ({ ...s, [k]: v }));

  const onLogo = async (f?: File) => {
    if (!f) return;
    try { const r = await normalizeLogo(f); set('logo', r.dataUrl); setMsg(r.note); } catch (e) { setMsg((e as Error).message); }
  };
  const save = () => {
    if (!p.displayName.trim()) { setMsg('Display name is required.'); return; }
    saveBrandProfile(scope, { ...p, accent: safeHex(p.accent) }); setMsg('Saved. New invoices and receipts use this branding.');
  };

  if (!allowed) {
    return (
      <div className="ui-card p-6 mb-6 flex items-center gap-2 text-ink-subtle">
        <Lock className="w-5 h-5" /> White-label invoices and receipts are available on Pro, Business and Enterprise plans.
      </div>
    );
  }
  const F = (label: string, k: keyof BrandProfile, ph = '') => (
    <div><label className="block text-sm font-medium text-ink-soft mb-1">{label}</label>
      <input className={input} placeholder={ph} value={(p[k] as string) || ''} onChange={(e) => set(k, e.target.value)} /></div>
  );
  return (
    <div className="ui-card p-6 mb-6">
      <div className="flex items-center gap-2 mb-2"><Palette className="w-5 h-5 text-purple-500" /><h3 className="text-lg font-bold text-ink">White-label branding</h3></div>
      <p className="text-sm text-ink-subtle mb-4">Your name, logo and details replace ours on invoices and receipts. Offices inherit anything you leave blank from Head Office.</p>
      <div className="space-y-4">
        <div><label className="block text-sm font-medium text-ink-soft mb-1">Applies to</label>
          <select className={input} value={scope} onChange={(e) => setScope(e.target.value)}>
            <option value="ho">Head office / company</option>
            {(offices || []).map((o: { id: string; name: string }) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select></div>
        {F('Display name *', 'displayName', 'Acme Properties Ltd')}
        {F('Office / branch label', 'officeName', 'Nakuru Branch')}
        {F('Address', 'address')}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">{F('Phone', 'phone')}{F('Email', 'email')}{F('Website', 'website')}{F('KRA PIN', 'taxPin')}{F('Registration no.', 'regNo')}
          <div><label className="block text-sm font-medium text-ink-soft mb-1">Accent colour</label>
            <input type="color" value={safeHex(p.accent)} onChange={(e) => set('accent', e.target.value)} className="h-10 w-full rounded" /></div></div>
        {F('Invoice footer note', 'footerNote', 'Thank you for your prompt payment.')}
        <div><label className="block text-sm font-medium text-ink-soft mb-1">Logo</label>
          <input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => onLogo(e.target.files?.[0])} />
          <p className="text-xs text-ink-subtle mt-1">PNG/JPG/WebP, max 1 MB, min {LOGO_SPEC.MIN_W}x{LOGO_SPEC.MIN_H}px, shape 1:1 to 4:1. Auto-fitted into a fixed {LOGO_SPEC.PX_W}x{LOGO_SPEC.PX_H} box so placement is identical everywhere.</p>
          {p.logo && <img src={p.logo} alt="Logo preview" className="mt-2 border border-line rounded" style={{ width: 225, height: 75 }} />}</div>
        <div className="flex items-center gap-3">
          <button type="button" onClick={save} className="px-4 py-2 rounded-lg bg-purple-600 text-white flex items-center gap-2"><Check className="w-4 h-4" />Save</button>
          <button type="button" onClick={() => { clearBrandProfile(scope); setP(blank()); setMsg('Cleared.'); }} className="px-4 py-2 rounded-lg border border-line-strong">Clear</button>
          <span className="text-sm text-ink-subtle">{msg}</span>
        </div>
      </div>
    </div>
  );
};
export default BrandingSettings;
