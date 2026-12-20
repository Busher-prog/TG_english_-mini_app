'use client';

import { Link2Off, PauseCircle, RotateCw, ServerCrash } from 'lucide-react';
import { chooseDemo, type AuthProblem } from '@/client';
import { Button } from '@/components/ui/button';
import { translate, type Locale, type MessageKey } from '@/lib/i18n';
import { closeTelegram, telegramLanguage } from '@/lib/telegram';

function locale(): Locale {
  const code = telegramLanguage().toLowerCase();
  if (code.startsWith('uk')) return 'uk';
  if (code.startsWith('ru')) return 'ru';
  return 'en';
}

const SCREENS: Record<AuthProblem, { icon: typeof Link2Off; title: MessageKey; text: MessageKey }> = {
  NOT_LINKED: { icon: Link2Off, title: 'access.notLinked', text: 'access.notLinkedText' },
  PROFILE_INACTIVE: { icon: PauseCircle, title: 'access.inactive', text: 'access.inactiveText' },
  INIT_DATA_EXPIRED: { icon: RotateCw, title: 'access.expired', text: 'access.expiredText' },
  INIT_DATA_INVALID: { icon: RotateCw, title: 'access.expired', text: 'access.expiredText' },
  BOT_NOT_CONFIGURED: { icon: ServerCrash, title: 'access.failed', text: 'access.failedText' },
};

/** Shown instead of the app when Telegram sign-in cannot succeed. No data about anyone is shown here. */
export function AccessScreen({ problem, onDemo }: { problem: AuthProblem; onDemo: () => void }) {
  const l = locale();
  const t = (key: MessageKey) => translate(l, key);
  const screen = SCREENS[problem];
  const Icon = screen.icon;
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col items-center justify-center px-6 text-center" data-testid="access-screen" data-problem={problem}>
      <span className="mb-5 grid size-16 place-items-center rounded-3xl bg-primary-soft text-primary">
        <Icon className="size-8" />
      </span>
      <h1 className="text-xl font-semibold">{t(screen.title)}</h1>
      <p className="mt-2 text-[15px] text-muted-foreground">{t(screen.text)}</p>
      <div className="mt-8 flex w-full flex-col gap-3">
        {problem === 'INIT_DATA_EXPIRED' || problem === 'INIT_DATA_INVALID' ? (
          <Button onClick={() => closeTelegram()}>{t('access.close')}</Button>
        ) : null}
        <Button
          variant="outline"
          onClick={() => {
            chooseDemo();
            onDemo();
          }}
        >
          {t('access.demo')}
        </Button>
      </div>
    </main>
  );
}
