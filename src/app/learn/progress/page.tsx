'use client';

import { motion } from 'motion/react';
import { BookOpenText, CheckCircle2, Clock, Flame, GraduationCap, Target, TriangleAlert, Trophy, Zap } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipContentProps } from 'recharts';
import { useProgress } from '@/client/hooks';
import type { Day, Stats } from '@/client/types';
import { Card } from '@/components/ui/card';
import { Segmented } from '@/components/ui/segmented';
import { Skeleton } from '@/components/ui/skeleton';
import { useApp } from '@/components/student/app-provider';
import { PageHeader, SectionTitle } from '@/components/student/page-header';
import { ErrorState } from '@/components/student/states';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';

const CALENDAR_WEEKS = 12;

export default function ProgressPage() {
  const { t } = useApp();
  const [range, setRange] = useState<'7' | '30'>('7');
  const stats = useProgress(Number(range));
  const calendar = useProgress(CALENDAR_WEEKS * 7);

  return (
    <div className="space-y-7">
      <PageHeader title={t('progress.title')} back="/learn/settings" className="mb-0" />
      {calendar.isPending ? (
        <div className="grid grid-cols-2 gap-3">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-24 rounded-3xl" />
          ))}
        </div>
      ) : calendar.isError ? (
        <ErrorState error={calendar.error} onRetry={() => void calendar.refetch()} />
      ) : (
        <>
          <Tiles s={calendar.data} />
          <Split s={calendar.data} />
          <section>
            <SectionTitle
              action={
                <Segmented
                  ariaLabel={t('progress.activity')}
                  value={range}
                  onChange={setRange}
                  className="mx-0 px-0"
                  options={[
                    { value: '7', label: t('progress.days7') },
                    { value: '30', label: t('progress.days30') },
                  ]}
                />
              }
            >
              {t('progress.activity')}
            </SectionTitle>
            {stats.data ? (
              <div className="space-y-4">
                <ReviewedChart days={stats.data.days} />
                <GrowthChart days={stats.data.days} total={stats.data.total} />
              </div>
            ) : (
              <Skeleton className="h-56 rounded-3xl" />
            )}
          </section>
          <Calendar days={calendar.data.days} />
        </>
      )}
    </div>
  );
}

function Tiles({ s }: { s: Stats }) {
  const { t } = useApp();
  const seconds = s.days.reduce((n, d) => n + d.seconds, 0);
  const accuracy = s.tested ? Math.round((s.correct / s.tested) * 100) : null;
  const tiles = [
    { icon: Flame, label: t('progress.streak'), value: t('progress.days', { n: s.streak }), tone: 'bg-warning-soft text-warning', id: 'streak' },
    { icon: Trophy, label: t('progress.best'), value: t('progress.days', { n: s.bestStreak }), tone: 'bg-warning-soft text-warning', id: 'best' },
    { icon: BookOpenText, label: t('progress.words'), value: s.total, tone: 'bg-primary-soft text-primary', id: 'total' },
    { icon: CheckCircle2, label: t('progress.learned'), value: s.learned, tone: 'bg-success-soft text-success', id: 'learned' },
    { icon: TriangleAlert, label: t('progress.difficult'), value: s.difficult, tone: 'bg-danger-soft text-danger', id: 'difficult' },
    { icon: Zap, label: t('progress.sessions'), value: s.sessions, tone: 'bg-info-soft text-info', id: 'sessions' },
    { icon: Target, label: t('progress.accuracy'), value: accuracy === null ? '—' : `${accuracy}%`, tone: 'bg-success-soft text-success', id: 'accuracy' },
    { icon: Clock, label: t('progress.time'), value: `${Math.round(seconds / 60)} ${t('common.min')}`, tone: 'bg-info-soft text-info', id: 'time' },
    { icon: GraduationCap, label: t('progress.homework'), value: s.homeworkDone, tone: 'bg-primary-soft text-primary', id: 'homework' },
  ];
  return (
    <div className="grid grid-cols-3 gap-2.5">
      {tiles.map(({ icon: Icon, label, value, tone, id }, i) => (
        <motion.div key={id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.03 }}>
          <Card className="h-full p-3" data-testid={`tile-${id}`}>
            <span className={cn('mb-2 grid size-8 place-items-center rounded-xl', tone)}>
              <Icon className="size-4" />
            </span>
            <p className="text-xl font-bold tracking-tight tabular-nums">{value}</p>
            <p className="mt-0.5 text-[11px] leading-tight text-muted-foreground">{label}</p>
          </Card>
        </motion.div>
      ))}
    </div>
  );
}

