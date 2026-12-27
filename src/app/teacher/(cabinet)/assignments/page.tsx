'use client';

import { ClipboardCheck, Copy, Plus, Search } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useStudents, useTeacherAssignments, useWorks } from '@/client/teacher-hooks';
import type { Assignment, Work } from '@/client/types';
import { useCabinet, type CabinetKey } from '@/components/cabinet/i18n';
import { BASE } from '@/components/cabinet/shell';
import { CabinetFailed, useFormat } from '@/components/cabinet/ui';
import { ReviewDialog } from '@/components/cabinet/work-review';
import { WorkKindIcon } from '@/components/cabinet/work-ui';
import { MaterialsTabs } from '@/components/cabinet/materials-tabs';
import { Empty, Loading, PageTitle, TextInput, fullName, td, th } from '@/components/teacher/common';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

type Tab = 'active' | 'review' | 'templates' | 'archived';
const TABS: Tab[] = ['active', 'review', 'templates', 'archived'];

/** Assignments (TEACHER_SPEC §7): what was given, who did it, and what waits for review. */
export default function AssignmentsPage() {
  const { t } = useCabinet();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const reviewId = params.get('review');
  const tabParam = params.get('tab') as Tab | null;
  const tab: Tab = reviewId ? 'review' : TABS.includes(tabParam!) ? tabParam! : 'active';
  const queue = useTeacherAssignments({ state: 'submitted' });
  const setTab = (x: Tab) => router.replace(x === 'active' ? pathname : `${pathname}?tab=${x}`);

  return (
    <>
      <MaterialsTabs />
      <PageTitle
        title={t('nav.assignments')}
        subtitle={t('work.subtitle')}
        actions={
          <Button asChild size="sm">
            <Link href={`${BASE}/assignments/new`} data-testid="work-new">
              <Plus className="size-4" /> {t('work.new')}
            </Link>
          </Button>
        }
      />
      <div role="tablist" aria-label={t('nav.assignments')} className="no-scrollbar mb-5 flex gap-1 overflow-x-auto border-b border-border">
        {TABS.map((x) => (
          <button
            key={x}
            role="tab"
            aria-selected={tab === x}
            onClick={() => setTab(x)}
            data-testid={`work-tab-${x}`}
            className={cn(
              '-mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-medium transition-colors',
              tab === x ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {t(`work.tab.${x}` as CabinetKey)}
            {x === 'review' && (queue.data?.length ?? 0) > 0 && <Badge variant="warning">{queue.data!.length}</Badge>}
          </button>
        ))}
      </div>
      {tab === 'review' ? <ReviewQueue openId={reviewId} onClose={() => router.replace(`${pathname}?tab=review`)} /> : <WorkList view={tab === 'templates' ? 'templates' : tab === 'archived' ? 'archived' : 'active'} />}
    </>
  );
}

function WorkList({ view }: { view: 'active' | 'templates' | 'archived' }) {
  const { t } = useCabinet();
  const fmt = useFormat();
  const [q, setQ] = useState('');
  const works = useWorks({ view, ...(q.trim() ? { q: q.trim() } : {}) });
  const done = (w: Work) => w.students.filter((s) => s.status === 'accepted').length;
  return (
    <>
      <div className="relative mb-4 max-w-sm">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <TextInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('work.search')} aria-label={t('work.search')} className="pl-9" />
      </div>
      {works.isPending ? (
        <Loading rows={4} height="h-14" />
      ) : works.isError ? (
        <CabinetFailed error={works.error} onRetry={() => void works.refetch()} />
      ) : works.data.length === 0 ? (
        <Empty icon={ClipboardCheck} title={q ? t('cards.emptyFilter') : t(`work.empty.${view}` as CabinetKey)} hint={q || view !== 'active' ? undefined : t('work.emptyHint')} />
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-border bg-card">
          <table className="w-full min-w-[720px] text-sm" data-testid="work-list">
            <thead className="border-b border-border">
              <tr>
                <th className={th}>{t('work.col.title')}</th>
                <th className={th}>{t('work.col.lesson')}</th>
                {view !== 'templates' && <th className={th}>{t('work.col.due')}</th>}
                {view !== 'templates' && <th className={cn(th, 'text-right')}>{t('work.col.done')}</th>}
                <th className={th} />
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {works.data.map((w) => (
                <tr key={w.id} className="hover:bg-muted/40">
                  <td className={td}>
                    <Link href={`${BASE}/assignments/${w.id}`} className="flex items-center gap-2 font-medium hover:underline">
                      <WorkKindIcon kind={w.kind} />
                      <span className="min-w-0 truncate">{w.title}</span>
                    </Link>
                    <span className="ml-6 block text-xs text-muted-foreground">
                      {t(`work.kind.${w.kind}` as CabinetKey)}
                      {w.deckTitle ? ` · ${w.deckTitle}` : ''}
                      {w.opensAt && new Date(w.opensAt) > new Date() ? ` · ${t('work.opensOn', { date: fmt.dateTime(w.opensAt) })}` : ''}
                    </span>
                  </td>
                  <td className={cn(td, 'text-muted-foreground')}>{w.lessonTitle ?? '—'}</td>
                  {view !== 'templates' && <td className={td}>{w.dueAt ? fmt.date(w.dueAt) : '—'}</td>}
                  {view !== 'templates' && (
                    <td className={cn(td, 'text-right tabular-nums')}>
                      {done(w)} / {w.students.length}
                      {w.toReview > 0 && (
                        <Badge variant="warning" className="ml-2">
                          {t('work.toReview', { n: w.toReview })}
                        </Badge>
                      )}
                    </td>
                  )}
                  <td className={cn(td, 'text-right')}>
                    <Button asChild variant="ghost" size="sm">
                      <Link href={`${BASE}/assignments/new?from=${w.id}`}>
                        <Copy className="size-4" /> {view === 'templates' ? t('work.use') : t('work.duplicate')}
                      </Link>
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

/** Oldest first: whoever submitted earlier waits longest. */
function ReviewQueue({ openId, onClose }: { openId: string | null; onClose: () => void }) {
  const { t } = useCabinet();
  const fmt = useFormat();
  const queue = useTeacherAssignments({ state: 'submitted' });
  const students = useStudents();
  const [picked, setPicked] = useState<string | null>(null);
  const names = new Map((students.data ?? []).map((s) => [s.id, fullName(s.profile)]));
  const id = picked ?? openId;
  const current: Assignment | null = queue.data?.find((a) => a.id === id) ?? null;

  if (queue.isPending) return <Loading rows={3} height="h-14" />;
  if (queue.isError) return <CabinetFailed error={queue.error} onRetry={() => void queue.refetch()} />;
  return (
    <>
      {openId && !current && <p className="mb-4 rounded-xl bg-muted px-4 py-3 text-sm text-muted-foreground">{t('review.alreadyDone')}</p>}
      {queue.data.length === 0 ? (
        <Empty icon={ClipboardCheck} title={t('review.empty')} hint={t('review.emptyHint')} />
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-border bg-card">
          <table className="w-full min-w-[600px] text-sm" data-testid="review-queue">
            <thead className="border-b border-border">
              <tr>
                <th className={th}>{t('col.student')}</th>
                <th className={th}>{t('work.col.title')}</th>
                <th className={th}>{t('review.submitted')}</th>
                <th className={th} />
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {queue.data.map((a) => (
                <tr key={a.id} className="hover:bg-muted/40">
                  <td className={cn(td, 'font-medium')}>{names.get(a.studentId) ?? '…'}</td>
                  <td className={td}>
                    <span className="flex items-center gap-2">
                      {a.kind && <WorkKindIcon kind={a.kind} />}
                      {a.task.title}
                      {a.submissions.length > 1 && <Badge variant="muted">{t('review.attempt', { n: a.submissions.length })}</Badge>}
                    </span>
                  </td>
                  <td className={cn(td, 'text-muted-foreground')}>{a.submissions.at(-1) ? fmt.dateTime(a.submissions.at(-1)!.submittedAt) : '—'}</td>
                  <td className={cn(td, 'text-right')}>
                    <Button size="sm" variant="outline" onClick={() => setPicked(a.id)} data-testid="review-open">
                      {t('review.open')}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ReviewDialog
        assignment={current}
        studentName={current ? (names.get(current.studentId) ?? '') : ''}
        onClose={() => {
          setPicked(null);
          if (openId) onClose();
        }}
      />
    </>
  );
}
