'use client';

import { Eye, EyeOff } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import type { Currency } from '@/client/types';
import { Button } from '@/components/ui/button';
import { DATE_LOCALE, useCabinet } from './i18n';

/**
 * Money in the cabinet. Amounts are whole minor units; each currency is shown on its own and never
 * added to another. «Скрыть суммы» hides every amount at once, for sharing the screen at a lesson.
 */

const KEY = 'lumi:teacher:hide-money';
const listeners = new Set<() => void>();
const read = () => typeof window !== 'undefined' && localStorage.getItem(KEY) === '1';
function subscribe(fn: () => void) {
  listeners.add(fn);
  window.addEventListener('storage', fn);
  return () => {
    listeners.delete(fn);
    window.removeEventListener('storage', fn);
  };
}

export function useHideMoney(): [boolean, (v: boolean) => void] {
  const hidden = useSyncExternalStore(subscribe, read, () => false);
  return [
    hidden,
    (v) => {
      localStorage.setItem(KEY, v ? '1' : '0');
      listeners.forEach((l) => l());
    },
  ];
}

export function useMoney() {
  const { locale } = useCabinet();
  const [hidden] = useHideMoney();
  return (minor: number, currency: Currency | undefined, force = false) => {
    if (hidden && !force) return '•••';
    if (!currency) return '—';
    return new Intl.NumberFormat(DATE_LOCALE[locale], { style: 'currency', currency, minimumFractionDigits: minor % 100 === 0 ? 0 : 2 }).format(minor / 100);
  };
}

export function Money({ minor, currency, className }: { minor: number; currency: Currency | undefined; className?: string }) {
  const fmt = useMoney();
  return <span className={className ?? 'tabular-nums'}>{fmt(minor, currency)}</span>;
}

/** "60", "60,5", "60.50" → 6050. Null when it is not an amount. */
export function parseMinor(v: string): number | null {
  const s = v.replace(/\s/g, '').replace(',', '.');
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
}

export const toInput = (minor: number) => (minor % 100 === 0 ? String(minor / 100) : (minor / 100).toFixed(2));

export function HideMoneyToggle({ compact }: { compact?: boolean } = {}) {
  const { t } = useCabinet();
  const [hidden, setHidden] = useHideMoney();
  const label = hidden ? t('money.show') : t('money.hide');
  if (compact)
    return (
      <button
        type="button"
        onClick={() => setHidden(!hidden)}
        aria-pressed={hidden}
        aria-label={label}
        title={label}
        className="grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
        data-testid="hide-money"
      >
        {hidden ? <Eye className="size-4" /> : <EyeOff className="size-4" />}
      </button>
    );
  return (
    <Button size="sm" variant="outline" onClick={() => setHidden(!hidden)} aria-pressed={hidden} data-testid="hide-money">
      {hidden ? <Eye className="size-4" /> : <EyeOff className="size-4" />} {label}
    </Button>
  );
}
