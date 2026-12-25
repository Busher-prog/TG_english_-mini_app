'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { motion } from 'motion/react';
import { AlertTriangle, ArrowRight, BookOpen, ExternalLink, Layers, Lightbulb, Loader2, PenLine, Sparkles } from 'lucide-react';
import { useAssignments, useLesson, useWords } from '@/client/hooks';
import type { Block } from '@/client/types';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useApp } from '@/components/student/app-provider';
import { AskTeacherButton } from '@/components/student/ask-sheet';
import { Attachments } from '@/components/student/attachments';
import { HomeworkStatus } from '@/components/student/homework-status';
import { PageHeader, SectionTitle } from '@/components/student/page-header';
import { RichText } from '@/components/student/rich-text';
import { ErrorState, ListSkeleton } from '@/components/student/states';
import { useLaunchPractice } from '@/components/student/use-launch';
import { useLessonNumbers } from '@/components/student/use-lesson-numbers';
import { WordRow } from '@/components/student/word-row';
import { formatDate, formatInstantDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { MessageKey } from '@/lib/i18n';

const BLOCK_META: Record<Exclude<Block['kind'], 'link'>, { title: MessageKey; icon: typeof BookOpen; tone: string }> = {
  summary: { title: 'lesson.summary', icon: BookOpen, tone: 'bg-primary-soft text-primary' },
  takeaways: { title: 'lesson.takeaways', icon: Lightbulb, tone: 'bg-warning-soft text-warning' },
  grammar: { title: 'lesson.grammar', icon: Sparkles, tone: 'bg-info-soft text-info' },
  mistakes: { title: 'lesson.mistakes', icon: AlertTriangle, tone: 'bg-danger-soft text-danger' },
};

export default function LessonPage() {
  const { id } = useParams<{ id: string }>();
  const { t, dateLocale, timeZone } = useApp();
  const lesson = useLesson(id);
  const words = useWords({ lessonId: id, limit: 100, sort: 'alpha' });
  const assignments = useAssignments();
  const numbers = useLessonNumbers();
  const { launch, pending } = useLaunchPractice();

  if (lesson.isPending) return <ListSkeleton rows={4} height="h-32" />;
  if (lesson.isError) return <ErrorState error={lesson.error} onRetry={() => void lesson.refetch()} />;

  const l = lesson.data;
  const c = l.content;
  const textBlocks = c.blocks.filter((b): b is Block & { kind: keyof typeof BLOCK_META } => b.kind !== 'link');
  const links = c.blocks.filter((b) => b.kind === 'link');
  const ids = l.assignmentIds ?? (l.assignmentId ? [l.assignmentId] : []);
  const works = (assignments.data ?? []).filter((a) => ids.includes(a.id));
  const hw = works[0];
  const n = numbers.get(l.id);

  return (
    <div className="space-y-7">
      <PageHeader
        back="/learn/lessons"
        title={c.title}
        subtitle={`${n ? `${t('lessons.lesson', { n })} · ` : ''}${formatDate(c.date, dateLocale)}`}
        className="mb-0"
      />

      {textBlocks.map((b, i) => {
        const meta = BLOCK_META[b.kind];
        const Icon = meta.icon;
        return (
          <motion.section key={i} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }}>
            <Card className="p-5">
              <h2 className="mb-3 flex items-center gap-2.5 text-[17px] font-semibold">
                <span className={cn('grid size-8 place-items-center rounded-xl', meta.tone)}>
                  <Icon className="size-4" />
                </span>
                {t(meta.title)}
              </h2>
              <RichText text={b.text} />
            </Card>
          </motion.section>
        );
      })}

      <section>
        <SectionTitle>
          {t('lesson.vocabulary')} <span className="font-normal text-muted-foreground">· {l.wordIds.length}</span>
        </SectionTitle>
        {l.wordIds.length > 0 && (
          <Button
            size="lg"
            className="mb-3 w-full"
            disabled={pending}
            data-testid="practice-lesson"
            onClick={() => launch({ mode: 'cards', scope: 'custom', lessonId: l.id, limit: 50 })}
          >
            {pending ? <Loader2 className="animate-spin" /> : <Layers />}
            {t('lesson.practiceWords')}
          </Button>
        )}
        {words.isPending ? (
          <ListSkeleton rows={3} height="h-16" />
        ) : words.isError ? (
          <ErrorState error={words.error} onRetry={() => void words.refetch()} />
        ) : (
          <ul className="space-y-2">
            {words.data.map((w) => (
              <li key={w.id}>
                <WordRow word={w} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {(c.fileIds.length > 0 || links.length > 0) && (
        <section>
          <SectionTitle>{t('lesson.materials')}</SectionTitle>
          <Card className="space-y-3 p-5">
            {links.map((b, i) => (
              <a
                key={i}
                href={b.url}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="flex items-center gap-3 rounded-2xl bg-muted/60 p-3 text-[15px] font-medium hover:bg-muted"
              >
                <span className="grid size-9 place-items-center rounded-xl bg-card text-primary">
                  <ExternalLink className="size-4" />
                </span>
                <span className="min-w-0 flex-1 truncate">{b.text}</span>
              </a>
            ))}
            {c.fileIds.length > 0 && (
              <Attachments fileIds={c.fileIds} />
            )}
          </Card>
        </section>
      )}

      {works.length > 1 || (works.length === 1 && !c.homework) ? (
        <section>
          <SectionTitle>{t('lesson.homework')}</SectionTitle>
          <ul className="space-y-3">
            {works.map((a) => (
              <li key={a.id}>
                <Link href={`/learn/homework/${a.id}`} className="block">
                  <Card className="flex items-center gap-4 p-5 transition-colors hover:bg-muted/40">
                    <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-warning-soft text-warning">
                      <PenLine className="size-6" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <h3 className="truncate font-semibold">{a.task.title}</h3>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                        <HomeworkStatus assignment={a} />
                        <span>{a.task.dueAt ? t('hw.due', { date: formatInstantDate(a.task.dueAt, dateLocale, timeZone, { day: 'numeric', month: 'short' }) }) : t('hw.noDue')}</span>
                      </div>
                    </div>
                    <ArrowRight className="size-5 text-muted-foreground" />
                  </Card>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        c.homework && (
        <section>
          <SectionTitle>{t('lesson.homework')}</SectionTitle>
          <Link href={hw ? `/learn/homework/${hw.id}` : '/learn/homework'} className="block">
            <Card className="flex items-center gap-4 p-5 transition-colors hover:bg-muted/40">
              <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-warning-soft text-warning">
                <PenLine className="size-6" />
              </span>
              <div className="min-w-0 flex-1">
                <h3 className="truncate font-semibold">{c.homework.title}</h3>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                  {hw && <HomeworkStatus assignment={hw} />}
                  <span>{c.homework.dueAt ? t('hw.due', { date: formatInstantDate(c.homework.dueAt, dateLocale, timeZone, { day: 'numeric', month: 'short' }) }) : t('hw.noDue')}</span>
                </div>
              </div>
              <ArrowRight className="size-5 text-muted-foreground" />
            </Card>
          </Link>
        </section>
      
        )
      )}

      <AskTeacherButton context={{ kind: 'lesson', id: l.id }} contextLabel={c.title} category="lesson" label={t('lesson.ask')} />
    </div>
  );
}
