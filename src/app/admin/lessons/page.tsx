'use client';

import { Plus, Search, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useStudents, useTeacherLessons } from '@/client/teacher-hooks';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/segmented';
import { Failed, Loading, PageTitle, Select, TextInput } from '@/components/teacher/common';
import { LessonTable } from '@/components/teacher/lesson-list';

export default function LessonsPage() {
  const [q, setQ] = useState('');
  const [studentId, setStudentId] = useState('');
  const [status, setStatus] = useState<'all' | 'drafts' | 'published'>('all');
  const lessons = useTeacherLessons({ ...(q.trim() ? { q: q.trim() } : {}), ...(studentId ? { studentId } : {}) });
  const students = useStudents();
  const list = (lessons.data ?? []).filter((l) => status === 'all' || (status === 'drafts' ? l.publishedVersion !== l.version : l.publishedVersion !== undefined));

  return (
    <>
      <PageTitle
        title="Lessons"
        subtitle="Students see only published versions. Drafts stay here."
        actions={
          <>
            <Button size="sm" variant="outline" asChild>
              <Link href="/admin/lessons/new">
                <Plus /> Blank lesson
              </Link>
            </Button>
            <Button size="sm" asChild>
              <Link href="/admin/ai" data-testid="create-lesson">
                <Sparkles /> Create Lesson
              </Link>
            </Button>
          </>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative w-64">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <TextInput className="pl-9" placeholder="Search by title" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search lessons" />
        </div>
        <Select className="w-52" value={studentId} onChange={(e) => setStudentId(e.target.value)} aria-label="Student">
          <option value="">All students</option>
          {(students.data ?? []).map((s) => (
            <option key={s.id} value={s.id}>
              {s.profile.firstName} {s.profile.lastName ?? ''}
            </option>
          ))}
        </Select>
        <Segmented ariaLabel="Status" className="mx-0 px-0" value={status} onChange={setStatus} options={[{ value: 'all', label: 'All' }, { value: 'drafts', label: 'Drafts & changes' }, { value: 'published', label: 'Published' }]} />
      </div>
      {lessons.isPending || students.isPending ? <Loading /> : lessons.isError ? <Failed error={lessons.error} onRetry={() => void lessons.refetch()} /> : <LessonTable lessons={list} students={students.data ?? []} />}
    </>
  );
}
