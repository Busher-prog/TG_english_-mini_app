'use client';

import { AlertCircle, Clock, ExternalLink, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { useSyncExternalStore } from 'react';
import { isApiError } from '@/client';
import type { Student, StudentStatus } from '@/client/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { PageTitle } from '@/components/teacher/common';
import { DATE_LOCALE, useCabinet, type CabinetKey } from './i18n';

export const STATUS_VARIANT: Record<StudentStatus, 'muted' | 'warning' | 'success' | 'info' | 'danger'> = {
  not_invited: 'muted',
  invited: 'info',
  connected: 'success',
  paused: 'warning',
  archived: 'muted',
};

export function StatusBadge({ status }: { status: StudentStatus }) {
  const { t } = useCabinet();
  return (
    <Badge variant={STATUS_VARIANT[status]} data-testid="status">
      {t(`status.${status}` as CabinetKey)}
    </Badge>
  );
}

export function useFormat() {
  const { locale } = useCabinet();
  const loc = DATE_LOCALE[locale];
  return {
    date: (iso: string) => new Intl.DateTimeFormat(loc, { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso)),
    dateTime: (iso: string) => new Intl.DateTimeFormat(loc, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)),
    time: (iso: string) => new Intl.DateTimeFormat(loc, { hour: '2-digit', minute: '2-digit' }).format(new Date(iso)),
    /** «пн, 22 мар.»: a day heading in the calendar. */
    day: (d: Date) => new Intl.DateTimeFormat(loc, { weekday: 'short', day: 'numeric', month: 'short' }).format(d),
    // «декабрь 2026», without the trailing «г.» that Russian adds.
    month: (d: Date) => new Intl.DateTimeFormat(loc, { month: 'long', year: 'numeric' }).format(d).replace(/\s?г\.$/, ''),
  };
}

/** Error text for the teacher: the server's message, or a generic one in the cabinet language. */
/** Answers the cabinet words itself (the server's message is English); the plan dialog explains the rest. */
const LOCAL_ERRORS = ['PLAN_LIMIT', 'AI_LIMIT', 'FEATURE_LOCKED', 'AI_BUDGET', 'AI_DISABLED', 'RATE_LIMITED', 'TOO_LONG', 'ALREADY_GENERATED', 'AI_BUSY', 'STUDENT_ARCHIVED'];

export function useErrorText() {
  const { t } = useCabinet();
  return (e: unknown) => {
    if (isApiError(e) && LOCAL_ERRORS.includes(e.code)) return t(`err.${e.code}` as CabinetKey);
    return isApiError(e) && e.message ? e.message : t('common.error');
  };
}

export function CabinetFailed({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { t } = useCabinet();
  const text = useErrorText();
  return (
    <div role="alert" className="flex flex-col items-center rounded-2xl border border-danger/20 bg-danger-soft/60 px-6 py-10 text-center">
      <AlertCircle className="mb-3 size-7 text-danger" />
      <p className="text-sm text-muted-foreground">{text(error)}</p>
      {onRetry && (
        <Button variant="outline" size="sm" className="mt-4" onClick={onRetry}>
          {t('common.retry')}
        </Button>
      )}
    </div>
  );
}

/** Students who are not archived come first; then by name. */
export function byName(a: Student, b: Student) {
  const an = `${a.profile.firstName} ${a.profile.lastName ?? ''}`;
  const bn = `${b.profile.firstName} ${b.profile.lastName ?? ''}`;
  return an.localeCompare(bn);
}

/** A section that arrives in a later stage (TEACHER_PLAN.md §4). */
export function SoonPage({ title, text, stage, icon: Icon, demoHref }: { title: string; text: string; stage: string; icon: LucideIcon; demoHref?: string }) {
  const { t } = useCabinet();
  return (
    <>
      <PageTitle title={title} />
      <div className="flex flex-col items-center rounded-2xl border border-dashed border-border px-6 py-14 text-center">
        <span className="mb-3 grid size-12 place-items-center rounded-2xl bg-primary-soft text-primary">
          <Icon className="size-6" />
        </span>
        <p className="font-semibold">{t('soon.title')}</p>
        <Badge variant="muted" className="mt-2">
          <Clock /> {t('soon.stage', { stage })}
        </Badge>
        <p className="mt-3 max-w-md text-sm text-muted-foreground">{text}</p>
        {demoHref && (
          <>
            <p className="mt-4 text-sm text-muted-foreground">{t('soon.demo')}</p>
            <Button asChild variant="outline" size="sm" className="mt-2">
              <Link href={demoHref} target="_blank">
                {t('soon.openDemo')} <ExternalLink className="size-4" />
              </Link>
            </Button>
          </>
        )}
      </div>
    </>
  );
}

const noSubscribe = () => () => {};
/** True in the browser, false while the server renders: dates and time zones are the browser's, so pages built on them wait. */
export function useInBrowser() {
  return useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false,
  );
}
