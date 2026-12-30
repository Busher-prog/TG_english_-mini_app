'use client';

import { Pencil, Plus, Users, UsersRound } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { useGroups, useStudents, useTeacherWrite } from '@/client/teacher-hooks';
import type { Group, Student } from '@/client/types';
import { GroupDialog } from '@/components/cabinet/group-dialog';
import { useCabinet, type CabinetKey } from '@/components/cabinet/i18n';
import { BASE } from '@/components/cabinet/shell';
import { isFresh } from '@/components/cabinet/linked';
import { CabinetFailed, StatusBadge, byName, useErrorText, useFormat } from '@/components/cabinet/ui';
import { Avatar, Empty, Loading, PageTitle, Panel, Select, fullName, td, th } from '@/components/teacher/common';
import { useToast } from '@/components/student/toast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

type StatusFilter = 'current' | 'not_connected' | 'connected' | 'paused' | 'archived' | 'all';
const STATUS_FILTERS: { value: StatusFilter; key: CabinetKey }[] = [
  { value: 'current', key: 'students.active' },
  { value: 'not_connected', key: 'overview.notConnected' },
  { value: 'connected', key: 'status.connected' },
  { value: 'paused', key: 'status.paused' },
  { value: 'archived', key: 'status.archived' },
  { value: 'all', key: 'common.all' },
];

function matchesStatus(s: Student, f: StatusFilter): boolean {
  switch (f) {
    case 'current':
      return s.status !== 'archived';
    case 'not_connected':
      return s.status === 'not_invited' || s.status === 'invited';
    case 'all':
      return true;
    default:
      return s.status === f;
  }
}

