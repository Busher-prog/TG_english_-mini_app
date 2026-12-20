'use client';

import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { authProblems, studentMode } from '@/client';
import { useMe } from '@/client/hooks';
import { DEMO_STORAGE_KEY } from '@/client/demo';
import type { Settings } from '@/client/types';
import { DATE_LOCALES, NATIVE_NAMES, translate, type Locale, type MessageKey } from '@/lib/i18n';
import { initTelegram, syncTelegramColors } from '@/lib/telegram';
import { AccessScreen } from './access-screen';

interface AppContextValue {
  locale: Locale;
  t: (key: MessageKey, vars?: Record<string, string | number>) => string;
  /** Human name of the student's native language in the current UI language. */
  nativeName: string;
  dateLocale: string;
  timeZone: string;
  settings: Settings | undefined;
  firstName: string;
}

const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside <AppProvider>');
  return ctx;
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { retry: 1, refetchOnWindowFocus: false, staleTime: 10_000 },
          mutations: { retry: 0 },
        },
      }),
  );
  // Demo: the teacher panel in another tab writes to the same storage; show its changes here.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === DEMO_STORAGE_KEY) void client.invalidateQueries();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [client]);
  return (
    <QueryClientProvider client={client}>
      <MotionConfig reducedMotion="user">
        <SignInGate>
          <Localized>{children}</Localized>
        </SignInGate>
      </MotionConfig>
    </QueryClientProvider>
  );
}

/** 'mock' on the server and during hydration, then the real choice (Telegram → server). */
export function useStudentMode(): 'mock' | 'http' {
  return useSyncExternalStore(authProblems.subscribe, studentMode, () => 'mock');
}

function SignInGate({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const problem = useSyncExternalStore(authProblems.subscribe, authProblems.get, () => null);
  if (problem) return <AccessScreen problem={problem} onDemo={() => void client.resetQueries()} />;
  return children;
}

function Localized({ children }: { children: ReactNode }) {
  const me = useMe();
  const settings = me.data?.settings;
  const locale: Locale = settings?.ui ?? 'en';
  const theme = settings?.theme ?? 'auto';

  useEffect(() => initTelegram(), []);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const dark = theme === 'dark' || (theme === 'auto' && media.matches);
      document.documentElement.classList.toggle('dark', dark);
      syncTelegramColors(dark);
    };
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const value = useMemo<AppContextValue>(
    () => ({
      locale,
      t: (key, vars) => translate(locale, key, vars),
      nativeName: NATIVE_NAMES[locale][me.data?.profile.native ?? 'uk'],
      dateLocale: DATE_LOCALES[locale],
      timeZone: me.data?.profile.timezone ?? 'Europe/Kyiv',
      settings,
      firstName: me.data?.profile.firstName ?? '',
    }),
    [locale, me.data, settings],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}
