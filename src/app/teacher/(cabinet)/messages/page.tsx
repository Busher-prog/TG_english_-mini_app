'use client';

import { BellPlus, MessageSquare, Send } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useStudents, useTeacherThreads, useTeacherWrite } from '@/client/teacher-hooks';
import type { Student, Thread } from '@/client/types';
import { Attachments, FilePicker } from '@/components/cabinet/attachments';
import { useCabinet, type CabinetKey } from '@/components/cabinet/i18n';
import { BASE } from '@/components/cabinet/shell';
import { LogView, ScheduledView, TemplatesView } from '@/components/cabinet/messages/hub';
import { CabinetFailed, useErrorText, useFormat } from '@/components/cabinet/ui';
import { Avatar, Empty, Loading, PageTitle, TextArea, fullName } from '@/components/teacher/common';
import { useToast } from '@/components/student/toast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/segmented';
import { cn } from '@/lib/utils';

const waiting = (t: Thread) => t.messages[t.messages.length - 1]?.author === 'student';
const catKey = (c: string) => `cat.${c}` as CabinetKey;

function Summary({ thread, student, active, onClick }: { thread: Thread; student?: Student; active: boolean; onClick: () => void }) {
  const { t } = useCabinet();
  const fmt = useFormat();
  const last = thread.messages[thread.messages.length - 1];
  const name = student ? fullName(student.profile) : t('msg.student');
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? 'true' : undefined}
      data-testid="thread-item"
      className={cn('flex w-full gap-3 rounded-xl px-3 py-3 text-left transition-colors', active ? 'bg-primary-soft' : 'hover:bg-muted')}
    >
      <Avatar name={name} className="size-8" />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="truncate text-sm font-medium">{name}</span>
          {waiting(thread) && <span className="size-2 shrink-0 rounded-full bg-danger" aria-label={t('msg.waitingBadge')} />}
          <span className="ml-auto shrink-0 text-xs text-muted-foreground">{last ? fmt.dateTime(last.sentAt) : ''}</span>
        </span>
        <span className="mt-0.5 block truncate text-sm text-muted-foreground">{thread.messages[0]?.payload.text ?? '📎'}</span>
        <span className="mt-1 block">
          <Badge variant="muted">{t(catKey(thread.category))}</Badge>
        </span>
      </span>
    </button>
  );
}

function Conversation({ thread, student }: { thread: Thread; student?: Student }) {
  const { t } = useCabinet();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const reply = useTeacherWrite('post_teacher_threads_id_messages');
  const [text, setText] = useState('');
  const [fileIds, setFileIds] = useState<string[]>([]);
  const name = student ? fullName(student.profile) : t('msg.student');
  const send = () => {
    if (!text.trim() && !fileIds.length) return;
    reply.mutate(
      { path: { id: thread.id }, body: { ...(text.trim() ? { text: text.trim() } : {}), fileIds } },
      {
        onSuccess: () => {
          setText('');
          setFileIds([]);
          toast(t('msg.sent'));
        },
        onError: (e) => toast(errorText(e), 'error'),
      },
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-3 border-b border-border px-5 py-3.5">
        <Avatar name={name} />
        <div className="min-w-0">
          <p className="font-medium">{name}</p>
          <p className="text-xs text-muted-foreground">
            {t(catKey(thread.category))}
            {thread.context ? ` · ${t(`msg.about.${thread.context.kind}` as CabinetKey)}` : ''}
            {thread.contextTitle ? `: ${thread.contextTitle}` : ''}
          </p>
        </div>
        {waiting(thread) ? (
          <Badge variant="danger" className="ml-auto">
            {t('msg.waitingBadge')}
          </Badge>
        ) : (
          <Badge variant="success" className="ml-auto">
            {t('msg.answered')}
          </Badge>
        )}
      </div>
      <ol className="flex-1 space-y-3 overflow-y-auto px-5 py-4" data-testid="conversation">
        {thread.messages.map((m) => (
          <li key={m.id} className={cn('flex', m.author === 'teacher' ? 'justify-end' : 'justify-start')}>
            <div className={cn('max-w-[75%] rounded-2xl px-4 py-2.5 text-sm', m.author === 'teacher' ? 'rounded-br-md bg-primary text-primary-foreground' : 'rounded-bl-md bg-muted')}>
              {m.payload.text && <p className="whitespace-pre-wrap">{m.payload.text}</p>}
              <Attachments fileIds={m.payload.fileIds} />
              <p className={cn('mt-1 text-[11px]', m.author === 'teacher' ? 'text-primary-foreground/70' : 'text-muted-foreground')}>{fmt.dateTime(m.sentAt)}</p>
            </div>
          </li>
        ))}
      </ol>
      <form
        className="border-t border-border p-4"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <TextArea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t('msg.placeholder')}
          className="min-h-20"
          aria-label={t('msg.placeholder')}
          maxLength={4000}
          data-testid="teacher-reply"
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) e.currentTarget.form?.requestSubmit();
          }}
        />
        <div className="mt-2 flex items-center justify-between gap-3">
          <FilePicker fileIds={fileIds} onChange={setFileIds} compact />
          <Button type="submit" size="sm" disabled={reply.isPending || (!text.trim() && !fileIds.length)} data-testid="teacher-send">
            <Send className="size-4" /> {t('msg.send')}
          </Button>
        </div>
      </form>
    </div>
  );
}

