'use client';

import { BookOpen } from 'lucide-react';
import Link from 'next/link';
import type { Editor, Student } from '@/client/types';
import { Badge } from '@/components/ui/badge';
import { Empty, fmtDate, fullName, td, th } from './common';

export function lessonState(l: Editor): React.ReactNode {
  if (l.publishedVersion === undefined) return <Badge variant="muted">Draft</Badge>;
  if (l.publishedVersion !== l.version) return <Badge variant="warning">Unpublished changes</Badge>;
  return <Badge variant="success">Published</Badge>;
}

export function LessonTable({ lessons, students }: { lessons: Editor[]; students: Student[] }) {
  const byId = new Map(students.map((s) => [s.id, s]));
  if (!lessons.length) return <Empty icon={BookOpen} title="No lessons" hint="Create one with the AI assistant or from scratch." />;
  return (
    <div className="overflow-x-auto rounded-2xl border border-border bg-card">
      <table className="w-full text-sm" data-testid="lesson-table">
        <thead className="border-b border-border">
          <tr>
            <th className={th}>Date</th>
            <th className={th}>Title</th>
            <th className={th}>Students</th>
            <th className={`${th} text-right`}>Words</th>
            <th className={th}>Homework</th>
            <th className={th}>Status</th>
          </tr>
        </thead>
        <tbody>
          {lessons.map((l) => (
            <tr key={l.id} className="border-b border-border last:border-0 hover:bg-muted/60">
              <td className={`${td} whitespace-nowrap text-muted-foreground`}>{fmtDate(l.draft.content.date)}</td>
              <td className={td}>
                <Link href={`/admin/lessons/${l.id}`} className="font-medium hover:text-primary" data-testid="lesson-link">
                  {l.draft.content.title || 'Untitled lesson'}
                </Link>
              </td>
              <td className={td}>{l.draft.studentIds.map((id) => (byId.get(id) ? fullName(byId.get(id)!.profile) : '—')).join(', ')}</td>
              <td className={`${td} text-right tabular-nums`}>{l.draft.content.terms.length}</td>
              <td className={td}>{l.draft.content.homework ? 'Yes' : '—'}</td>
              <td className={td}>{lessonState(l)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
