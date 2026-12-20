/** Thin wrapper over Telegram Mini App WebApp API. Everything is optional: the app also runs in a browser. */

interface TelegramWebApp {
  initData: string;
  initDataUnsafe?: { user?: { language_code?: string } };
  close?(): void;
  ready(): void;
  expand(): void;
  colorScheme?: 'light' | 'dark';
  setHeaderColor?(color: string): void;
  setBackgroundColor?(color: string): void;
  HapticFeedback?: {
    impactOccurred(style: 'light' | 'medium' | 'heavy' | 'rigid' | 'soft'): void;
    notificationOccurred(type: 'error' | 'success' | 'warning'): void;
    selectionChanged(): void;
  };
}

declare global {
  interface Window {
    Telegram?: { WebApp?: TelegramWebApp };
  }
}

function webApp(): TelegramWebApp | undefined {
  return typeof window === 'undefined' ? undefined : window.Telegram?.WebApp;
}

export function telegramInitData(): string {
  return webApp()?.initData ?? '';
}

/** Telegram's interface language; only a hint for screens shown before the profile is loaded. */
export function telegramLanguage(): string {
  return webApp()?.initDataUnsafe?.user?.language_code ?? '';
}

export function closeTelegram(): void {
  webApp()?.close?.();
}

export function isTelegram(): boolean {
  return Boolean(webApp()?.initData);
}

export function initTelegram(): void {
  const app = webApp();
  if (!app) return;
  app.ready();
  app.expand();
}

export function syncTelegramColors(dark: boolean): void {
  const app = webApp();
  const bg = dark ? '#0b0b0f' : '#f7f8fa';
  app?.setHeaderColor?.(bg);
  app?.setBackgroundColor?.(bg);
}

export const haptic = {
  tap: () => webApp()?.HapticFeedback?.impactOccurred('light'),
  success: () => webApp()?.HapticFeedback?.notificationOccurred('success'),
  error: () => webApp()?.HapticFeedback?.notificationOccurred('error'),
  select: () => webApp()?.HapticFeedback?.selectionChanged(),
};