/** Learned vs learning: a two-part meter, labelled directly (no colour-only identity). */
function Split({ s }: { s: Stats }) {
  const { t } = useApp();
  const learning = Math.max(0, s.total - s.learned);
  const pct = s.total ? (s.learned / s.total) * 100 : 0;
  return (
    <Card className="p-5">
      <h2 className="mb-4 text-[17px] font-semibold tracking-tight">{t('progress.split')}</h2>
      <div className="flex h-4 gap-0.5 overflow-hidden rounded-full" role="img" aria-label={`${t('progress.learned')}: ${s.learned}, ${t('words.filter.learning')}: ${learning}`}>
        {s.learned > 0 && <div className="rounded-l-full bg-[var(--chart-learned)]" style={{ width: `${pct}%` }} />}
        {learning > 0 && <div className="flex-1 rounded-r-full bg-primary" />}
      </div>
      <div className="mt-3 flex justify-between text-sm">
        <span className="flex items-center gap-2">
          <span className="size-2.5 rounded-full bg-[var(--chart-learned)]" />
          {t('progress.learned')} <b className="tabular-nums">{s.learned}</b>
        </span>
        <span className="flex items-center gap-2">
          <span className="size-2.5 rounded-full bg-primary" />
          {t('words.filter.learning')} <b className="tabular-nums">{learning}</b>
        </span>
      </div>
    </Card>
  );
}

function ChartTooltip({ active, payload, label, unit }: Partial<TooltipContentProps<number, string>> & { unit: string }) {
  const { dateLocale } = useApp();
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-xl border border-border bg-card px-3 py-2 text-sm shadow-lg">
      <p className="text-xs text-muted-foreground">{formatDate(String(label), dateLocale, { day: 'numeric', month: 'short', weekday: 'short' })}</p>
      <p className="font-semibold tabular-nums">
        {payload[0]?.value} {unit}
      </p>
    </div>
  );
}

function useTick() {
  const { dateLocale } = useApp();
  return (d: string) => formatDate(d, dateLocale, { day: 'numeric', month: 'numeric' });
}

function ReviewedChart({ days }: { days: Day[] }) {
  const { t } = useApp();
  const tick = useTick();
  return (
    <Card className="p-4 pb-2">
      <p className="mb-3 text-sm font-semibold">{t('progress.reviewedPerDay')}</p>
      <div className="h-44" data-testid="chart-reviewed">
        <ResponsiveContainer>
          <BarChart data={days} margin={{ top: 4, right: 4, left: -24, bottom: 0 }} barCategoryGap={days.length > 10 ? 2 : '25%'}>
            <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="0" />
            <XAxis dataKey="date" tickFormatter={tick} tickLine={false} axisLine={false} fontSize={11} stroke="var(--muted-foreground)" interval="preserveStartEnd" minTickGap={16} />
            <YAxis allowDecimals={false} tickLine={false} axisLine={false} fontSize={11} stroke="var(--muted-foreground)" />
            <Tooltip cursor={{ fill: 'var(--muted)', opacity: 0.6 }} content={<ChartTooltip unit={t('common.words', { n: '' }).trim()} />} />
            <Bar dataKey="reviewed" fill="var(--primary)" radius={[4, 4, 0, 0]} maxBarSize={28} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </Card>
  );
}

