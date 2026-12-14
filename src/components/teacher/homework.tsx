'use client';

import { CheckCircle2, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { useTeacherWrite } from '@/client/teacher-hooks';
import type { Assignment, Student, Task } from '@/client/types';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { RichText } from '@/components/student/rich-text';
import { useToast } from '@/components/student/toast';
import { cn } from '@/lib/utils';
import { errorText, Field, fmtDateTime, fullName, HomeworkBadge, StudentPicker, TextArea, TextInput } from './common';
import { TeacherAttachments, TeacherFilePicker } from './files';

export function ReviewForm({ assignment }: { assignment: Assignment }) {
  const toast = useToast();
  const review = useTeacherWrite('put_teacher_submissions_id_review');
  const [comment, setComment] = useState('');
  const [grade, setGrade] = useState('');
  const last = assignment.submissions[assignment.submissions.length - 1]!;

  const send = (decision: 'checked' | 'returned') => {
    if (decision === 'returned' && !comment.trim()) return toast('Write what to fix before returning', 'error');
    review.mutate(
      { path: { id: last.id }, body: { decision, ...(comment.trim() ? { comment: comment.trim() } : {}), ...(grade.trim() ? { grade: grade.trim() } : {}) } },
      {
        onSuccess: () => toast(decision === 'checked' ? 'Marked as checked' : 'Returned for corrections'),
        onError: (e) => toast(errorText(e), 'error'),
      },
    );
  };

  return (
    <div className="mt-4 rounded-xl border border-primary/20 bg-primary-soft/40 p-4">
      <p className="mb-3 text-sm font-semibold">Review attempt {last.attempt}</p>
      <div className="grid gap-3 sm:grid-cols-[1fr_140px]">
        <Field label="Comment for the student">
          <TextArea value={comment} onChange={(e) => setComment(e.target.value)} maxLength={2000} placeholder="What was good, what to fix…" className="min-h-20" data-testid="review-comment" />
        </Field>
        <Field label="Grade (optional)">
          <TextInput value={grade} onChange={(e) => setGrade(e.target.value)} maxLength={20} placeholder="10/12" data-testid="review-grade" />
        </Field>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" variant="success" disabled={review.isPending} onClick={() => send('checked')} data-testid="review-accept">
          <CheckCircle2 /> Accept
        </Button>
        <Button size="sm" variant="outline" disabled={review.isPending} onClick={() => send('returned')} data-testid="review-return">
          <RotateCcw /> Return for corrections
        </Button>
      </div>
    </div>
  );
}

export function AssignmentCard({ assignment, student, defaultOpen }: { assignment: Assignment; student?: Student; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen ?? assignment.state === 'submitted');
  const a = assignment;
  return (
    <article className="rounded-2xl border border-border bg-card" data-testid="assignment">
      <button type="button" className="flex w-full items-center gap-4 px-5 py-4 text-left" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{a.task.title}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {student ? `${fullName(student.profile)} · ` : ''}
            {a.task.dueAt ? `Due ${fmtDateTime(a.task.dueAt)}` : 'No deadline'}
            {a.submissions.length > 0 && ` · ${a.submissions.length} attempt${a.submissions.length > 1 ? 's' : ''}`}
          </p>
        </div>
        <HomeworkBadge assignment={a} />
      </button>
      {open && (
        <div className="border-t border-border px-5 pt-4 pb-5">
          <RichText text={a.task.description} className="text-sm" />
          <TeacherAttachments fileIds={a.task.fileIds} />
          {a.submissions.length === 0 && <p className="mt-4 text-sm text-muted-foreground">Not submitted yet.</p>}
          <ol className="mt-4 space-y-3">
            {a.submissions.map((s) => (
              <li key={s.id} className="rounded-xl bg-muted/60 p-4">
                <p className="mb-2 text-xs font-medium text-muted-foreground">
                  Attempt {s.attempt} · {fmtDateTime(s.submittedAt)}
                </p>
                {s.payload.text && <p className="text-sm whitespace-pre-wrap">{s.payload.text}</p>}
                <TeacherAttachments fileIds={s.payload.fileIds} />
                {s.review && (
                  <div className={cn('mt-3 rounded-lg border-l-4 bg-card px-3 py-2 text-sm', s.review.decision === 'checked' ? 'border-success' : 'border-info')}>
                    <span className="font-medium">{s.review.decision === 'checked' ? 'Checked' : 'Returned'}</span>
                    {s.review.grade && <span className="ml-2 font-semibold text-success">{s.review.grade}</span>}
                    {s.review.comment && <p className="mt-1 text-muted-foreground">{s.review.comment}</p>}
                  </div>
                )}
              </li>
            ))}
          </ol>
          {a.state === 'submitted' && <ReviewForm assignment={a} />}
        </div>
      )}
    </article>
  );
}

export function AssignDialog({ students, open, onOpenChange, initialStudentIds = [] }: { students: Student[]; open: boolean; onOpenChange: (v: boolean) => void; initialStudentIds?: string[] }) {
  const toast = useToast();
  const assign = useTeacherWrite('post_teacher_assignments');
  const [ids, setIds] = useState(initialStudentIds);
  const [task, setTask] = useState<Task>({ title: '', description: '', fileIds: [] });
  const [due, setDue] = useState('');

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="New homework" description="Homework without a lesson. Each student gets their own copy." className="max-w-xl">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!ids.length) return toast('Choose at least one student', 'error');
            assign.mutate(
              { body: { studentIds: ids, task: { ...task, ...(due ? { dueAt: new Date(`${due}T20:59:00`).toISOString() } : {}) } } },
              {
                onSuccess: (list) => {
                  toast(`Assigned to ${list.length} student${list.length > 1 ? 's' : ''}`);
                  onOpenChange(false);
                },
                onError: (err) => toast(errorText(err), 'error'),
              },
            );
          }}
        >
          <Field label="Students">
            <StudentPicker students={students} value={ids} onChange={setIds} />
          </Field>
          <Field label="Title">
            <TextInput required value={task.title} onChange={(e) => setTask({ ...task, title: e.target.value })} />
          </Field>
          <Field label="Task">
            <TextArea required value={task.description} onChange={(e) => setTask({ ...task, description: e.target.value })} />
          </Field>
          <Field label="Deadline (end of day)">
            <TextInput type="date" value={due} onChange={(e) => setDue(e.target.value)} className="w-48" />
          </Field>
          <TeacherFilePicker fileIds={task.fileIds} onChange={(fileIds) => setTask({ ...task, fileIds })} />
          <Button type="submit" disabled={assign.isPending}>
            Assign
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
