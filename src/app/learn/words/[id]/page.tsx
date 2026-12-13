'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { CalendarClock, GraduationCap, Layers, Star, Tag, UserRound } from 'lucide-react';
import { useLessons, useToggleFavorite, useWord } from '@/client/hooks';
import { statusOf } from '@/domain/srs';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useApp } from '@/components/student/app-provider';
import { AskTeacherButton } from '@/components/student/ask-sheet';
import { AudioButton } from '@/components/student/audio-button';
import { PageHeader } from '@/components/student/page-header';
import { ErrorState, ListSkeleton } from '@/components/student/states';
import { useToast } from '@/components/student/toast';
import { useLaunchPractice } from '@/components/student/use-launch';
import { StageMeter, StatusBadge } from '@/components/student/word-row';
import { formatDateTime, relative } from '@/lib/format';
import { haptic } from '@/lib/telegram';
import { cn } from '@/lib/utils';

export default function WordPage() {
  const { id } = useParams<{ id: string }>();
  const word = useWord(id);
  const [now] = useState(() => Date.now());
  const lessons = useLessons({ limit: 100 });
  const favorite = useToggleFavorite();
  const { launch, pending } = useLaunchPractice();
  const { t, dateLocale, timeZone } = useApp();
  const toast = useToast();

  if (word.isPending) return <ListSkeleton rows={3} height="h-40" />;
  if (word.isError) return <ErrorState error={word.error} onRetry={() => void word.refetch()} />;

  const w = word.data;
  const lesson = lessons.data?.find((l) => w.lessonIds.includes(l.id));
  const due = w.dueAt && Date.parse(w.dueAt) <= now;

  return (
    <div className="space-y-5">
      <PageHeader title="" back="/learn/words" className="mb-0" />
      <Card className="p-6">
        <div className="flex items-start gap-4">
          <div className="min-w-0 flex-1">
            <h1 className="text-[32px] leading-tight font-bold tracking-tight break-words">{w.term.en}</h1>
            {w.term.ipa && <p className="mt-1 text-lg text-muted-foreground">{w.term.ipa}</p>}
          </div>
          <AudioButton wordId={w.id} text={w.term.en} size="lg" />
        </div>
        <p className="mt-4 text-xl font-medium">{w.term.translation}</p>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {w.term.pos && <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-semibold capitalize">{w.term.pos}</span>}
          <StatusBadge word={w} />
        </div>
        <Button
          variant={w.favorite ? 'soft' : 'secondary'}
          className="mt-5 w-full"
          disabled={favorite.isPending}
          aria-pressed={w.favorite}
          onClick={() => {
            haptic.tap();
            favorite.mutate({ id: w.id, favorite: !w.favorite }, { onError: (e) => toast(e.message, 'error') });
          }}
        >
          <Star className={cn(w.favorite && 'fill-current')} />
          {w.favorite ? t('words.unfavorite') : t('words.favorite')}
        </Button>
      </Card>

      {w.term.examples.length > 0 && (
        <Card className="p-5">
          <h2 className="mb-3 font-semibold">{t('words.examples')}</h2>
          <ul className="space-y-3">
            {w.term.examples.map((ex, i) => (
              <li key={i} className="rounded-2xl bg-muted/60 p-4">
                <p className="text-[15px] font-medium">{ex.en}</p>
                {ex.translation && <p className="mt-1 text-sm text-muted-foreground">{ex.translation}</p>}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card className="p-5">
        <h2 className="mb-4 font-semibold">{t('words.progress')}</h2>
        <div className="flex items-center justify-between">
          <span className="text-sm text-muted-foreground">{statusOf(w.stage) === 'new' ? t('words.notStarted') : t('words.stage', { n: w.stage })}</span>
          <StageMeter stage={w.stage} />
        </div>
        <dl className="mt-4 space-y-3 text-sm">
          <Row icon={CalendarClock} label={t('words.nextReview')}>
            {w.dueAt ? (due ? <span className="font-semibold text-primary">{t('words.nextReviewNow')}</span> : <span title={formatDateTime(w.dueAt, dateLocale, timeZone)}>{relative(w.dueAt, t)}</span>) : '—'}
          </Row>
          {lesson && (
            <Row icon={GraduationCap} label={t('words.fromLesson')}>
              <Link href={`/learn/lessons/${lesson.id}`} className="font-medium text-primary">
                {lesson.content.title}
              </Link>
            </Row>
          )}
          {w.term.topic && (
            <Row icon={Tag} label={t('words.topic')}>
              {w.term.topic}
            </Row>
          )}
          {w.source === 'student' && (
            <Row icon={UserRound} label={t('words.addedByYou')}>
              ✓
            </Row>
          )}
        </dl>
      </Card>

      <div className="space-y-3">
        <Button className="w-full" size="lg" disabled={pending} onClick={() => launch({ mode: 'cards', scope: 'custom', wordIds: [w.id] })}>
          <Layers /> {t('words.practiceThis')}
        </Button>
        <AskTeacherButton context={{ kind: 'word', id: w.id }} contextLabel={w.term.en} category="vocabulary" label={t('ask.title')} />
      </div>
    </div>
  );
}

function Row({ icon: Icon, label, children }: { icon: typeof Tag; label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <Icon className="size-[18px] text-muted-foreground" />
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="ml-auto text-right">{children}</dd>
    </div>
  );
}