function GrowthChart({ days, total }: { days: Day[]; total: number }) {
  const { t } = useApp();
  const tick = useTick();
  // Cumulative dictionary size: today's total minus words added after each day.
  const data = useMemo(() => {
    // addedAfter[i] = words added on days after day i.
    const addedAfter = days.map((_, i) => days.slice(i + 1).reduce((n, d) => n + d.added, 0));
    return days.map((d, i) => ({ date: d.date, words: total - (addedAfter[i] ?? 0) }));
  }, [days, total]);
  return (
    <Card className="p-4 pb-2">
      <p className="mb-3 text-sm font-semibold">{t('progress.growth')}</p>
      <div className="h-40" data-testid="chart-growth">
        <ResponsiveContainer>
          <AreaChart data={data} margin={{ top: 4, right: 4, left: -24, bottom: 0 }}>
            <defs>
              <linearGradient id="growth" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="var(--primary)" stopOpacity={0.25} />
                <stop offset="100%" stopColor="var(--primary)" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis dataKey="date" tickFormatter={tick} tickLine={false} axisLine={false} fontSize={11} stroke="var(--muted-foreground)" interval="preserveStartEnd" minTickGap={16} />
            <YAxis allowDecimals={false} tickLine={false} axisLine={false} fontSize={11} stroke="var(--muted-foreground)" domain={['dataMin - 2', 'dataMax + 2']} />
            <Tooltip cursor={{ stroke: 'var(--muted-foreground)', strokeDasharray: '3 3' }} content={<ChartTooltip unit={t('common.words', { n: '' }).trim()} />} />
            <Area type="monotone" dataKey="words" stroke="var(--primary)" strokeWidth={2} fill="url(#growth)" activeDot={{ r: 4, strokeWidth: 2, stroke: 'var(--card)' }} />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </Card>
  );
}

/** GitHub-style calendar: columns are weeks (Mon–Sun), one primary hue light→dark. */
function Calendar({ days }: { days: Day[] }) {
  const { t, dateLocale } = useApp();
  const max = Math.max(1, ...days.map((d) => d.reviewed));
  const level = (d: Day) => (d.reviewed === 0 && !d.qualified ? 0 : Math.min(4, Math.ceil((d.reviewed / max) * 4) || 1));
  const shades = ['bg-muted', 'bg-primary/25', 'bg-primary/50', 'bg-primary/75', 'bg-primary'];
  // Pad the start so the first column begins on Monday.
  const first = days[0] ? new Date(`${days[0].date}T12:00:00Z`).getUTCDay() : 1;
  const pad = (first + 6) % 7;
  const cells: (Day | null)[] = [...Array.from({ length: pad }, () => null), ...days];
  const weeks: (Day | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));

  return (
    <section>
      <SectionTitle>{t('progress.calendar')}</SectionTitle>
      <Card className="p-4">
        <div className="flex justify-between gap-1" data-testid="calendar">
          {weeks.map((w, i) => (
            <div key={i} className="flex flex-1 flex-col gap-1">
              {Array.from({ length: 7 }, (_, j) => {
                const d = w[j];
                if (!d) return <span key={j} className="aspect-square" />;
                const label = `${formatDate(d.date, dateLocale, { day: 'numeric', month: 'short' })}: ${t('common.words', { n: d.reviewed })}${d.qualified ? ' 🔥' : ''}`;
                return <span key={j} title={label} aria-label={label} className={cn('aspect-square rounded-[4px]', shades[level(d)], d.qualified && level(d) === 0 && 'bg-primary/25')} />;
              })}
            </div>
          ))}
        </div>
        <div className="mt-3 flex items-center justify-end gap-1.5 text-xs text-muted-foreground">
          {t('progress.less')}
          {shades.map((s) => (
            <span key={s} className={cn('size-3 rounded-[3px]', s)} />
          ))}
          {t('progress.more')}
        </div>
      </Card>
    </section>
  );
}
