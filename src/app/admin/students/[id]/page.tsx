'use client';

import { BookOpen, CheckCircle2, ClipboardCheck, Copy, Flame, Library, Link2, MessageSquare, Plus, Smartphone, Target, Trash2, Trophy } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { API_MODE } from '@/client';
import { useNotes, useStudent, useStudentProgress, useStudents, useTeacherAssignments, useTeacherLessons, useTeacherThreads, useTeacherWrite, useDashboard } from '@/client/teacher-hooks';
import type { Invite, Student } from '@/client/types';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Segmented } from '@/components/ui/segmented';
import { useToast } from '@/components/student/toast';
import { ago, Avatar, Empty, errorText, Failed, Field, fmtDate, fmtDateTime, fullName, LANGUAGE, Loading, PageTitle, Panel, StatCard, StudentStatus, TextArea, TextInput } from '@/components/teacher/common';
import { AssignDialog, AssignmentCard } from '@/components/teacher/homework';
import { LessonTable } from '@/components/teacher/lesson-list';
import { StudentForm } from '@/components/teacher/student-form';
import { Conversation, ThreadSummary } from '@/components/teacher/threads';
import { StudentDictionary } from '@/components/teacher/words';
import { cn } from '@/lib/utils';

const TABS = [
  { value: 'overview', label: 'Overview' },
  { value: 'lessons', label: 'Lessons' },
  { value: 'dictionary', label: 'Dictionary' },
  { value: 'homework', label: 'Homework' },
  { value: 'progress', label: 'Progress' },
  { value: 'messages', label: 'Messages' },
  { value: 'notes', label: 'Private Notes' },
  { value: 'settings', label: 'Settings' },
] as const;
type Tab = (typeof TABS)[number]['value'];

export default function StudentPage() {
  const { id } = useParams<{ id: string }>();
  const params = useSearchParams();
  const router = useRouter();
  const student = useStudent(id);
  const tab = (TABS.some((t) => t.value === params.get('tab')) ? params.get('tab') : 'overview') as Tab;

  if (student.isPending) return <Loading rows={5} height="h-20" />;
  if (student.isError) return <Failed error={student.error} onRetry={() => void student.refetch()} />;
  const s = student.data;

  return (
    <>
      <PageTitle
        back={{ href: '/admin/students', label: 'Students' }}
        title={
          <span className="flex items-center gap-3">
            <Avatar name={fullName(s.profile)} className="size-11 text-sm" />
            <span>
              {fullName(s.profile)}
              <span className="ml-3 align-middle">
                <StudentStatus student={s} />
              </span>
            </span>
          </span>
        }
        subtitle={`${s.profile.level}${s.profile.age ? ` · ${s.profile.age} years` : ''} · native ${LANGUAGE[s.profile.native]} · app in ${LANGUAGE[s.profile.ui]} · ${s.profile.timezone}`}
        actions={
          <Button size="sm" asChild>
            <Link href={`/admin/ai?student=${s.id}`}>
              <Plus /> Lesson
            </Link>
          </Button>
        }
      />
      <Segmented
        ariaLabel="Profile sections"
        className="mx-0 mb-6 px-0"
        value={tab}
        onChange={(v) => router.replace(`/admin/students/${id}?tab=${v}`, { scroll: false })}
        options={TABS.map((t) => ({ value: t.value, label: t.label }))}
      />
      {tab === 'overview' && <Overview student={s} />}
      {tab === 'lessons' && <Lessons studentId={s.id} />}
      {tab === 'dictionary' && (
        <Panel title="Dictionary" action={<Link href={`/admin/words?student=${s.id}`} className="text-sm font-medium text-primary">Add words</Link>}>
          <StudentDictionary studentId={s.id} />
        </Panel>
      )}
      {tab === 'homework' && <Homework student={s} />}
      {tab === 'progress' && <Progress studentId={s.id} />}
      {tab === 'messages' && <Messages student={s} />}
      {tab === 'notes' && <Notes studentId={s.id} />}
      {tab === 'settings' && <SettingsTab student={s} openInvite={params.get('invite') === '1'} />}
    </>
  );
}

