'use client';

import { useEffect } from 'react';
import { useStudents } from '@/client/teacher-hooks';
import type { Student } from '@/client/types';
import { useToast } from '@/components/student/toast';
import { fullName } from '@/components/teacher/common';
import { useCabinet } from './i18n';

const SEEN = 'lumi:teacher:linkedSeen';
/** «Новый» next to a student for three days after they connected. */
export const FRESH_MS = 3 * 24 * 60 * 60 * 1000;

export const isFresh = (s: Pick<Student, 'linkedAt'>, now: number) => !!s.linkedAt && now - Date.parse(s.linkedAt) < FRESH_MS;

/**
 * Tells the teacher, wherever they are in the cabinet, that a student opened the invite and connected.
 * The student list refreshes on its own while an invite is open (see useStudents). The first visit
 * only remembers the current state, so old connections never pop up.
 */
export function LinkedWatcher() {
  const { t } = useCabinet();
  const toast = useToast();
  const students = useStudents();
  useEffect(() => {
    const list = students.data;
    if (!list) return;
    const seen = localStorage.getItem(SEEN);
    const latest = list.reduce((m, s) => (s.linkedAt && s.linkedAt > m ? s.linkedAt : m), seen ?? '');
    if (seen !== null)
      for (const s of list.filter((x) => x.linkedAt && x.linkedAt > seen).slice(0, 3)) toast(t('linked.toast', { name: fullName(s.profile) }));
    localStorage.setItem(SEEN, latest || new Date().toISOString());
  }, [students.data, t, toast]);
  return null;
}
