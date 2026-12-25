'use client';

import { Check } from 'lucide-react';
import { useGroups, useStudents } from '@/client/teacher-hooks';
import { Field, StudentPicker } from '@/components/teacher/common';
import { cn } from '@/lib/utils';
import { useCabinet } from './i18n';

/** Groups as chips plus individual students. Group members are fixed by the server at send time. */
export function Recipients({
  studentIds,
  groupIds,
  onChange,
  disabled,
  expandGroups,
}: {
  studentIds: string[];
  groupIds: string[];
  onChange: (next: { studentIds: string[]; groupIds: string[] }) => void;
  disabled?: boolean;
  /** Lessons keep only students: a group click adds its current members. */
  expandGroups?: boolean;
}) {
  const { t } = useCabinet();
  const students = useStudents();
  const groups = useGroups();
  const active = (students.data ?? []).filter((s) => s.status !== 'archived');
  const toggleGroup = (id: string) => {
    const g = groups.data?.find((x) => x.id === id);
    if (!g) return;
    if (expandGroups) {
      const all = g.studentIds.every((s) => studentIds.includes(s));
      onChange({ studentIds: all ? studentIds.filter((s) => !g.studentIds.includes(s)) : [...new Set([...studentIds, ...g.studentIds])], groupIds: [] });
      return;
    }
    onChange({ studentIds, groupIds: groupIds.includes(id) ? groupIds.filter((x) => x !== id) : [...groupIds, id] });
  };
  return (
    <div className="space-y-4">
      {(groups.data?.length ?? 0) > 0 && (
        <Field label={t('deck.groups')}>
          <div className="flex flex-wrap gap-2">
            {groups.data!.map((g) => {
              const on = expandGroups ? g.studentIds.length > 0 && g.studentIds.every((s) => studentIds.includes(s)) : groupIds.includes(g.id);
              return (
                <button
                  key={g.id}
                  type="button"
                  aria-pressed={on}
                  disabled={disabled}
                  data-testid={`pick-group-${g.name}`}
                  onClick={() => toggleGroup(g.id)}
                  className={cn(
                    'inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium transition-colors disabled:opacity-50',
                    on ? 'border-primary bg-primary-soft text-primary' : 'border-border bg-card text-muted-foreground hover:text-foreground',
                  )}
                >
                  {on && <Check className="size-3.5" />}
                  {g.name}
                  <span className="text-xs opacity-70">{g.studentIds.length}</span>
                </button>
              );
            })}
          </div>
        </Field>
      )}
      <Field label={t('deck.students')}>
        {disabled ? (
          <p className="text-sm">
            {active
              .filter((s) => studentIds.includes(s.id))
              .map((s) => [s.profile.firstName, s.profile.lastName].filter(Boolean).join(' '))
              .join(', ') || '—'}
          </p>
        ) : (
          <StudentPicker students={active} value={studentIds} onChange={(ids) => onChange({ studentIds: ids, groupIds })} />
        )}
      </Field>
    </div>
  );
}
