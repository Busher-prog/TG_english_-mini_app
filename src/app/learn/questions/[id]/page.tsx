'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { motion } from 'motion/react';
import { ArrowUp, Loader2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { payload } from '@/client';
import { useReply, useThreads } from '@/client/hooks';
import type { Context } from '@/client/types';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/input';
import { useApp } from '@/components/student/app-provider';
import { Attachments, FilePicker, type PickedFile } from '@/components/student/attachments';
import { CATEGORIES, type Category } from '@/components/student/ask-sheet';
import { PageHeader } from '@/components/student/page-header';
import { ErrorState, ListSkeleton } from '@/components/student/states';
import { useToast } from '@/components/student/toast';
import { formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { MessageKey } from '@/lib/i18n';

const CONTEXT_LINK: Record<Context['kind'], { href: (id: string) => string; label: MessageKey }> = {
  word: { href: (id) => `/learn/words/${id}`, label: 'ask.cat.vocabulary' },
  lesson: { href: (id) => `/learn/lessons/${id}`, label: 'ask.cat.lesson' },
  assignment: { href: (id) => `/learn/homework/${id}`, label: 'ask.cat.homework' },
};

export default function ThreadPage() {
  const { id } = useParams<{ id: string }>();
  const { t, dateLocale, timeZone } = useApp();
  const toast = useToast();
  const threads = useThreads();
  const reply = useReply();
  const [text, setText] = useState('');
  const [files, setFiles] = useState<PickedFile[]>([]);
  const end = useRef<HTMLDivElement>(null);
  const thread = threads.data?.find((x) => x.id === id);
  const count = thread?.messages.length ?? 0;

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [count]);

  if (threads.isPending) return <ListSkeleton rows={3} />;
  if (threads.isError) return <ErrorState error={threads.error} onRetry={() => void threads.refetch()} />;
  if (!thread) return <ErrorState error={new Error(t('ask.empty'))} />;

  const cat = (CATEGORIES as readonly string[]).includes(thread.category) ? (thread.category as Category) : 'other';
  const waiting = thread.messages[thread.messages.length - 1]?.author === 'student';
  const canSend = (text.trim() || files.length > 0) && !reply.isPending;

  function send() {
    reply.mutate(
      { id, payload: payload(text, files.map((f) => f.id)) },
      {
        onSuccess: () => {
          setText('');
          setFiles([]);
        },
        onError: (e) => toast(e.message, 'error'),
      },
    );
  }

  return (
    <div className="flex min-h-[calc(100dvh-8rem)] flex-col">
      <PageHeader
        back="/learn/questions"
        title={t(`ask.cat.${cat}`)}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            {waiting ? <Badge variant="info">{t('ask.waiting')}</Badge> : <Badge variant="success">{t('ask.answered')}</Badge>}
            {thread.context && (
              <Link href={CONTEXT_LINK[thread.context.kind].href(thread.context.id)} className="text-sm font-medium text-primary">
                → {t(CONTEXT_LINK[thread.context.kind].label)}
              </Link>
            )}
          </span>
        }
      />

      <ul className="flex-1 space-y-3" data-testid="messages">
        {thread.messages.map((m) => {
          const mine = m.author === 'student';
          return (
            <motion.li key={m.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className={cn('flex flex-col', mine ? 'items-end' : 'items-start')}>
              <span className="mb-1 px-1 text-xs text-muted-foreground">
                {mine ? t('ask.you') : t('ask.teacher')} · {formatDateTime(m.sentAt, dateLocale, timeZone)}
              </span>
              <div className={cn('max-w-[85%] rounded-3xl px-4 py-3 text-[15px] whitespace-pre-line', mine ? 'rounded-br-lg bg-primary text-white' : 'rounded-bl-lg border border-border/70 bg-card')}>
                {m.payload.text}
                <Attachments fileIds={m.payload.fileIds} />
              </div>
            </motion.li>
          );
        })}
      </ul>
      <div ref={end} />

      <div className="sticky bottom-24 mt-5 rounded-3xl border border-border/70 bg-card p-3 shadow-[0_12px_32px_-20px_rgba(24,24,27,0.35)]">
        <div className="flex items-end gap-2">
          <Textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={t('ask.reply')}
            aria-label={t('ask.reply')}
            className="min-h-11 flex-1 resize-none border-0 bg-transparent px-2 py-2.5 shadow-none focus-visible:ring-0"
            rows={1}
            data-testid="reply-input"
          />
          <button
            type="button"
            aria-label={t('common.send')}
            disabled={!canSend}
            onClick={send}
            className="grid size-11 shrink-0 place-items-center rounded-full bg-primary text-white transition-opacity disabled:opacity-40"
            data-testid="reply-send"
          >
            {reply.isPending ? <Loader2 className="size-5 animate-spin" /> : <ArrowUp className="size-5" />}
          </button>
        </div>
        <FilePicker files={files} onChange={setFiles} disabled={reply.isPending} />
      </div>
    </div>
  );
}
