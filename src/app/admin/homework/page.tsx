'use client';

import { ClipboardCheck, Plus } from 'lucide-react';
import { useState } from 'react';
import { useStudents, useTeacherAssignments } from '@/client/teacher-hooks';
import type { Assignment } from '@/client/types';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/segmented';
import { Empty, Failed, Loading, PageTitle, Select } from '@/components/teacher/common';
import { AssignDialog, AssignmentCard } from '@/components/teacher/homework';

type Tab = 'review' | 'open' | 'overdue' | 'checked' | 'all';
const match: Record<Tab, (a: Assignment) => boolean> = {
  review: (a) => a.state === 'submitted',
  open: (a) => (a.state === 'todo' || a.state === 'returned') && !a.overdue,
  overdue: (a) => a.overdue,
  checked: (a) => a.state === 'checked',
  all: () => true,
};

export default function HomeworkPage() {
  const assignments = useTeacherAssignments();
  const students = useStudents();
  const [tab, setTab] = useState<Tab>('review');
  const [studentId, setStudentId] = useState('');
  const [open, setOpen] = useState(false);
  const byId = new Map((students.data ?? []).map((s) => [s.id, s]));
  const scoped = (assignments.data ?? []).filter((a) => !studentId || a.studentId === studentId);
  const count = (t: Tab) => scoped.filter(match[t]).length;
  const list = scoped
    .filter(match[tab])
    .sort((a, b) => (b.submissions.at(-1)?.submittedAt ?? '').localeCompare(a.submissions.at(-1)?.submittedAt ?? ''));

  return (
    <>
      <PageTitle
        title="Homework"
        subtitle="Review the latest attempt: accept it or return it with a comment."
        actions={
          <Button size="sm" onClick={() => setOpen(true)} disabled={!students.data}>
            <Plus /> New homework
          </Button>
        }
      />
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <Segmented
          ariaLabel="Homework status"
          className="mx-0 px-0"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'review', label: `To review · ${count('review')}` },
            { value: 'open', label: `In progress · ${count('open')}` },
            { value: 'overdue', label: `Overdue · ${count('overdue')}` },
            { value: 'checked', label: `Checked · ${count('checked')}` },
            { value: 'all', label: 'All' },
          ]}
        />
        <Select className="w-52" value={studentId} onChange={(e) => setStudentId(e.target.value)} aria-label="Student">
          <option value="">All students</option>
          {(students.data ?? []).map((s) => (
            <option key={s.id} value={s.id}>
              {s.profile.firstName} {s.profile.lastName ?? ''}
            </option>
          ))}
        </Select>
      </div>
      {assignments.isPending || students.isPending ? (
        <Loading />
      ) : assignments.isError ? (
        <Failed error={assignments.error} onRetry={() => void assignments.refetch()} />
      ) : list.length === 0 ? (
        <Empty icon={ClipboardCheck} title={tab === 'review' ? 'Nothing to review' : 'Nothing here'} hint={tab === 'review' ? 'Submitted homework appears here.' : undefined} />
      ) : (
        <div className="space-y-3">
          {list.map((a) => (
            <AssignmentCard key={a.id} assignment={a} {...(byId.get(a.studentId) ? { student: byId.get(a.studentId)! } : {})} />
          ))}
        </div>
      )}
      {open && students.data && <AssignDialog students={students.data.filter((s) => s.profile.active)} open onOpenChange={setOpen} />}
    </>
  );
}