export default function StudentsPage() {
  const { t } = useCabinet();
  const fmt = useFormat();
  // Read once on mount: «Новый» is a hint, it does not need to tick.
  const [now] = useState(() => Date.now());
  const toast = useToast();
  const errorText = useErrorText();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const students = useStudents();
  const groups = useGroups();
  const updateGroup = useTeacherWrite('put_teacher_groups_id');

  const statusParam = params.get('status') as StatusFilter | null;
  const status: StatusFilter = STATUS_FILTERS.some((f) => f.value === statusParam) ? statusParam! : 'current';
  const groupFilter = params.get('in') ?? '';
  const [selected, setSelected] = useState<string[]>([]);
  const [target, setTarget] = useState('');
  const [editing, setEditing] = useState<Group | undefined>();
  const [manualOpen, setManualOpen] = useState(false);
  const dialogOpen = manualOpen || params.get('group') === 'new';

  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    next.delete('group');
    router.replace(`${pathname}${next.size ? `?${next}` : ''}`);
    setSelected([]);
  };

  const rows = useMemo(
    () =>
      (students.data ?? [])
        .filter((s) => matchesStatus(s, status))
        .filter((s) => (groupFilter === '' ? true : groupFilter === 'none' ? s.groupIds.length === 0 : s.groupIds.includes(groupFilter)))
        .sort(byName),
    [students.data, status, groupFilter],
  );

  if (students.isPending || groups.isPending) return <Loading rows={6} />;
  if (students.isError) return <CabinetFailed error={students.error} onRetry={() => void students.refetch()} />;
  if (groups.isError) return <CabinetFailed error={groups.error} onRetry={() => void groups.refetch()} />;

  const groupName = new Map(groups.data.map((g) => [g.id, g.name]));
  const allOn = rows.length > 0 && rows.every((s) => selected.includes(s.id));

  const addToGroup = () => {
    const g = groups.data.find((x) => x.id === target);
    if (!g) return;
    const studentIds = [...g.studentIds, ...selected.filter((id) => !g.studentIds.includes(id))];
    updateGroup.mutate(
      { path: { id: g.id }, body: { name: g.name, studentIds } },
      {
        onSuccess: () => {
          toast(t('students.addedToGroup', { name: g.name }));
          setSelected([]);
          setTarget('');
        },
        onError: (e) => toast(errorText(e), 'error'),
      },
    );
  };

  const closeDialog = (open: boolean) => {
    if (open) return;
    setManualOpen(false);
    setEditing(undefined);
    if (params.get('group')) {
      const next = new URLSearchParams(params);
      next.delete('group');
      router.replace(`${pathname}${next.size ? `?${next}` : ''}`);
    }
  };

  return (
    <>
      <PageTitle
        title={t('students.title')}
        subtitle={t('students.subtitle')}
        actions={
          <Button asChild size="sm">
            <Link href={`${BASE}/students/new`}>
              <Plus className="size-4" /> {t('students.add')}
            </Link>
          </Button>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_280px]">
        <div className="min-w-0 space-y-4">
          <div className="flex flex-wrap gap-3">
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              {t('students.filterStatus')}
              <Select className="w-auto min-w-48" value={status} onChange={(e) => setParam('status', e.target.value === 'current' ? '' : e.target.value)}>
                {STATUS_FILTERS.map((f) => (
                  <option key={f.value} value={f.value}>
                    {t(f.key)}
                  </option>
                ))}
              </Select>
            </label>
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              {t('students.filterGroup')}
              <Select className="w-auto min-w-40" value={groupFilter} onChange={(e) => setParam('in', e.target.value)}>
                <option value="">{t('common.all')}</option>
                <option value="none">{t('students.noGroup')}</option>
                {groups.data.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </Select>
            </label>
          </div>

          {selected.length > 0 && (
            <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-primary/30 bg-primary-soft/50 px-4 py-2.5 text-sm" role="region" aria-label={t('students.selected', { n: selected.length })}>
              <span className="font-medium">{t('students.selected', { n: selected.length })}</span>
              {groups.data.length > 0 && (
                <>
                  <Select className="h-9 w-auto min-w-40" value={target} onChange={(e) => setTarget(e.target.value)} aria-label={t('students.addToGroup')}>
                    <option value="">{t('students.addToGroup')}…</option>
                    {groups.data.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </Select>
                  <Button size="sm" disabled={!target || updateGroup.isPending} onClick={addToGroup}>
                    {t('students.addToGroup')}
                  </Button>
                </>
              )}
              <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setSelected([])}>
                {t('students.clear')}
              </Button>
            </div>
          )}

          <Panel bodyClassName="p-0">
            {rows.length === 0 ? (
              <div className="p-5">
                <Empty icon={Users} title={students.data.length ? t('students.none') : t('overview.empty')} hint={students.data.length ? t('students.noneHint') : t('overview.emptyHint')} />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead className="border-b border-border">
                    <tr>
                      <th className={`${th} w-10`}>
                        <input type="checkbox" className="size-4 accent-primary" aria-label={t('students.selectAll')} checked={allOn} onChange={() => setSelected(allOn ? [] : rows.map((s) => s.id))} />
                      </th>
                      <th className={th}>{t('col.student')}</th>
                      <th className={th}>{t('form.level')}</th>
                      <th className={th}>{t('col.groups')}</th>
                      <th className={th}>{t('col.status')}</th>
                      <th className={th}>{t('col.added')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {rows.map((s) => {
                      const name = fullName(s.profile);
                      const on = selected.includes(s.id);
                      return (
                        <tr key={s.id} className="hover:bg-muted/40" data-testid="student-row">
                          <td className={td}>
                            <input type="checkbox" className="size-4 accent-primary" aria-label={t('students.select', { name })} checked={on} onChange={() => setSelected(on ? selected.filter((x) => x !== s.id) : [...selected, s.id])} />
                          </td>
                          <td className={td}>
                            <Link href={`${BASE}/students/${s.id}`} className="flex items-center gap-3 font-medium hover:underline">
                              <Avatar name={name} />
                              <span className="truncate">{name}</span>
                            </Link>
                          </td>
                          <td className={td}>{s.profile.level}</td>
                          <td className={`${td} text-muted-foreground`}>{s.groupIds.map((g) => groupName.get(g)).filter(Boolean).join(', ') || '—'}</td>
                          <td className={td}>
                            <span className="flex flex-wrap items-center gap-1.5">
                              <StatusBadge status={s.status} />
                              {isFresh(s, now) && (
                                <Badge variant="success" data-testid="linked-new">
                                  {t('linked.new')}
                                </Badge>
                              )}
                            </span>
                          </td>
                          <td className={`${td} whitespace-nowrap text-muted-foreground`}>{fmt.date(s.createdAt)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>

        <aside>
          <Panel
            title={t('groups.title')}
            action={
              <Button size="sm" variant="soft" onClick={() => setManualOpen(true)}>
                <Plus className="size-4" /> {t('groups.new')}
              </Button>
            }
            bodyClassName="p-2"
          >
            {groups.data.length === 0 ? (
              <div className="px-3 py-6 text-center">
                <UsersRound className="mx-auto mb-2 size-6 text-muted-foreground" />
                <p className="text-sm font-medium">{t('groups.empty')}</p>
                <p className="mt-1 text-xs text-muted-foreground">{t('groups.emptyHint')}</p>
              </div>
            ) : (
              <ul className="space-y-0.5">
                {groups.data.map((g) => (
                  <li key={g.id} className="flex items-center gap-1">
                    <button type="button" onClick={() => setParam('in', groupFilter === g.id ? '' : g.id)} aria-pressed={groupFilter === g.id} className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-sm hover:bg-muted aria-pressed:bg-primary-soft aria-pressed:text-primary">
                      <span className="truncate font-medium">{g.name}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">{t('groups.count', { n: g.studentIds.length })}</span>
                    </button>
                    <button type="button" aria-label={`${t('common.edit')}: ${g.name}`} onClick={() => setEditing(g)} className="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground">
                      <Pencil className="size-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </aside>
      </div>

      <GroupDialog open={dialogOpen || Boolean(editing)} onOpenChange={closeDialog} group={editing} students={students.data} />
    </>
  );
}
