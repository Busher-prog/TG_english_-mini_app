'use client';

import { GraduationCap, Loader2, Send } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { useCabinet, CABINET_LOCALES } from '@/components/cabinet/i18n';
import { Field, TextInput } from '@/components/teacher/common';
import { Button } from '@/components/ui/button';
import { supabaseBrowser } from '@/lib/supabase-browser';
import { cn } from '@/lib/utils';

/** Only same-site paths inside the cabinet: never an open redirect. */
function safeNext(raw: string | null): string {
  if (!raw || !raw.startsWith('/teacher') || raw.startsWith('//') || raw.startsWith('/teacher/login')) return '/teacher';
  return raw;
}

function LoginForm() {
  const { t, locale, setLocale } = useCabinet();
  const params = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const supabase = supabaseBrowser();
  const [tg, setTg] = useState<'idle' | 'starting' | 'waiting' | 'expired' | 'error'>('idle');
  const [tgCode, setTgCode] = useState<string | null>(null);
  const [tgUrl, setTgUrl] = useState<string | null>(null);
  const [showEmail, setShowEmail] = useState(false);
  const next = safeNext(params.get('next'));

  // While the teacher confirms in the bot, ask every 2 seconds whether it is done (10 minutes at most).
  useEffect(() => {
    if (tg !== 'waiting') return;
    let stop = false;
    const tick = async () => {
      const r = (await fetch('/api/auth/teacher/telegram', { cache: 'no-store', credentials: 'same-origin' })
        .then((x) => x.json())
        .catch(() => ({ status: 'pending' }))) as { status: string };
      if (stop) return;
      if (r.status === 'ok') window.location.assign(next);
      else if (r.status === 'expired') setTg('expired');
      else timer = setTimeout(tick, 2000);
    };
    let timer = setTimeout(tick, 2000);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [tg, next]);

  // The bot link comes from the server first; then a real link opens Telegram (a pop-up opened
  // after a request is blocked by some browsers, and leaving this page would stop the waiting).
  const telegram = async () => {
    setError(null);
    setTg('starting');
    try {
      const res = await fetch('/api/auth/teacher/telegram', { method: 'POST', credentials: 'same-origin', signal: AbortSignal.timeout(20_000) });
      const body = (await res.json().catch(() => null)) as { url?: string; code?: string } | null;
      if (!res.ok || !body?.url) {
        setTgCode(body?.code ?? `HTTP ${res.status}`);
        setTg('error');
        return;
      }
      setTgUrl(body.url);
      setTg('waiting');
    } catch {
      setTgCode('NETWORK');
      setTg('error');
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setError(null);
    const { error: err } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (err) {
      setBusy(false);
      setError(t('login.failed'));
      return;
    }
    // Check the server accepts this account (TEACHER_EMAILS) before entering the cabinet.
    const res = await fetch('/api/v1/teacher/groups', { credentials: 'same-origin', cache: 'no-store' });
    if (res.status === 403) {
      await supabase.auth.signOut();
      setBusy(false);
      setError(t('login.forbidden'));
      return;
    }
    window.location.assign(next);
  };

  return (
    <main className="grid min-h-dvh place-items-center bg-background px-5 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <span className="mb-3 grid size-12 place-items-center rounded-2xl bg-primary text-primary-foreground">
            <GraduationCap className="size-6" />
          </span>
          <p className="text-sm font-medium text-muted-foreground">{t('login.subtitle')}</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">{t('login.title')}</h1>
        </div>
        <div className="space-y-3 rounded-3xl border border-border bg-card p-6">
          {tg === 'waiting' ? (
            <div className="space-y-3 text-center" data-testid="tg-waiting">
              <Loader2 className="mx-auto size-6 animate-spin text-primary" />
              <p className="text-sm font-medium">{t('login.tgWaiting')}</p>
              <p className="text-xs text-muted-foreground">{t('login.tgWaitingHint')}</p>
              {tgUrl && (
                <a
                  href={tgUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground hover:opacity-90"
                  data-testid="tg-open"
                >
                  <Send className="size-4" /> {t('login.tgOpen')}
                </a>
              )}
              <button type="button" className="text-xs text-muted-foreground hover:text-foreground" onClick={() => setTg('idle')}>
                {t('login.tgCancel')}
              </button>
            </div>
          ) : (
            <>
              <Button type="button" className="w-full" onClick={() => void telegram()} disabled={tg === 'starting'} data-testid="tg-login">
                {tg === 'starting' ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />} {t('login.telegram')}
              </Button>
              <p className="text-center text-xs text-muted-foreground">{t('login.telegramHint')}</p>
              {tg === 'expired' && <p role="alert" className="text-center text-sm text-danger">{t('login.tgExpired')}</p>}
              {tg === 'error' && (
                <p role="alert" className="text-center text-sm text-danger">
                  {t('login.tgError')} {tgCode && <span className="text-xs opacity-70">({tgCode})</span>}
                </p>
              )}
            </>
          )}
        </div>
        {!showEmail ? (
          <button type="button" className="mt-4 w-full text-center text-sm text-muted-foreground hover:text-foreground" onClick={() => setShowEmail(true)} data-testid="email-login">
            {t('login.byEmail')}
          </button>
        ) : (
        <form onSubmit={submit} className="mt-4 space-y-4 rounded-3xl border border-border bg-card p-6">
          {!supabase && (
            <p role="alert" className="rounded-xl bg-warning-soft px-3 py-2 text-sm text-warning">
              {t('login.notConfigured')}
            </p>
          )}
          <Field label={t('login.email')} htmlFor="login-email">
            <TextInput id="login-email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} disabled={!supabase} />
          </Field>
          <Field label={t('login.password')} htmlFor="login-password">
            <TextInput id="login-password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} disabled={!supabase} />
          </Field>
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <Button type="submit" className="w-full" disabled={busy || !supabase}>
            {busy ? '…' : t('login.submit')}
          </Button>
        </form>
        )}
        <div className="mt-6 flex flex-col items-center gap-4">
          <Link href="/admin" className="text-sm font-medium text-primary hover:underline">
            {t('login.demo')}
          </Link>
          <div className="flex gap-1" role="group" aria-label={t('settings.language')}>
            {CABINET_LOCALES.map((l) => (
              <button
                key={l.id}
                type="button"
                aria-pressed={locale === l.id}
                onClick={() => setLocale(l.id)}
                className={cn('rounded-full px-3 py-1 text-xs font-medium', locale === l.id ? 'bg-foreground text-background' : 'text-muted-foreground hover:text-foreground')}
              >
                {l.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
