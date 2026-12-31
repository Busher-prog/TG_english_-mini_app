'use client';

import { ExternalLink, LogOut } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { CABINET_LOCALES, useCabinet } from '@/components/cabinet/i18n';
import { PageTitle, Panel } from '@/components/teacher/common';
import { useAdminTheme, type Theme } from '@/components/teacher/provider';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/segmented';
import { supabaseBrowser } from '@/lib/supabase-browser';
import { PlanPanelBody } from '@/components/cabinet/plan';
import { AutomationPanel } from './automation-panel';
import { TelegramPanel } from './telegram-panel';

export default function SettingsPage() {
  const { t, locale, setLocale } = useCabinet();
  const { theme, setTheme } = useAdminTheme();
  const [email, setEmail] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void supabaseBrowser()
      ?.auth.getUser()
      .then(({ data }) => setEmail(data.user?.email ?? null));
  }, []);

  const signOut = async () => {
    setBusy(true);
    await fetch('/api/auth/teacher/logout', { method: 'POST' }).catch(() => undefined);
    await supabaseBrowser()?.auth.signOut();
    // A full load drops every cached answer of the previous session.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.href = '/teacher/login';
  };

  return (
    <>
      <PageTitle title={t('settings.title')} />
      <div className="grid max-w-3xl gap-6">
        <Panel title={t('settings.account')}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm font-medium">{email ?? t('settings.viaTelegram')}</p>
            <Button size="sm" variant="outline" onClick={signOut} disabled={busy}>
              <LogOut className="size-4" /> {t('settings.signOut')}
            </Button>
          </div>
        </Panel>
        <TelegramPanel />
        <AutomationPanel />
        <Panel title={t('plan.title')}>
          <div id="plan" className="scroll-mt-24">
            <PlanPanelBody />
          </div>
        </Panel>
        <Panel title={t('settings.language')}>
          <Segmented ariaLabel={t('settings.language')} value={locale} onChange={setLocale} options={CABINET_LOCALES.map((l) => ({ value: l.id, label: l.label }))} className="mx-0 px-0" />
        </Panel>
        <Panel title={t('settings.theme')}>
          <Segmented<Theme>
            ariaLabel={t('settings.theme')}
            value={theme}
            onChange={setTheme}
            options={[
              { value: 'auto', label: t('settings.theme.auto') },
              { value: 'light', label: t('settings.theme.light') },
              { value: 'dark', label: t('settings.theme.dark') },
            ]}
            className="mx-0 px-0"
          />
        </Panel>
        <Panel title={t('settings.demo')}>
          <p className="mb-3 text-sm text-muted-foreground">{t('settings.demoHint')}</p>
          <Button asChild size="sm" variant="outline">
            <Link href="/admin" target="_blank">
              {t('soon.openDemo')} <ExternalLink className="size-4" />
            </Link>
          </Button>
        </Panel>
      </div>
    </>
  );
}
