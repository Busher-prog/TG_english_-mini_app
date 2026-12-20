'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { newId, teacherApi } from '.';
import type { CallArgs, OperationId, QueryParams, ResponseBody } from './types';

/** Every teacher query lives under ['t', …] so one invalidation refreshes the panel after a write. */
export const tkeys = {
  all: ['t'] as const,
  dashboard: ['t', 'dashboard'] as const,
  students: ['t', 'students'] as const,
  student: (id: string) => ['t', 'student', id] as const,
  notes: (id: string) => ['t', 'notes', id] as const,
  progress: (id: string, days: number) => ['t', 'progress', id, days] as const,
  words: (id: string, q: QueryParams<'get_teacher_students_id_words'>) => ['t', 'words', id, q] as const,
  lessons: (q: QueryParams<'get_teacher_lessons'>) => ['t', 'lessons', q] as const,
  lesson: (id: string) => ['t', 'lesson', id] as const,
  assignments: (studentId?: string) => ['t', 'assignments', studentId ?? ''] as const,
  threads: (studentId?: string) => ['t', 'threads', studentId ?? ''] as const,
  groups: ['t', 'groups'] as const,
  telegram: ['t', 'telegram'] as const,
};

const call = <K extends OperationId>(op: K, args?: CallArgs<K>) => teacherApi().call(op, args);

export function useDashboard() {
  return useQuery({ queryKey: tkeys.dashboard, queryFn: () => call('get_teacher_dashboard') });
}

export function useStudents() {
  return useQuery({ queryKey: tkeys.students, queryFn: () => call('get_teacher_students', { query: { limit: 100 } }) });
}

export function useGroups() {
  return useQuery({ queryKey: tkeys.groups, queryFn: () => call('get_teacher_groups') });
}

export function useStudent(id: string) {
  return useQuery({ queryKey: tkeys.student(id), queryFn: () => call('get_teacher_students_id', { path: { id } }) });
}

export function useNotes(id: string) {
  return useQuery({ queryKey: tkeys.notes(id), queryFn: () => call('get_teacher_students_id_notes', { path: { id } }) });
}

export function useStudentProgress(id: string, days: number) {
  return useQuery({ queryKey: tkeys.progress(id, days), queryFn: () => call('get_teacher_students_id_progress', { path: { id }, query: { days } }), placeholderData: keepPreviousData });
}

export function useStudentWords(id: string, query: QueryParams<'get_teacher_students_id_words'>, enabled = true) {
  return useQuery({
    queryKey: tkeys.words(id, query),
    queryFn: () => call('get_teacher_students_id_words', { path: { id }, query }),
    placeholderData: keepPreviousData,
    enabled: enabled && Boolean(id),
  });
}

export function useTeacherLessons(query: QueryParams<'get_teacher_lessons'> = {}) {
  return useQuery({ queryKey: tkeys.lessons(query), queryFn: () => call('get_teacher_lessons', { query: { limit: 100, ...query } }), placeholderData: keepPreviousData });
}

export function useTeacherLesson(id: string) {
  return useQuery({ queryKey: tkeys.lesson(id), queryFn: () => call('get_teacher_lessons_id', { path: { id } }), refetchOnWindowFocus: false });
}

export function useTeacherAssignments(studentId?: string) {
  return useQuery({ queryKey: tkeys.assignments(studentId), queryFn: () => call('get_teacher_assignments', { query: { limit: 100, ...(studentId ? { studentId } : {}) } }) });
}

export function useTeacherThreads(studentId?: string) {
  return useQuery({ queryKey: tkeys.threads(studentId), queryFn: () => call('get_teacher_threads', { query: { limit: 100, ...(studentId ? { studentId } : {}) } }) });
}

/** poll: while a link is open, check every few seconds whether the teacher has used it. */
export function useTelegramStatus(poll = false) {
  return useQuery({ queryKey: tkeys.telegram, queryFn: () => call('get_teacher_telegram'), refetchInterval: (q) => (poll && !q.state.data?.linked ? 4000 : false) });
}

/** A teacher write: one Idempotency-Key per action; the whole panel refreshes afterwards. */
export function useTeacherWrite<K extends OperationId>(op: K) {
  const qc = useQueryClient();
  return useMutation<ResponseBody<K>, Error, Omit<CallArgs<K>, 'idempotencyKey'>>({
    mutationFn: (args) => call(op, { ...args, idempotencyKey: newId() } as CallArgs<K>),
    // Not awaited: the caller's onSuccess must run even if the refresh unmounts its component
    // (an erased student's page, a form keyed by its data).
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: tkeys.all });
    },
  });
}
