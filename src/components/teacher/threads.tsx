'use client';

import { Send } from 'lucide-react';
import { useState } from 'react';
import { useTeacherWrite } from '@/client/teacher-hooks';
import type { Student, Thread } from '@/client/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/student/toast';
import { cn } from '@/lib/utils';
import { Avatar, errorText, fmtDateTime, fullName, TextArea } from './common';
import { TeacherAttachments, TeacherFilePicker } from './files';

export const CATEGORY: Record<string, string> = { vocabulary: 'Vocabulary', grammar: 'Grammar', homework: 'Homework', lesson: 'Lesson', other: 'Other' };

export const waiting = (t: Thread) => t.messages[t.messages.length - 1]?.author === 'student';

export function ThreadSummary({ thread, student, active, onClick }: { thread: Thread; student?: Student; active?: boolean; onClick: () => void }) {
  const last = thread.messages[thread.messages.length - 1];
  const first = thread.messages[0];
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? 'true' : undefined}
      data-testid="thread-item"
      className={cn('flex w-full gap-3 rounded-xl px-3 py-3 text-left transition-colors', active ? 'bg-primary-soft' : 'hover:bg-muted')}
    >
      <Avatar name={student ? fullName(student.profile) : '?'} className="size-8" />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="truncate text-sm font-medium">{student ? fullName(student.profile) : 'Student'}</span>
          {waiting(thread) && <span className="size-2 shrink-0 rounded-full bg-danger" aria-label="Waiting for an answer" />}
          <span className="ml-auto shrink-0 text-xs text-muted-foreground">{last ? fmtDateTime(last.sentAt) : ''}</span>
        </span>
        <span className="mt-0.5 block truncate text-sm text-muted-foreground">{first?.payload.text ?? 'Attachment'}</span>
        <span className="mt-1 block">
          <Badge variant="muted">{CATEGORY[thread.category] ?? thread.category}</Badge>
        </span>
      </span>
    </button>
  );
}

export function Conversation({ thread, student }: { thread: Thread; student?: Student }) {
  const toast = useToast();
  const reply = useTeacherWrite('post_teacher_threads_id_messages');
  const [text, setText] = useState('');
  const [fileIds, setFileIds] = useState<string[]>([]);

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 border-b border-border px-5 py-3.5">
        <Avatar name={student ? fullName(student.profile) : '?'} />
        <div className="min-w-0">
          <p className="font-medium">{student ? fullName(student.profile) : 'Student'}</p>
          <p className="text-xs text-muted-foreground">
            {CATEGORY[thread.category] ?? thread.category}
            {thread.context ? ` · about a ${thread.context.kind}` : ''}
          </p>
        </div>
        {waiting(thread) ? <Badge variant="danger" className="ml-auto">Waiting for you</Badge> : <Badge variant="success" className="ml-auto">Answered</Badge>}
      </div>
      <ol className="flex-1 space-y-3 overflow-y-auto px-5 py-4" data-testid="conversation">
        {thread.messages.map((m) => (
          <li key={m.id} className={cn('flex', m.author === 'teacher' ? 'justify-end' : 'justify-start')}>
            <div className={cn('max-w-[75%] rounded-2xl px-4 py-2.5 text-sm', m.author === 'teacher' ? 'rounded-br-md bg-primary text-primary-foreground' : 'rounded-bl-md bg-muted')}>
              {m.payload.text && <p className="whitespace-pre-wrap">{m.payload.text}</p>}
              <TeacherAttachments fileIds={m.payload.fileIds} />
              <p className={cn('mt-1 text-[11px]', m.author === 'teacher' ? 'text-primary-foreground/70' : 'text-muted-foreground')}>{fmtDateTime(m.sentAt)}</p>
            </div>
          </li>
        ))}
      </ol>
      <form
        className="border-t border-border p-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim() && !fileIds.length) return;
          reply.mutate(
            { path: { id: thread.id }, body: { ...(text.trim() ? { text: text.trim() } : {}), fileIds } },
            {
              onSuccess: () => {
                setText('');
                setFileIds([]);
                toast('Reply sent');
              },
              onError: (err) => toast(errorText(err), 'error'),
            },
          );
        }}
      >
        <TextArea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Write an answer…"
          className="min-h-20"
          aria-label="Answer"
          data-testid="teacher-reply"
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) e.currentTarget.form?.requestSubmit();
          }}
        />
        <div className="mt-2 flex items-center justify-between gap-3">
          <TeacherFilePicker fileIds={fileIds} onChange={setFileIds} />
          <Button type="submit" size="sm" disabled={reply.isPending || (!text.trim() && !fileIds.length)} data-testid="teacher-send">
            <Send /> Send
          </Button>
        </div>
      </form>
    </div>
  );
}