type View = 'inbox' | 'scheduled' | 'log' | 'templates';
const VIEWS: View[] = ['inbox', 'scheduled', 'log', 'templates'];

/** Lumy §7: the inbox, planned messages, the send log and templates in one place. */
export default function MessagesPage() {
  const { t } = useCabinet();
  const router = useRouter();
  const params = useSearchParams();
  const v = params.get('view') as View | null;
  const view: View = v && VIEWS.includes(v) ? v : 'inbox';
  return (
    <>
      <PageTitle
        title={t('nav.messages')}
        subtitle={t('msg.subtitle')}
        actions={
          <Button asChild size="sm" data-testid="create-reminder">
            <Link href={`${BASE}/messages/new`}>
              <BellPlus className="size-4" /> {t('rf.title')}
            </Link>
          </Button>
        }
      />
      <div role="tablist" aria-label={t('nav.messages')} className="no-scrollbar mb-6 flex gap-1 overflow-x-auto border-b border-border">
        {VIEWS.map((x) => (
          <button
            key={x}
            type="button"
            role="tab"
            aria-selected={view === x}
            data-testid={`hub-${x}`}
            onClick={() => router.replace(x === 'inbox' ? `${BASE}/messages` : `${BASE}/messages?view=${x}`, { scroll: false })}
            className={cn('-mb-px border-b-2 px-3 py-2.5 text-sm font-medium whitespace-nowrap', view === x ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground')}
          >
            {t(`hub.tab.${x}` as CabinetKey)}
          </button>
        ))}
      </div>
      {view === 'inbox' && <Inbox />}
      {view === 'scheduled' && <ScheduledView />}
      {view === 'log' && <LogView {...(params.get('schedule') ? { scheduleId: params.get('schedule')! } : {})} />}
      {view === 'templates' && <TemplatesView />}
    </>
  );
}

function Inbox() {
  const { t } = useCabinet();
  const router = useRouter();
  const params = useSearchParams();
  const threads = useTeacherThreads();
  const students = useStudents();
  const [filter, setFilter] = useState<'waiting' | 'all'>('all');

  if (threads.isPending || students.isPending) return <Loading rows={4} height="h-16" />;
  if (threads.isError) return <CabinetFailed error={threads.error} onRetry={() => void threads.refetch()} />;

  const byId = new Map((students.data ?? []).map((s) => [s.id, s]));
  const all = threads.data;
  const list = all.filter((x) => filter === 'all' || waiting(x));
  const current = list.find((x) => x.id === params.get('thread')) ?? list[0];
  const student = (x: Thread) => byId.get(x.studentId);

  return (
    <>
      {all.length === 0 ? (
        <Empty icon={MessageSquare} title={t('msg.empty')} hint={t('msg.emptyHint')} />
      ) : (
        <div className="grid h-[calc(100dvh-14rem)] min-h-[480px] overflow-hidden rounded-2xl border border-border bg-card md:grid-cols-[300px_1fr]">
          <div className="flex min-h-0 flex-col border-b border-border md:border-r md:border-b-0">
            <div className="border-b border-border p-3">
              <Segmented
                ariaLabel={t('nav.messages')}
                className="mx-0 px-0"
                value={filter}
                onChange={setFilter}
                options={[
                  { value: 'all', label: t('common.all') },
                  { value: 'waiting', label: t('msg.waiting', { n: all.filter(waiting).length }) },
                ]}
              />
            </div>
            <div className="flex-1 space-y-1 overflow-y-auto p-2">
              {list.map((x) => (
                <Summary key={x.id} thread={x} {...(student(x) ? { student: student(x)! } : {})} active={x.id === current?.id} onClick={() => router.replace(`${BASE}/messages?thread=${x.id}`, { scroll: false })} />
              ))}
              {list.length === 0 && <p className="p-4 text-sm text-muted-foreground">{t('msg.allAnswered')}</p>}
            </div>
          </div>
          {current ? <Conversation key={current.id} thread={current} {...(student(current) ? { student: student(current)! } : {})} /> : <div />}
        </div>
      )}
    </>
  );
}
