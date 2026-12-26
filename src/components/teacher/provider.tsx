'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { DEMO_STORAGE_KEY } from '@/client/demo';
import { setTeacherMode, type TeacherMode } from '@/client';
import { ToastProvider } from '@/components/student/toast';

export type Theme = 'auto' | 'light' | 'dark';
const THEME_KEY = 'ela:admin:theme';

const ThemeContext = createContext<{ theme: Theme; setTheme: (t: Theme) => void }>({ theme: 'auto', setTheme: () => {} });

export function useAdminTheme() {
  return useContext(ThemeContext);
}

// The live cabinet (Lumy Teacher) is designed dark first: a teacher who never chose a theme gets dark.
let themeFallback: Theme = 'auto';
function readTheme(): Theme {
  const v = localStorage.getItem(THEME_KEY);
  return v === 'light' || v === 'dark' || v === 'auto' ? v : themeFallback;
}

const themeListeners = new Set<() => void>();
const subscribeTheme = (cb: () => void) => {
  themeListeners.add(cb);
  return () => void themeListeners.delete(cb);
};

export function TeacherProvider({ children, mode = 'demo' }: { children: ReactNode; mode?: TeacherMode }) {
  // Set before the first query runs, so the cabinet never touches the demo data and vice versa.
  useState(() => {
    setTeacherMode(mode);
    themeFallback = mode === 'live' ? 'dark' : 'auto';
  });
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { retry: 1, refetchOnWindowFocus: true, staleTime: 5_000 },
          mutations: { retry: 0 },
        },
      }),
  );
  const theme = useSyncExternalStore(subscribeTheme, readTheme, () => 'auto' as Theme);

  // Demo: the student app in another tab writes to the same storage; refresh what is shown.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === DEMO_STORAGE_KEY) void client.invalidateQueries();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [client]);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => document.documentElement.classList.toggle('dark', theme === 'dark' || (theme === 'auto' && media.matches));
    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme]);

  useEffect(() => {
    if (mode !== 'live') return;
    document.documentElement.classList.add('lumy');
    return () => document.documentElement.classList.remove('lumy');
  }, [mode]);

  useEffect(() => {
    setTeacherMode(mode);
    if (mode === 'demo') document.documentElement.lang = 'en';
  }, [mode]);

  const setTheme = (t: Theme) => {
    localStorage.setItem(THEME_KEY, t);
    themeListeners.forEach((l) => l());
  };

  return (
    <QueryClientProvider client={client}>
      <MotionConfig reducedMotion="user">
        <ThemeContext.Provider value={{ theme, setTheme }}>
          <ToastProvider>{children}</ToastProvider>
        </ThemeContext.Provider>
      </MotionConfig>
    </QueryClientProvider>
  );
}
