'use client';

import { MessageSquare } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useStudents, useTeacherThreads } from '@/client/teacher-hooks';
import { Segmented } from '@/components/ui/segmented';
import { Empty, Failed, Loading, PageTitle } from '@/components/teacher/common';
import { Conversation, ThreadSummary, waiting } from '@/components/teacher/threads';

export default function MessagesPage() {
  const router = useRouter();
  const params = useSearchParams();
  const threads = useTeacherThreads();
  const students = useStudents();
  const [filter, setFilter] = useState<'waiting' | 'all'>('all');
  const byId = new Map((students.data ?? []).map((s) => [s.id, s]));
  const list = (threads.data ?? []).filter((t) => filter === 'all' || waiting(t));
  const current = list.find((t) => t.id === params.get('thread')) ?? list[0];

  return (
    <>
      <PageTitle title="Messages" subtitle="Questions from students. A red dot means the student is waiting for your answer." />
      {threads.isPending || students.isPending ? (
        <Loading />
      ) : threads.isError ? (
        <Failed error={threads.error} onRetry={() => void threads.refetch()} />
      ) : (threads.data ?? []).length === 0 ? (
        <Empty icon={MessageSquare} title="No questions yet" />
      ) : (
        <div className="grid h-[calc(100dvh-14rem)] min-h-[480px] grid-cols-[300px_1fr] overflow-hidden rounded-2xl border border-border bg-card">
          <div className="flex min-h-0 flex-col border-r border-border">
            <div className="border-b border-border p-3">
              <Segmented
                ariaLabel="Filter"
                className="mx-0 px-0"
                value={filter}
                onChange={setFilter}
                options={[
                  { value: 'all', label: 'All' },
                  { value: 'waiting', label: `Waiting · ${(threads.data ?? []).filter(waiting).length}` },
                ]}
              />
            </div>
            <div className="flex-1 space-y-1 overflow-y-auto p-2">
              {list.map((t) => (
                <ThreadSummary key={t.id} thread={t} {...(byId.get(t.studentId) ? { student: byId.get(t.studentId)! } : {})} active={t.id === current?.id} onClick={() => router.replace(`/admin/messages?thread=${t.id}`, { scroll: false })} />
              ))}
              {list.length === 0 && <p className="p-4 text-sm text-muted-foreground">Everything is answered.</p>}
            </div>
          </div>
          {current ? <Conversation key={current.id} thread={current} {...(byId.get(current.studentId) ? { student: byId.get(current.studentId)! } : {})} /> : <div />}
        </div>
      )}
    </>
  );
}
