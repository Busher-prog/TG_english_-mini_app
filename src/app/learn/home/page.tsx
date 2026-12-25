'use client';

import Link from 'next/link';
import { motion } from 'motion/react';
import { ArrowRight, BarChart3, BookOpenText, CalendarClock, Flame, GraduationCap, House, Layers, Loader2, MessageCircleQuestion, Settings } from 'lucide-react';
import { useHome } from '@/client/hooks';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useApp } from '@/components/student/app-provider';
import { DeckList } from '@/components/student/deck-list';
import { SectionTitle } from '@/components/student/page-header';
import { ErrorState } from '@/components/student/states';
import { useLaunchPractice } from '@/components/student/use-launch';
import { useLessonNumbers } from '@/components/student/use-lesson-numbers';
import { HomeworkStatus } from '@/components/student/homework-status';
import { LumiHeroCard } from '@/components/student/lumi/lumi-hero-card';
import { formatDate, formatDay } from '@/lib/format';

export default function HomePage() {
  const home = useHome();
  const { t, dateLocale, timeZone } = useApp();
  const { launch, pending } = useLaunchPractice();
  const numbers = useLessonNumbers();

  if (home.isPending) return <HomeSkeleton />;
  if (home.isError) return <ErrorState error={home.error} onRetry={() => void home.refetch()} />;

  const h = home.data;
  const p = h.student.profile;
  const remaining = h.due + h.new;
  const latest = h.latest;

  return (
    <div className="space-y-7">
      <header className="flex items-center gap-3">
        <div className="grid size-12 place-items-center rounded-2xl bg-gradient-to-br from-primary to-[#8b85ff] text-lg font-bold text-white">
          {p.firstName.slice(0, 1)}
          {p.lastName?.slice(0, 1)}
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-xl font-bold tracking-tight">{t('home.hello', { name: p.firstName })} 👋</h1>
          <div className="mt-0.5 flex items-center gap-2 text-sm text-muted-foreground">
            <span>{t('home.level', { level: p.level })}</span>
            <span aria-hidden>·</span>
            <span className="inline-flex items-center gap-1 font-semibold text-warning" data-testid="streak">
              <Flame className="size-4 fill-warning/30" />
              {t('home.streak', { n: h.stats.streak })}
            </span>
          </div>
        </div>
        <Button asChild variant="secondary" size="icon" aria-label={t('profile.settings')}>
          <Link href="/learn/settings">
            <Settings />
          </Link>
        </Button>
      </header>

      <motion.section initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35 }}>
        <LumiHeroCard studentId={h.student.id} alt={t('home.lumi')}>
          {remaining > 0 ? (
            <button type="button" className={startButton} disabled={pending} onClick={() => launch({ mode: 'cards', scope: 'daily' })}>
              {pending ? <Loader2 className="size-5 animate-spin" /> : null}
              {t('home.start')}
              <ArrowRight className="size-5" />
            </button>
          ) : (
            <Link href="/learn/practice" className={startButton}>
              {t('home.start')}
              <ArrowRight className="size-5" />
            </Link>
          )}
        </LumiHeroCard>
      </motion.section>

      <DeckList limit={3} />

      <section>
        <SectionTitle>{t('home.quick')}</SectionTitle>
        <div className="grid grid-cols-3 gap-3">
          <QuickAction href="/learn/practice" icon={Layers} label={t('home.flashcards')} tone="bg-primary-soft text-primary" />
          <QuickAction href="/learn/words" icon={BookOpenText} label={t('nav.dictionary')} tone="bg-info-soft text-info" />
          <QuickAction href="/learn/lessons" icon={GraduationCap} label={t('nav.lessons')} tone="bg-success-soft text-success" />
          <QuickAction href="/learn/homework" icon={House} label={t('home.homework')} tone="bg-warning-soft text-warning" />
          <QuickAction href="/learn/progress" icon={BarChart3} label={t('home.progress')} tone="bg-primary-soft text-primary" />
          <QuickAction href="/learn/questions" icon={MessageCircleQuestion} label={t('home.ask')} tone="bg-danger-soft text-danger" />
        </div>
      </section>

      {latest && (
        <section>
          <SectionTitle action={<Link href="/learn/lessons" className="text-sm font-medium text-primary">{t('common.seeAll')}</Link>}>{t('home.latestLesson')}</SectionTitle>
          <Link href={`/learn/lessons/${latest.id}`} className="block">
            <Card className="p-5 transition-colors hover:bg-muted/40">
              <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground uppercase">
                <span>{t('lessons.lesson', { n: numbers.get(latest.id) ?? '' })}</span>
                <span aria-hidden>·</span>
                <span>{formatDate(latest.content.date, dateLocale)}</span>
              </div>
              <h3 className="mt-1.5 text-lg font-semibold tracking-tight">{latest.content.title}</h3>
              <div className="mt-3 flex flex-wrap gap-2">
                <Badge>{t('common.newWords', { n: latest.wordIds.length })}</Badge>
                {latest.content.terms[0]?.topic && <Badge variant="muted">{latest.content.terms[0].topic}</Badge>}
              </div>
              <div className="mt-4 flex items-center gap-1 text-sm font-semibold text-primary">
                {t('home.openLesson')} <ArrowRight className="size-4" />
              </div>
            </Card>
          </Link>
        </section>
      )}

      <section>
        <SectionTitle action={<Link href="/learn/homework" className="text-sm font-medium text-primary">{t('common.seeAll')}</Link>}>{t('home.upcomingHomework')}</SectionTitle>
        {h.upcoming ? (
          <Link href={`/learn/homework/${h.upcoming.id}`} className="block">
            <Card className="flex items-center gap-4 p-5 transition-colors hover:bg-muted/40">
              <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-warning-soft text-warning">
                <CalendarClock className="size-6" />
              </span>
              <div className="min-w-0 flex-1">
                <h3 className="truncate font-semibold">{h.upcoming.task.title}</h3>
                <p className="mt-0.5 text-sm text-muted-foreground">
                  {h.upcoming.task.dueAt ? t('hw.due', { date: formatDay(h.upcoming.task.dueAt, t, dateLocale, timeZone) }) : t('hw.noDue')}
                </p>
              </div>
              <HomeworkStatus assignment={h.upcoming} />
            </Card>
          </Link>
        ) : (
          <Card className="p-5 text-sm text-muted-foreground">{t('home.noHomework')}</Card>
        )}
      </section>
    </div>
  );
}

