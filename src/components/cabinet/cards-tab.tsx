'use client';

import { BookOpen, ClipboardCheck } from 'lucide-react';
import { useState } from 'react';
import { useAnswerLog, useCardReport, useTeacherWrite } from '@/client/teacher-hooks';
import type { CardRow, StudentDeck } from '@/client/types';
import { Empty, Loading, td, th } from '@/components/teacher/common';
import { useToast } from '@/components/student/toast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { useCabinet, type CabinetKey } from './i18n';
import { CabinetFailed, useErrorText, useFormat } from './ui';

type Filter = 'all' | 'difficult' | 'mistakes' | 'check';
const FILTERS: Filter[] = ['all', 'difficult', 'mistakes', 'check'];

const RATING_TONE: Record<string, string> = {
  again: 'bg-danger-soft text-danger',
  hard: 'bg-warning-soft text-warning',
  good: 'bg-success-soft text-success',
  easy: 'bg-info-soft text-info',
};

const pct = (a: { correct: number; total: number }) => (a.total ? `${Math.round((100 * a.correct) / a.total)}%` : '—');

/** «Слова и ответы» in a student's profile (TEACHER_SPEC §5 «Что видит преподаватель»). */
export function CardsTab({ studentId }: { studentId: string }) {
  const { t } = useCabinet();
  const toast = useToast();
  const errorText = useErrorText();
  const [filter, setFilter] = useState<Filter>('all');
  const [selected, setSelected] = useState<string[]>([]);
  const [open, setOpen] = useState<CardRow | null>(null);
  const [now] = useState(() => Date.now());
  const report = useCardReport(studentId, filter);
  const mini = useTeacherWrite('post_teacher_students_id_minitest');

  if (report.isPending) return <Loading rows={5} height="h-12" />;
  if (report.isError) return <CabinetFailed error={report.error} onRetry={() => void report.refetch()} />;
  const r = report.data;
  if (r.total === 0) return <Empty icon={BookOpen} title={t('cards.empty')} hint={t('cards.emptyHint')} />;
  const counts: Record<Filter, number> = { all: r.total, difficult: r.difficult, mistakes: r.mistakes, check: r.check };
  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label={t('cards.words')} value={String(r.total)} />
        <Stat label={t('cards.firstTry')} value={pct(r.firstTry)} hint={r.firstTry.total ? `${r.firstTry.correct} / ${r.firstTry.total}` : undefined} />
        <Stat label={t('cards.repeat')} value={pct(r.repeat)} hint={r.repeat.total ? `${r.repeat.correct} / ${r.repeat.total}` : undefined} />
      </div>

      {r.decks.length > 0 && <Decks decks={r.decks} />}

      <div>
        <div className="mb-3 flex flex-wrap items-center gap-2" role="tablist" aria-label={t('profile.tab.words')}>
          {FILTERS.map((f) => (
            <button
              key={f}
              role="tab"
              aria-selected={filter === f}
              data-testid={`cards-filter-${f}`}
              onClick={() => {
                setFilter(f);
                setSelected([]);
              }}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-sm font-medium transition-colors',
                filter === f ? 'border-primary bg-primary-soft text-primary' : 'border-border text-muted-foreground hover:text-foreground',
              )}
            >
              {t(`cards.${f}` as CabinetKey)}
              <span className="text-xs tabular-nums opacity-70">{counts[f]}</span>
            </button>
          ))}
          <span className="ml-auto text-xs text-muted-foreground">{t('cards.refresh')}</span>
        </div>
        {filter === 'check' && <p className="mb-3 text-sm text-muted-foreground">{t('cards.checkHint')}</p>}
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <span className="text-sm text-muted-foreground">{t('cards.selectHint')}</span>
          <Button
            size="sm"
            variant="outline"
            disabled={!selected.length || mini.isPending}
            data-testid="cards-minitest"
            onClick={() =>
              mini.mutate(
                { path: { id: studentId }, body: { wordIds: selected } },
                {
                  onSuccess: () => {
                    toast(t('cards.miniSent'));
                    setSelected([]);
                  },
                  onError: (e) => toast(errorText(e), 'error'),
                },
              )
            }
          >
            <ClipboardCheck className="size-4" /> {t('cards.miniTest', { n: selected.length })}
          </Button>
        </div>

        {r.rows.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">{t('cards.emptyFilter')}</p>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-border bg-card">
            <table className="w-full min-w-[640px] text-sm" data-testid="cards-table">
              <thead>
                <tr className="border-b border-border">
                  <th className={cn(th, 'w-10')}>
                    <span className="sr-only">✓</span>
                  </th>
                  <th className={th}>{t('cards.col.word')}</th>
                  <th className={th}>{t('cards.col.ratings')}</th>
                  <th className={th}>{t('cards.col.test')}</th>
                  <th className={th}>{t('cards.col.next')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {r.rows.map((row) => (
                  <WordRow key={row.word.id} row={row} now={now} checked={selected.includes(row.word.id)} onToggle={() => toggle(row.word.id)} onOpen={() => setOpen(row)} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <History studentId={studentId} row={open} onClose={() => setOpen(null)} />
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-2xl border border-border bg-card px-4 py-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      {hint && <p className="text-xs text-muted-foreground tabular-nums">{hint}</p>}
    </div>
  );
}

function Decks({ decks }: { decks: StudentDeck[] }) {
  const { t } = useCabinet();
  const fmt = useFormat();
  return (
    <div>
      <p className="mb-2 text-sm font-medium">{t('cards.decks')}</p>
      <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3" data-testid="student-decks">
        {decks.map((d) => (
          <li key={d.id} className="rounded-xl border border-border bg-card px-4 py-3">
            <span className="flex items-start justify-between gap-2">
              <span className="font-medium">{d.title}</span>
              <Badge variant={d.passed ? 'success' : 'muted'}>{d.passed ? t('cards.passed') : t('cards.inProgress')}</Badge>
            </span>
            <span className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
              <span>{t(`deck.mode.${d.mode}` as CabinetKey)}</span>
              <span className="tabular-nums">
                {t('deck.col.progress')}: {d.practiced} / {d.total}
              </span>
              {d.bestScore !== undefined && <span className="tabular-nums">{d.bestScore}%</span>}
              {d.dueAt && <span>{t('deck.until', { date: fmt.date(d.dueAt) })}</span>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function WordRow({ row, now, checked, onToggle, onOpen }: { row: CardRow; now: number; checked: boolean; onToggle: () => void; onOpen: () => void }) {
  const { t } = useCabinet();
  const fmt = useFormat();
  const w = row.word;
  const test = row.lastTest;
  const next = w.stage === 0 || !w.dueAt ? t('cards.notStarted') : Date.parse(w.dueAt) <= now ? t('cards.dueNow') : fmt.dateTime(w.dueAt);
  return (
    <tr className="cursor-pointer hover:bg-muted/40" onClick={onOpen} data-testid={`card-row-${w.term.en}`}>
      <td className={td} onClick={(e) => e.stopPropagation()}>
        <input type="checkbox" checked={checked} onChange={onToggle} aria-label={w.term.en} className="size-4 accent-primary" />
      </td>
      <td className={td}>
        <span className="font-medium">{w.term.en}</span>
        <span className="block text-xs text-muted-foreground">{w.term.translation}</span>
        <span className="mt-1 flex flex-wrap gap-1">
          {row.difficult && <Badge variant="danger">{t('cards.difficult')}</Badge>}
          {row.check && <Badge variant="warning">{t('cards.check')}</Badge>}
          {row.mistakes && !row.check && <Badge variant="warning">{t('cards.mistakes')}</Badge>}
        </span>
      </td>
      <td className={td}>
        {row.ratings.length ? (
          <span className="flex flex-wrap items-center gap-1" data-testid="ratings">
            {row.ratings.map((rating, i) => (
              <span key={i} className={cn('rounded-full px-2 py-0.5 text-xs font-medium', RATING_TONE[rating])}>
                {t(`rating.${rating}` as CabinetKey)}
              </span>
            ))}
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </td>
      <td className={cn(td, 'max-w-64')}>
        {!test ? (
          <span className="text-muted-foreground">—</span>
        ) : test.correct ? (
          <span className="text-success">{t('cards.testOk')}</span>
        ) : (
          <span className="text-danger">
            {test.given !== undefined && test.given.trim() ? t('cards.testWrong', { given: test.given, expected: test.expected ?? '' }) : t('cards.testWrongShort', { expected: test.expected ?? '' })}
          </span>
        )}
      </td>
      <td className={cn(td, 'whitespace-nowrap text-muted-foreground')}>{next}</td>
    </tr>
  );
}

function History({ studentId, row, onClose }: { studentId: string; row: CardRow | null; onClose: () => void }) {
  const { t } = useCabinet();
  const fmt = useFormat();
  const log = useAnswerLog(studentId, row?.word.id ?? null);
  return (
    <Dialog open={row !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={row ? `${row.word.term.en} · ${t('cards.history')}` : t('cards.history')} className="max-w-xl">
        {log.isPending ? (
          <Loading rows={3} height="h-12" />
        ) : log.isError ? (
          <CabinetFailed error={log.error} onRetry={() => void log.refetch()} />
        ) : log.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('cards.historyEmpty')}</p>
        ) : (
          <ol className="max-h-[60vh] space-y-2 overflow-auto" data-testid="answer-log">
            {log.data.map((a, i) => (
              <li key={i} className="rounded-xl border border-border px-3 py-2 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{fmt.dateTime(a.at)}</span>
                  <Badge variant="muted">{t(`cards.mode.${a.mode}` as CabinetKey)}</Badge>
                  {a.side && <span className="text-xs text-muted-foreground">{t(`cards.side.${a.side}` as CabinetKey)}</span>}
                  {a.rating && <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', RATING_TONE[a.rating])}>{t(`rating.${a.rating}` as CabinetKey)}</span>}
                  {a.correct !== undefined && <span className={a.correct ? 'text-success' : 'text-danger'}>{a.correct ? t('cards.testOk') : '✗'}</span>}
                  <span className="ml-auto text-xs text-muted-foreground tabular-nums">{t('cards.seconds', { n: a.seconds })}</span>
                </div>
                <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 text-xs text-muted-foreground">
                  {a.prompt && (
                    <>
                      <dt>{t('cards.asked')}</dt>
                      <dd className="text-foreground">{a.prompt}</dd>
                    </>
                  )}
                  {a.given !== undefined && (
                    <>
                      <dt>{t('cards.given')}</dt>
                      <dd className="text-foreground">{a.given || '—'}</dd>
                    </>
                  )}
                  {a.expected && (
                    <>
                      <dt>{t('cards.expected')}</dt>
                      <dd className="text-foreground">{a.expected}</dd>
                    </>
                  )}
                  {a.stageBefore !== undefined && a.stageAfter !== undefined && a.stageBefore !== a.stageAfter && (
                    <>
                      <dt />
                      <dd>{t('cards.stage', { from: a.stageBefore, to: a.stageAfter })}</dd>
                    </>
                  )}
                </dl>
              </li>
            ))}
          </ol>
        )}
      </DialogContent>
    </Dialog>
  );
}
