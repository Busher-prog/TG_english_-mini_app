'use client';

import { useState } from 'react';
import { useTeacherWrite } from '@/client/teacher-hooks';
import type { Group, Student } from '@/client/types';
import { Field, StudentPicker, TextInput } from '@/components/teacher/common';
import { useToast } from '@/components/student/toast';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { useCabinet } from './i18n';
import { byName, useErrorText } from './ui';

/** Create or edit a group: a name and its members (spec §4.3). */
export function GroupDialog({ open, onOpenChange, group, students }: { open: boolean; onOpenChange: (open: boolean) => void; group?: Group; students: Student[] }) {
  const { t } = useCabinet();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={group ? t('groups.edit') : t('groups.new')} className="max-w-xl">
        {/* Remount per open so the form starts from the saved group. */}
        {open && <GroupForm group={group} students={students} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function GroupForm({ group, students, onDone }: { group?: Group; students: Student[]; onDone: () => void }) {
  const { t } = useCabinet();
  const toast = useToast();
  const errorText = useErrorText();
  const [name, setName] = useState(group?.name ?? '');
  const [ids, setIds] = useState<string[]>(group?.studentIds ?? []);
  const create = useTeacherWrite('post_teacher_groups');
  const update = useTeacherWrite('put_teacher_groups_id');
  const remove = useTeacherWrite('delete_teacher_groups_id');
  const busy = create.isPending || update.isPending || remove.isPending;
  // Archived students stay in a group they were already in, but are not offered for new groups.
  const pickable = students.filter((s) => s.status !== 'archived' || ids.includes(s.id)).sort(byName);

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const body = { name: name.trim(), studentIds: ids };
    const done = {
      onSuccess: () => {
        toast(t('groups.saved'));
        onDone();
      },
      onError: (err: Error) => toast(errorText(err), 'error'),
    };
    if (group) update.mutate({ path: { id: group.id }, body }, done);
    else create.mutate({ body }, done);
  };

  const del = () => {
    if (!group || !window.confirm(t('groups.deleteConfirm', { name: group.name }))) return;
    remove.mutate(
      { path: { id: group.id } },
      {
        onSuccess: () => {
          toast(t('groups.deleted'));
          onDone();
        },
        onError: (err) => toast(errorText(err), 'error'),
      },
    );
  };

  return (
    <form onSubmit={save} className="space-y-5">
      <Field label={t('groups.name')} htmlFor="group-name">
        <TextInput id="group-name" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" autoFocus />
      </Field>
      <Field label={t('groups.members')}>
        <StudentPicker students={pickable} value={ids} onChange={setIds} disabled={busy} />
      </Field>
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        {group ? (
          <Button type="button" variant="ghost" size="sm" className="text-danger" onClick={del} disabled={busy}>
            {t('common.delete')}
          </Button>
        ) : (
          <span />
        )}
        <Button type="submit" size="sm" disabled={busy || !name.trim()}>
          {busy ? t('common.saving') : t('common.save')}
        </Button>
      </div>
    </form>
  );
}