const startButton =
  'flex h-[52px] w-full items-center justify-center gap-2 rounded-[26px] bg-white px-5 text-[17px] font-semibold text-[#635BFF] shadow-[0_6px_18px_-6px_rgba(20,16,60,0.35)] transition-transform duration-150 ease-out select-none active:scale-[0.97] disabled:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white';

function QuickAction({ href, icon: Icon, label, tone }: { href: string; icon: typeof Layers; label: string; tone: string }) {
  return (
    <Link href={href} className="flex flex-col items-center gap-2 rounded-3xl border border-border/70 bg-card px-2 py-4 text-center transition-transform active:scale-95">
      <span className={`grid size-11 place-items-center rounded-2xl ${tone}`}>
        <Icon className="size-[22px]" />
      </span>
      <span className="text-[13px] leading-tight font-medium">{label}</span>
    </Link>
  );
}

function HomeSkeleton() {
  return (
    <div className="space-y-7" aria-busy="true">
      <div className="flex items-center gap-3">
        <Skeleton className="size-12" />
        <div className="flex-1 space-y-2">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-4 w-28" />
        </div>
      </div>
      <Skeleton className="aspect-square w-full rounded-[28px]" />
      <div className="grid grid-cols-3 gap-3">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-24 rounded-3xl" />
        ))}
      </div>
      <Skeleton className="h-36 rounded-3xl" />
    </div>
  );
}
