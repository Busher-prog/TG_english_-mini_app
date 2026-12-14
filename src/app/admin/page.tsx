'use client';

import { BookOpen, ClipboardCheck, Flame, MessageSquare, MoonStar, Plus, Sparkles, UserCheck, Users } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo } from 'react';
import { useDashboard, useTeacherAssignments, useTeacherThreads } from '@/client/teacher-hooks';
import type { Assignment, Row } from '@/client/types';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Avatar, ago, daysSince, Empty, Failed, fmtDateTime, fullName, Loading, PageTitle, Panel, StatCard, StudentStatus, td, th } from '@/components/teacher/common';

const INACTIVE_DAYS = 3;

function homeworkOf(row: Row, assignments: Assignment[]): React.ReactNode {
  const mine = assignments.filter((a) => a.studentId === row.student.id);
  if (row.overdue > 0) return <Badge variant="danger">Overdue</Badge>;
  if (mine.some((a) => a.state === 'submitted')) return <Badge variant="warning">To review</Badge>;
  if (mine.some((a) => a.state === 'todo' || a.state === 'returned')) return <Badge variant="info">Pending</Badge>;
  if (mine.length) return <Badge variant="success">Done</Badge>;
  return <span className="text-muted-foreground">—</span>;
}

export default function DashboardPage() {
  const router = useRouter();
  const dashboard = useDashboard();
  const assignments = useTeacherAssignments();
  const threads = useTeacherThreads();

  const activity = useMemo(() => {
    type Item = { at: string; studentId: string; text: string; href: string };
    const items: Item[] = [];
    for (const a of assignments.data ?? []) {
      for (const s of a.submissions) {
        items.push({ at: s.submittedAt, studentId: a.studentId, text: `submitted “${a.task.title}”${s.attempt > 1 ? ` (attempt ${s.attempt})` : ''}`, href: '/admin/homework' });
      }
    }
    for (const t of threads.data ?? []) {
      for (const m of t.messages) if (m.author === 'student') items.push({ at: m.sentAt, studentId: t.studentId, text: `asked: “${(m.payload.text ?? 'a file').slice(0, 60)}”`, href: `/admin/messages?thread=${t.id}` });
    }
    for (const r of dashboard.data?.rows ?? []) {
      if (r.lastActive) items.push({ at: r.lastActive, studentId: r.student.id, text: 'practised words', href: `/admin/students/${r.student.id}` });
    }
    return items.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 8);
  }, [assignments.data, threads.data, dashboard.data]);

  if (dashboard.isPending) return <Loading rows={6} height="h-20" />;
  if (dashboard.isError) return <Failed error={dashboard.error} onRetry={() => void dashboard.refetch()} />;

  const d = dashboard.data;
  const active = d.rows.filter((r) => r.student.profile.active);
  const inactive = active.filter((r) => r.student.linked && daysSince(r.lastActive) >= INACTIVE_DAYS);
  const names = new Map(d.rows.map((r) => [r.student.id, fullName(r.student.profile)]));

  return (
    <>
      <PageTitle
        title="Dashboard"
        subtitle={new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date())}
        actions={
          <>
            <Button variant="outline" size="sm" asChild>
              <Link href="/admin/students/new">
                <Plus /> Student
              </Link>
            </Button>
            <Button size="sm" asChild>
              <Link href="/admin/ai">
                <Sparkles /> Create lesson
              </Link>
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <StatCard label="Active students" value={active.length} icon={Users} href="/admin/students" hint={`${d.rows.length - active.length} paused`} />
        <StatCard label="Practised today" value={d.activeToday} icon={UserCheck} tone="success" />
        <StatCard label="Homework to review" value={d.pendingReviews} icon={ClipboardCheck} tone={d.pendingReviews ? 'warning' : 'success'} href="/admin/homework" />
        <StatCard label="Questions waiting" value={d.unanswered} icon={MessageSquare} tone={d.unanswered ? 'danger' : 'success'} href="/admin/messages" />
        <StatCard label={`Inactive ${INACTIVE_DAYS}+ days`} value={inactive.length} icon={MoonStar} tone={inactive.length ? 'info' : 'success'} hint={inactive.map((r) => r.student.profile.firstName).join(', ') || 'Everyone is on track'} />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[1fr_320px]">
        <Panel title="Students" bodyClassName="p-0" action={<Link href="/admin/students" className="text-sm font-medium text-primary">All students</Link>}>
          {d.rows.length === 0 ? (
            <div className="p-5">
              <Empty icon={Users} title="No students yet" action={<Button size="sm" asChild><Link href="/admin/students/new">Add a student</Link></Button>} />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm" data-testid="dashboard-table">
                <thead className="border-b border-border">
                  <tr>
                    <th className={th}>Student</th>
                    <th className={th}>Level</th>
                    <th className={`${th} text-right`}>Words</th>
                    <th className={`${th} text-right`}>Streak</th>
                    <th className={th}>Last active</th>
                    <th className={th}>Homework</th>
                  </tr>
                </thead>
                <tbody>
                  {d.rows.map((r) => (
                    <tr
                      key={r.student.id}
                      className="cursor-pointer border-b border-border last:border-0 hover:bg-muted/60"
                      onClick={() => router.push(`/admin/students/${r.student.id}`)}
                    >
                      <td className={td}>
                        <Link href={`/admin/students/${r.student.id}`} className="flex items-center gap-3 font-medium outline-none" onClick={(e) => e.stopPropagation()}>
                          <Avatar name={fullName(r.student.profile)} />
                          <span>
                            {fullName(r.student.profile)}
                            {(!r.student.linked || !r.student.profile.active) && (
                              <span className="ml-2 align-middle">
                                <StudentStatus student={r.student} />
                              </span>
                            )}
                          </span>
                        </Link>
                      </td>
                      <td className={td}>{r.student.profile.level}</td>
                      <td className={`${td} text-right tabular-nums`}>{r.stats.total}</td>
                      <td className={`${td} text-right tabular-nums`}>
                        <span className="inline-flex items-center gap-1">
                          {r.stats.streak > 0 && <Flame className="size-3.5 text-warning" />}
                          {r.stats.streak}
                        </span>
                      </td>
                      <td className={td}>
                        <span className={daysSince(r.lastActive) >= INACTIVE_DAYS ? 'text-danger' : ''}>{r.student.linked ? ago(r.lastActive) : '—'}</span>
                      </td>
                      <td className={td}>{homeworkOf(r, assignments.data ?? [])}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <Panel title="Recent activity">
          {activity.length === 0 ? (
            <p className="text-sm text-muted-foreground">No activity yet.</p>
          ) : (
            <ol className="space-y-4" data-testid="activity">
              {activity.map((a, i) => (
                <li key={i}>
                  <Link href={a.href} className="group flex gap-3">
                    <Avatar name={names.get(a.studentId) ?? '?'} className="size-8" />
                    <span className="min-w-0 text-sm">
                      <span className="font-medium group-hover:text-primary">{names.get(a.studentId)?.split(' ')[0]}</span> <span className="text-muted-foreground">{a.text}</span>
                      <span className="block text-xs text-muted-foreground">{fmtDateTime(a.at)}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ol>
          )}
          <Link href="/admin/lessons" className="mt-5 flex items-center gap-2 text-sm font-medium text-primary">
            <BookOpen className="size-4" /> Lessons and drafts
          </Link>
        </Panel>
      </div>
    </>
  );
}
