'use client';

import { Plus, Search, Users } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useDashboard } from '@/client/teacher-hooks';
import { Button } from '@/components/ui/button';
import { ago, Empty, Failed, fullName, Loading, PageTitle, Panel, StudentCell, StudentStatus, td, TextInput, th } from '@/components/teacher/common';

export default function StudentsPage() {
  const router = useRouter();
  const dashboard = useDashboard();
  const [q, setQ] = useState('');

  const rows = (dashboard.data?.rows ?? []).filter((r) => fullName(r.student.profile).toLowerCase().includes(q.trim().toLowerCase()));

  return (
    <>
      <PageTitle
        title="Students"
        subtitle={dashboard.data ? `${dashboard.data.rows.length} students` : undefined}
        actions={
          <Button size="sm" asChild>
            <Link href="/admin/students/new" data-testid="new-student">
              <Plus /> New student
            </Link>
          </Button>
        }
      />
      <div className="relative mb-4 max-w-xs">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <TextInput className="pl-9" placeholder="Search by name" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search students" />
      </div>
      {dashboard.isPending ? (
        <Loading />
      ) : dashboard.isError ? (
        <Failed error={dashboard.error} onRetry={() => void dashboard.refetch()} />
      ) : rows.length === 0 ? (
        <Empty icon={Users} title={q ? 'Nobody found' : 'No students yet'} />
      ) : (
        <Panel bodyClassName="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-border">
                <tr>
                  <th className={th}>Student</th>
                  <th className={th}>Level</th>
                  <th className={th}>Status</th>
                  <th className={`${th} text-right`}>Words</th>
                  <th className={`${th} text-right`}>Learned</th>
                  <th className={th}>Last active</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.student.id} className="cursor-pointer border-b border-border last:border-0 hover:bg-muted/60" onClick={() => router.push(`/admin/students/${r.student.id}`)} data-testid="student-row">
                    <td className={td}>
                      <Link href={`/admin/students/${r.student.id}`} onClick={(e) => e.stopPropagation()}>
                        <StudentCell student={r.student} />
                      </Link>
                    </td>
                    <td className={td}>{r.student.profile.level}</td>
                    <td className={td}>
                      <StudentStatus student={r.student} />
                    </td>
                    <td className={`${td} text-right tabular-nums`}>{r.stats.total}</td>
                    <td className={`${td} text-right tabular-nums`}>{r.stats.learned}</td>
                    <td className={td}>{r.student.linked ? ago(r.lastActive) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </>
  );
}
