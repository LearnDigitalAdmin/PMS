import { useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowLeft, Check, Eye, Mail, RefreshCw, Smartphone } from 'lucide-react';
import { api } from '../api.ts';
import { checkSafaricomPhone } from '../../utils/safaricom';
import { Button, InlineError } from '../components/ui.tsx';
import { OtpInput } from '../components/OtpInput.tsx';
import { LangToggle } from '../components/LangToggle.tsx';
import { useCountdown } from '../useCountdown.ts';
import { useWatch } from '../useWatch.tsx';
import { formatCountdown } from '../format.ts';
import { signInErrorKey } from '../i18n.ts';
import { leaveWatchMode } from '../session.ts';
import { toSignInError } from '../errors.ts';

/** Landlord Watch sign-in: Kenyan mobile number -> SMS code, or email -> emailed code -> signInWithCustomToken (done inside api.auth.verify*). */
export default function WatchAuth() {
  const { t } = useWatch();
  const [mode, setMode] = useState<'phone' | 'email'>('phone');
  const [step, setStep] = useState<'phone' | 'code'>('phone');
  const [raw, setRaw] = useState('');
  const [e164, setE164] = useState('');
  const [local, setLocal] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cd = useCountdown(0);

  const sendCode = async (e?: FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    let id: string, shown: string;
    if (mode === 'email') {
      id = (step === 'phone' ? raw : e164).trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(id)) { setError(t('auth.err.invalid_email')); return; }
      shown = id;
    } else {
      const check = checkSafaricomPhone(step === 'phone' ? raw : e164);
      if (!check.ok) { setError(t('auth.err.invalid_number')); return; }
      id = check.e164; shown = check.local;
    }
    setBusy(true); setError(null);
    try {
      const r = mode === 'email' ? await api.auth.sendEmailOtp(id) : await api.auth.sendOtp(id);
      setE164(id); setLocal(shown); setCode(''); setStep('code'); cd.start(r.resendInSec);
    } catch (err) {
      const se = toSignInError(err);
      if (se.kind === 'cooldown') { setE164(id); setLocal(shown); setStep('code'); cd.start(se.retryAfterSec ?? 60); }
      setError(t(signInErrorKey(se.kind)));
    } finally { setBusy(false); }
  };

  const verify = async (e?: FormEvent) => {
    e?.preventDefault();
    if (busy || code.length !== 6) return;
    setBusy(true); setError(null);
    try { await (mode === 'email' ? api.auth.verifyEmailOtp(e164, code) : api.auth.verifyOtp(e164, code)); }
    catch (err) { setError(t(signInErrorKey(toSignInError(err).kind))); setCode(''); setBusy(false); }
    // On success the auth listener moves the app on; nothing else to do here.
  };

  return (
    <main className="app-canvas flex min-h-screen flex-col items-center px-4 py-6">
      <div className="mb-4 flex w-full max-w-md justify-end"><LangToggle /></div>
      <div className="w-full max-w-md rounded-3xl border border-line bg-surface p-6 shadow-pop">
        <div className="mb-5 flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-brand-600 text-white"><Eye className="h-6 w-6" aria-hidden="true" /></span>
          <div>
            <h1 className="text-lg font-bold text-ink">{t('app.name')}</h1>
            <p className="text-xs text-ink-subtle">{t('app.tagline')}</p>
          </div>
        </div>

        <p className="mb-4 inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800">
          <Check className="h-3.5 w-3.5" aria-hidden="true" />{t('auth.badge')}
        </p>
        <ol className="mb-5 grid grid-cols-3 gap-2 text-center text-[11px] leading-tight text-ink-muted">
          {(['auth.step1', 'auth.step2', 'auth.step3'] as const).map((k, i) => (
            <li key={k} className={`rounded-xl border px-1.5 py-2 ${i === 0 ? 'border-brand-500 bg-surface font-semibold text-ink' : 'border-line'}`}>
              <span className="mb-1 block text-sm font-bold">{i + 1}</span>{t(k)}
            </li>
          ))}
        </ol>
        <h2 className="text-base font-semibold text-ink">{t('auth.title')}</h2>
        <p className="mb-5 mt-1 text-sm text-ink-muted">{t('auth.subtitle')}</p>

        {step === 'phone' ? (
          <form onSubmit={sendCode} noValidate>
            <label htmlFor="lw-phone" className="mb-1 block text-sm font-medium text-ink-soft">{t(mode === 'email' ? 'auth.email' : 'auth.phone')}</label>
            <div className="relative">
              {mode === 'email'
                ? <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle" aria-hidden="true" />
                : <Smartphone className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle" aria-hidden="true" />}
              <input id="lw-phone" type={mode === 'email' ? 'email' : 'tel'} inputMode={mode === 'email' ? 'email' : 'tel'} autoComplete={mode === 'email' ? 'email' : 'tel'} autoFocus value={raw}
                onChange={(e) => { setRaw(e.target.value); setError(null); }}
                onPaste={(e) => { e.preventDefault(); setRaw(e.clipboardData.getData('text').trim()); setError(null); }}
                aria-describedby="lw-phone-hint lw-auth-error" aria-invalid={!!error}
                placeholder={mode === 'email' ? 'name@example.com' : '0712 345 678'}
                className="w-full rounded-xl border border-line-strong bg-surface py-3 pl-10 pr-3 text-base text-ink focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/30" />
            </div>
            <p id="lw-phone-hint" className="mt-1 text-xs text-ink-subtle">{t(mode === 'email' ? 'auth.emailHint' : 'auth.phoneHint')}</p>
            <div id="lw-auth-error"><InlineError message={error} /></div>
            <Button type="submit" busy={busy} disabled={!raw.trim()} className="mt-4 w-full">{t('auth.sendCode')}</Button>
            <button type="button" onClick={() => { setMode(mode === 'email' ? 'phone' : 'email'); setRaw(''); setError(null); }} className="mt-3 text-sm font-medium text-brand-700 hover:underline">
              {t(mode === 'email' ? 'auth.usePhone' : 'auth.useEmail')}
            </button>
          </form>
        ) : (
          <form onSubmit={verify} noValidate>
            <p className="mb-3 text-sm text-ink-muted">{t(mode === 'email' ? 'auth.codeSentEmail' : 'auth.codeSent', { phone: local })}</p>
            <OtpInput value={code} onChange={(v) => { setCode(v); setError(null); }} onSubmit={verify} label={t('auth.codeLabel')} disabled={busy} describedBy="lw-auth-error" />
            <div id="lw-auth-error"><InlineError message={error} /></div>
            <Button type="submit" busy={busy} disabled={code.length !== 6} className="mt-4 w-full">{t('auth.verify')}</Button>
            <div className="mt-3 flex items-center justify-between gap-2">
              <Button variant="ghost" onClick={() => void sendCode()} disabled={!cd.ready || busy} className="min-h-10 px-2">
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                <span aria-live="polite">{cd.ready ? t('auth.resend') : t('auth.resendIn', { time: formatCountdown(cd.left) })}</span>
              </Button>
              <button type="button" onClick={() => { setStep('phone'); setError(null); setCode(''); }} className="text-sm font-medium text-ink-subtle underline">{t(mode === 'email' ? 'auth.changeEmail' : 'auth.changeNumber')}</button>
            </div>
          </form>
        )}

        <p className="mt-5 text-xs text-ink-subtle">{t(mode === 'email' ? 'auth.noGoogleEmail' : 'auth.noGoogle')}</p>
        <button type="button" onClick={leaveWatchMode} className="mt-4 inline-flex min-h-10 items-center gap-1.5 text-sm font-medium text-brand-700 hover:underline">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />{t('auth.backToPms')}
        </button>
      </div>
    </main>
  );
}