function Overview({ student }: { student: Student }) {
  const progress = useStudentProgress(student.id, 30);
  const dashboard = useDashboard();
  const assignments = useTeacherAssignments({ studentId: student.id });
  const lessons = useTeacherLessons({ studentId: student.id, limit: 3 });
  const row = dashboard.data?.rows.find((r) => r.student.id === student.id);
  const p = progress.data;
  return (
    <div className="space-y-6">
      {!student.linked && (
        <div className="flex items-center justify-between gap-4 rounded-2xl border border-warning/30 bg-warning-soft px-5 py-4 text-sm">
          <span>
            <b>{student.profile.firstName}</b> has not joined via Telegram yet. Send the invite link.
          </span>
          <Button size="sm" variant="outline" asChild>
            <Link href={`/admin/students/${student.id}?tab=settings&invite=1`}>
              <Link2 /> Invite link
            </Link>
          </Button>
        </div>
      )}
      {!p ? (
        <Loading rows={2} height="h-24" />
      ) : (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <StatCard label="Words" value={p.total} icon={Library} hint={`${p.learned} learned · ${p.difficult} difficult`} />
          <StatCard label="Streak" value={p.streak} icon={Flame} tone="warning" hint={`Best ${p.bestStreak}`} />
          <StatCard label="Accuracy (30 days)" value={p.tested ? `${Math.round((p.correct / p.tested) * 100)}%` : '—'} icon={Target} tone="info" hint={`${p.sessions} sessions`} />
          <StatCard label="Last active" value={row ? ago(row.lastActive) : '—'} icon={CheckCircle2} tone="success" hint={`${p.homeworkDone} homework done`} />
        </div>
      )}
      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Homework" action={<Link href={`?tab=homework`} className="text-sm font-medium text-primary">All</Link>}>
          {assignments.data?.filter((a) => a.state !== 'checked').length ? (
            <ul className="space-y-3">
              {assignments.data
                .filter((a) => a.state !== 'checked')
                .map((a) => (
                  <li key={a.id} className="flex items-center justify-between gap-3 text-sm">
                    <span className="truncate">{a.task.title}</span>
                    <span className={cn('shrink-0 text-xs', a.overdue ? 'text-danger' : 'text-muted-foreground')}>
                      {a.state === 'submitted' ? 'To review' : a.overdue ? 'Overdue' : a.task.dueAt ? `Due ${fmtDateTime(a.task.dueAt)}` : 'To do'}
                    </span>
                  </li>
                ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Nothing open.</p>
          )}
        </Panel>
        <Panel title="Recent lessons" action={<Link href={`?tab=lessons`} className="text-sm font-medium text-primary">All</Link>}>
          {lessons.data?.length ? (
            <ul className="space-y-3">
              {lessons.data.map((l) => (
                <li key={l.id} className="flex items-center justify-between gap-3 text-sm">
                  <Link href={`/admin/lessons/${l.id}`} className="truncate font-medium hover:text-primary">
                    {l.draft.content.title || 'Untitled lesson'}
                  </Link>
                  <span className="shrink-0 text-xs text-muted-foreground">{fmtDate(l.draft.content.date)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No lessons yet.</p>
          )}
        </Panel>
      </div>
    </div>
  );
}

function Lessons({ studentId }: { studentId: string }) {
  const lessons = useTeacherLessons({ studentId });
  const students = useStudents();
  if (lessons.isPending || students.isPending) return <Loading />;
  if (lessons.isError) return <Failed error={lessons.error} onRetry={() => void lessons.refetch()} />;
  return <LessonTable lessons={lessons.data} students={students.data ?? []} />;
}

function Homework({ student }: { student: Student }) {
  const assignments = useTeacherAssignments({ studentId: student.id });
  const [open, setOpen] = useState(false);
  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
          <Plus /> New homework
        </Button>
      </div>
      {assignments.isPending ? (
        <Loading />
      ) : assignments.isError ? (
        <Failed error={assignments.error} />
      ) : assignments.data.length === 0 ? (
        <Empty icon={ClipboardCheck} title="No homework yet" />
      ) : (
        assignments.data.map((a) => <AssignmentCard key={a.id} assignment={a} />)
      )}
      {open && <AssignDialog students={[student]} initialStudentIds={[student.id]} open onOpenChange={setOpen} />}
    </div>
  );
}

function Progress({ studentId }: { studentId: string }) {
  const [days, setDays] = useState<'7' | '30' | '90'>('30');
  const progress = useStudentProgress(studentId, Number(days));
  if (progress.isPending) return <Loading rows={2} height="h-40" />;
  if (progress.isError) return <Failed error={progress.error} />;
  const p = progress.data;
  const minutes = Math.round(p.days.reduce((s, d) => s + d.seconds, 0) / 60);
  const data = p.days.map((d) => ({ ...d, label: fmtDate(d.date, { day: 'numeric', month: 'short' }) }));
  return (
    <div className="space-y-6">
      <Segmented ariaLabel="Period" className="mx-0 px-0" value={days} onChange={setDays} options={[{ value: '7', label: '7 days' }, { value: '30', label: '30 days' }, { value: '90', label: '90 days' }]} />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Reviews" value={p.days.reduce((s, d) => s + d.reviewed, 0)} icon={BookOpen} hint={`${minutes} min of practice`} />
        <StatCard label="Words added" value={p.days.reduce((s, d) => s + d.added, 0)} icon={Library} tone="info" />
        <StatCard label="Days with practice" value={p.days.filter((d) => d.qualified).length} icon={Flame} tone="warning" hint={`Streak ${p.streak}, best ${p.bestStreak}`} />
        <StatCard label="Learned words" value={`${p.learned}/${p.total}`} icon={Trophy} tone="success" />
      </div>
      <Panel title="Reviewed words per day">
        <div className="h-64" data-testid="progress-chart">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: -20 }}>
              <CartesianGrid vertical={false} stroke="var(--border)" />
              <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} interval="preserveStartEnd" minTickGap={16} />
              <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} />
              <Tooltip cursor={{ fill: 'var(--muted)' }} contentStyle={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 12, fontSize: 12 }} labelStyle={{ color: 'var(--foreground)' }} />
              <Bar dataKey="reviewed" name="Reviewed" fill="var(--primary)" radius={[4, 4, 0, 0]} maxBarSize={22} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Panel>
    </div>
  );
}

function Messages({ student }: { student: Student }) {
  const threads = useTeacherThreads(student.id);
  const [active, setActive] = useState<string | null>(null);
  if (threads.isPending) return <Loading />;
  if (threads.isError) return <Failed error={threads.error} />;
  if (!threads.data.length) return <Empty icon={MessageSquare} title="No questions yet" hint="Questions from the student app show up here." />;
  const current = threads.data.find((t) => t.id === active) ?? threads.data[0]!;
  return (
    <div className="grid h-[560px] grid-cols-[280px_1fr] overflow-hidden rounded-2xl border border-border bg-card">
      <div className="space-y-1 overflow-y-auto border-r border-border p-2">
        {threads.data.map((t) => (
          <ThreadSummary key={t.id} thread={t} student={student} active={t.id === current.id} onClick={() => setActive(t.id)} />
        ))}
      </div>
      <Conversation key={current.id} thread={current} student={student} />
    </div>
  );
}

function Notes({ studentId }: { studentId: string }) {
  const notes = useNotes(studentId);
  if (notes.isPending) return <Loading rows={1} height="h-48" />;
  if (notes.isError) return <Failed error={notes.error} />;
  return <NotesEditor key={notes.data.text} studentId={studentId} initial={notes.data.text} />;
}

function NotesEditor({ studentId, initial }: { studentId: string; initial: string }) {
  const toast = useToast();
  const save = useTeacherWrite('put_teacher_students_id_notes');
  const [text, setText] = useState(initial);
  return (
    <Panel title="Private notes" action={<span className="text-xs text-muted-foreground">Only you see these notes</span>}>
      <TextArea value={text} onChange={(e) => setText(e.target.value)} className="min-h-56" maxLength={5000} placeholder="Weak points, interests, plans for the next lesson…" aria-label="Private notes" data-testid="notes" />
      <div className="mt-3 flex items-center gap-3">
        <Button size="sm" disabled={save.isPending || text === initial} onClick={() => save.mutate({ path: { id: studentId }, body: { text } }, { onSuccess: () => toast('Notes saved'), onError: (e) => toast(errorText(e), 'error') })} data-testid="notes-save">
          Save notes
        </Button>
        <span className="text-xs text-muted-foreground">{text.length}/5000</span>
      </div>
    </Panel>
  );
}

function SettingsTab({ student, openInvite }: { student: Student; openInvite: boolean }) {
  const toast = useToast();
  const router = useRouter();
  const update = useTeacherWrite('put_teacher_students_id');
  const invite = useTeacherWrite('post_teacher_students_id_invite');
  const erase = useTeacherWrite('post_teacher_students_id_erase');
  const [link, setLink] = useState<Invite | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [typed, setTyped] = useState('');
  const qc = useQueryClient();

  const makeInvite = () =>
    invite.mutate(
      { path: { id: student.id } },
      {
        onSuccess: (inv) => {
          setLink(inv);
          toast('New invite link created. The previous one no longer works.', 'info');
        },
        onError: (e) => toast(errorText(e), 'error'),
      },
    );

  const demo = async (fn: (m: import('@/client/mock/server').MockServer) => boolean, ok: string, fail: string) => {
    const { getMockServer } = await import('@/client/mock');
    if (fn(getMockServer())) {
      toast(ok);
      void qc.invalidateQueries();
    } else toast(fail, 'error');
  };

  return (
    <div className="space-y-6">
      <Panel title="Telegram access" className={cn(openInvite && !student.linked && 'ring-2 ring-primary/40')}>
        {student.linked ? (
          <div className="flex flex-wrap items-center justify-between gap-4 text-sm">
            <p>
              Connected to Telegram{student.consentAt ? ` since ${fmtDateTime(student.consentAt)}` : ''}. The student opens the app from the bot.
            </p>
            {API_MODE === 'mock' && student.profile.active && (
              <Button size="sm" variant="outline" onClick={() => void demo((m) => m.demoOpenAs(student.id), `The student app now opens as ${student.profile.firstName}`, 'Cannot open as this student')} data-testid="open-as">
                <Smartphone /> Open the app as {student.profile.firstName} (demo)
              </Button>
            )}
          </div>
        ) : (
          <div className="space-y-4 text-sm">
            <p className="text-muted-foreground">
              A one-time link valid for 24 hours. The student opens it, starts the bot and confirms. A new link cancels the previous one. Check first that the student can use Telegram and that parents agree.
            </p>
            {link && (
              <div className="flex items-center gap-2">
                <TextInput readOnly value={link.url} onFocus={(e) => e.target.select()} aria-label="Invite link" data-testid="invite-url" className="font-mono text-xs" />
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    void navigator.clipboard?.writeText(link.url).then(() => toast('Link copied'), () => toast('Copy the link manually', 'error'));
                  }}
                >
                  <Copy /> Copy
                </Button>
              </div>
            )}
            {link && <p className="text-xs text-muted-foreground">Valid until {fmtDateTime(link.expiresAt)}.</p>}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={makeInvite} disabled={invite.isPending || !student.profile.active} data-testid="make-invite">
                <Link2 /> {link ? 'Create a new link' : 'Create invite link'}
              </Button>
              {API_MODE === 'mock' && link && (
                <Button size="sm" variant="outline" onClick={() => void demo((m) => m.demoAcceptInvite(student.id), `${student.profile.firstName} joined (demo)`, 'The link has expired')} data-testid="accept-invite">
                  Simulate joining via the bot
                </Button>
              )}
            </div>
            {!student.profile.active && <p className="text-xs text-danger">Activate the profile first.</p>}
          </div>
        )}
      </Panel>

      <Panel title="Profile">
        <StudentForm
          key={JSON.stringify(student.profile)}
          initial={student.profile}
          submitLabel="Save changes"
          busy={update.isPending}
          onSubmit={(profile) => update.mutate({ path: { id: student.id }, body: profile }, { onSuccess: () => toast('Profile saved'), onError: (e) => toast(errorText(e), 'error') })}
        />
      </Panel>

      <Panel title="Delete personal data" className="border-danger/30">
        <div className="flex flex-wrap items-center justify-between gap-4 text-sm">
          <p className="max-w-xl text-muted-foreground">Deletes the profile, words, progress, homework, questions and uploaded files of this student. Lessons shared with other students stay for them. This cannot be undone.</p>
          <Button size="sm" variant="danger" onClick={() => setConfirm(true)} data-testid="erase">
            <Trash2 /> Delete student
          </Button>
        </div>
      </Panel>

      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent title={`Delete ${fullName(student.profile)}?`} description="All personal data of this student will be deleted.">
          <Field label={`Type “${student.profile.firstName}” to confirm`}>
            <TextInput value={typed} onChange={(e) => setTyped(e.target.value)} data-testid="erase-confirm" />
          </Field>
          <Button
            className="mt-4"
            variant="danger"
            disabled={typed.trim() !== student.profile.firstName || erase.isPending}
            onClick={() =>
              erase.mutate(
                { path: { id: student.id }, body: { confirmId: student.id } },
                {
                  onSuccess: () => {
                    toast('Student deleted');
                    router.push('/admin/students');
                  },
                  onError: (e) => toast(errorText(e), 'error'),
                },
              )
            }
            data-testid="erase-submit"
          >
            Delete permanently
          </Button>
        </DialogContent>
      </Dialog>
    </div>
  );
}
