'use client';

import { keepPreviousData, useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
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
  assignments: (q: QueryParams<'get_teacher_assignments'>) => ['t', 'assignments', q] as const,
  works: (q: QueryParams<'get_teacher_works'>) => ['t', 'works', q] as const,
  work: (id: string) => ['t', 'work', id] as const,
  threads: (studentId?: string) => ['t', 'threads', studentId ?? ''] as const,
  groups: ['t', 'groups'] as const,
  events: (q: QueryParams<'get_teacher_events'>) => ['t', 'events', q] as const,
  brief: (id: string) => ['t', 'brief', id] as const,
  billing: (q: QueryParams<'get_teacher_billing'>) => ['t', 'billing', q] as const,
  studentBilling: (id: string) => ['t', 'student-billing', id] as const,
  payers: ['t', 'payers'] as const,
  reminderRules: ['t', 'reminder-rules'] as const,
  reminderLog: ['t', 'reminder-log'] as const,
  reminderPreview: (rules: unknown) => ['t', 'reminder-preview', rules] as const,
  telegram: ['t', 'telegram'] as const,
  tasks: ['t', 'tasks'] as const,
  workspace: ['t', 'workspace'] as const,
  monthly: (months: number) => ['t', 'monthly', months] as const,
  decks: (q: string) => ['t', 'decks', q] as const,
  deck: (id: string) => ['t', 'deck', id] as const,
  cards: (id: string, filter: string) => ['t', 'cards', id, filter] as const,
  answers: (id: string, wordId: string) => ['t', 'answers', id, wordId] as const,
  recipients: (id: string) => ['t', 'recipients', id] as const,
  report: (id: string) => ['t', 'report', id] as const,
  templates: ['t', 'templates'] as const,
  scheduled: ['t', 'scheduled'] as const,
  messageLog: ['t', 'message-log'] as const,
  messagePreview: (body: unknown) => ['t', 'message-preview', body] as const,
  automation: ['t', 'automation'] as const,
  plan: ['t', 'plan'] as const,
  aiDrafts: (lessonId: string) => ['t', 'ai-drafts', lessonId] as const,
  owner: (part: string) => ['t', 'owner', part] as const,
};

const call = <K extends OperationId>(op: K, args?: CallArgs<K>) => teacherApi().call(op, args);

export function useDashboard() {
  return useQuery({ queryKey: tkeys.dashboard, queryFn: () => call('get_teacher_dashboard') });
}

/** How often an open invite is checked: a student who just tapped the link appears within this time. */
const INVITE_POLL_MS = 10_000;

export function useStudents() {
  // While an invite is open the list refreshes itself, so «Подключён» shows up without a reload.
  return useQuery({
    queryKey: tkeys.students,
    queryFn: () => call('get_teacher_students', { query: { limit: 100 } }),
    refetchInterval: (q) => (q.state.data?.some((s) => s.status === 'invited') ? INVITE_POLL_MS : false),
  });
}

export function useGroups() {
  return useQuery({ queryKey: tkeys.groups, queryFn: () => call('get_teacher_groups') });
}

export function useStudent(id: string) {
  return useQuery({
    queryKey: tkeys.student(id),
    queryFn: () => call('get_teacher_students_id', { path: { id } }),
    refetchInterval: (q) => (q.state.data?.status === 'invited' ? INVITE_POLL_MS : false),
  });
}

export function useNotes(id: string) {
  return useQuery({ queryKey: tkeys.notes(id), queryFn: () => call('get_teacher_students_id_notes', { path: { id } }) });
}

export function useStudentProgress(id: string, days: number) {
  return useQuery({ queryKey: tkeys.progress(id, days), queryFn: () => call('get_teacher_students_id_progress', { path: { id }, query: { days } }), placeholderData: keepPreviousData });
}

/** Practice of several students at once (the workspace widget); each answer is cached like the profile's. */
export function useStudentsProgress(ids: string[], days: number) {
  return useQueries({
    queries: ids.map((id) => ({ queryKey: tkeys.progress(id, days), queryFn: () => call('get_teacher_students_id_progress', { path: { id }, query: { days } }) })),
  });
}

export function useTasks() {
  return useQuery({ queryKey: tkeys.tasks, queryFn: () => call('get_teacher_tasks') });
}

export function useWorkspace() {
  return useQuery({ queryKey: tkeys.workspace, queryFn: () => call('get_teacher_workspace'), staleTime: 60_000 });
}

export function useMonthlyReceived(months = 12) {
  return useQuery({ queryKey: tkeys.monthly(months), queryFn: () => call('get_teacher_billing_monthly', { query: { months } }) });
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
  return useQuery({ queryKey: tkeys.lesson(id), queryFn: () => call('get_teacher_lessons_id', { path: { id } }), refetchOnWindowFocus: false, enabled: Boolean(id) });
}

export function useTeacherAssignments(query: QueryParams<'get_teacher_assignments'> = {}, enabled = true) {
  return useQuery({ queryKey: tkeys.assignments(query), queryFn: () => call('get_teacher_assignments', { query: { limit: 100, ...query } }), enabled });
}

export function useEvents(query: QueryParams<'get_teacher_events'>, enabled = true) {
  return useQuery({ queryKey: tkeys.events(query), queryFn: () => call('get_teacher_events', { query }), placeholderData: keepPreviousData, enabled, refetchInterval: 60_000 });
}

export function useBilling(query: QueryParams<'get_teacher_billing'> = {}) {
  return useQuery({ queryKey: tkeys.billing(query), queryFn: () => call('get_teacher_billing', { query }), placeholderData: keepPreviousData });
}

export function useStudentBilling(studentId: string) {
  return useQuery({ queryKey: tkeys.studentBilling(studentId), queryFn: () => call('get_teacher_students_id_billing', { path: { id: studentId } }) });
}

export function usePayers() {
  return useQuery({ queryKey: tkeys.payers, queryFn: () => call('get_teacher_payers') });
}

export function useReminderRules() {
  return useQuery({ queryKey: tkeys.reminderRules, queryFn: () => call('get_teacher_reminders_rules') });
}

export function useReminderLog() {
  return useQuery({ queryKey: tkeys.reminderLog, queryFn: () => call('get_teacher_reminders_log', { query: { limit: 100 } }) });
}

/** The next sends with the rules as they are in the form (not saved yet). */
export function useReminderPreview(rules: CallArgs<'post_teacher_reminders_preview'>['body'] | null) {
  return useQuery({
    queryKey: tkeys.reminderPreview(rules),
    queryFn: () => call('post_teacher_reminders_preview', { body: rules!, query: { days: 21 } }),
    enabled: rules !== null,
    placeholderData: keepPreviousData,
    retry: false,
  });
}

/** CSV exports come as JSON {filename, csv}; the browser saves them as a file. */
export async function downloadExport(kind: 'students' | 'progress' | 'payments') {
  const r = await call('get_teacher_exports_kind', { path: { kind } });
  const url = URL.createObjectURL(new Blob([r.csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = r.filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function useRecipients(studentId: string) {
  return useQuery({ queryKey: tkeys.recipients(studentId), queryFn: () => call('get_teacher_students_id_recipients', { path: { id: studentId } }) });
}

export function useStudentReport(studentId: string) {
  return useQuery({ queryKey: tkeys.report(studentId), queryFn: () => call('get_teacher_students_id_report', { path: { id: studentId } }) });
}

export function useTemplates() {
  return useQuery({ queryKey: tkeys.templates, queryFn: () => call('get_teacher_templates') });
}

export function useScheduled() {
  return useQuery({ queryKey: tkeys.scheduled, queryFn: () => call('get_teacher_messages_scheduled') });
}

export function useMessageLog() {
  return useQuery({ queryKey: tkeys.messageLog, queryFn: () => call('get_teacher_messages_log', { query: { limit: 200 } }) });
}

/** Who would get a message and what each sees; nothing is written. */
export function useMessagePreview(body: CallArgs<'post_teacher_messages_preview'>['body'] | null) {
  return useQuery({
    queryKey: tkeys.messagePreview(body),
    queryFn: () => call('post_teacher_messages_preview', { body: body! }),
    enabled: body !== null,
    placeholderData: keepPreviousData,
    retry: false,
  });
}

export function useAutomation() {
  return useQuery({ queryKey: tkeys.automation, queryFn: () => call('get_teacher_automation') });
}

/** The teacher’s plan, limits and AI lessons left (limits are enforced on the server). */
/** AI drafts of a lesson; while the newest one is being made it is checked every 2 seconds. */
export function useAiDrafts(lessonId: string) {
  return useQuery({
    queryKey: tkeys.aiDrafts(lessonId),
    queryFn: () => call('get_teacher_ai_drafts', { query: { lessonId } }),
    refetchInterval: (q) => (q.state.data?.[0] && ['queued', 'running'].includes(q.state.data[0].status) ? 2000 : false),
  });
}

export function usePlan() {
  return useQuery({ queryKey: tkeys.plan, queryFn: () => call('get_teacher_plan'), staleTime: 30_000 });
}

export function useOwnerConfig() {
  return useQuery({ queryKey: tkeys.owner('config'), queryFn: () => call('get_owner_config'), refetchOnWindowFocus: false });
}
export function useOwnerOverview() {
  return useQuery({ queryKey: tkeys.owner('overview'), queryFn: () => call('get_owner_overview') });
}
export function useOwnerTeachers() {
  return useQuery({ queryKey: tkeys.owner('teachers'), queryFn: () => call('get_owner_teachers') });
}
export function useOwnerRequests() {
  return useQuery({ queryKey: tkeys.owner('requests'), queryFn: () => call('get_owner_requests') });
}

export function useBrief(studentId: string) {
  return useQuery({ queryKey: tkeys.brief(studentId), queryFn: () => call('get_teacher_students_id_brief', { path: { id: studentId } }) });
}

export function useWorks(query: QueryParams<'get_teacher_works'> = {}) {
  return useQuery({ queryKey: tkeys.works(query), queryFn: () => call('get_teacher_works', { query }), placeholderData: keepPreviousData });
}

export function useWork(id: string, enabled = true) {
  return useQuery({ queryKey: tkeys.work(id), queryFn: () => call('get_teacher_works_id', { path: { id } }), enabled: enabled && Boolean(id) });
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

export function useDecks(q = '') {
  return useQuery({ queryKey: tkeys.decks(q), queryFn: () => call('get_teacher_decks', { query: q ? { q } : {} }), placeholderData: keepPreviousData });
}

export function useDeck(id: string) {
  // The editor keeps its own copy: a background refetch must not reset what the teacher is typing.
  return useQuery({ queryKey: tkeys.deck(id), queryFn: () => call('get_teacher_decks_id', { path: { id } }), refetchOnWindowFocus: false });
}

/** A student's cards with the teacher's lists; refreshed every 30 s while open (TEACHER_SPEC §5). */
export function useCardReport(id: string, filter: 'all' | 'difficult' | 'mistakes' | 'check') {
  return useQuery({
    queryKey: tkeys.cards(id, filter),
    queryFn: () => call('get_teacher_students_id_cards', { path: { id }, query: { filter } }),
    refetchInterval: 30_000,
    placeholderData: keepPreviousData,
  });
}

export function useAnswerLog(id: string, wordId: string | null) {
  return useQuery({
    queryKey: tkeys.answers(id, wordId ?? ''),
    queryFn: () => call('get_teacher_students_id_words_wordid_answers', { path: { id, wordId: wordId! } }),
    enabled: Boolean(wordId),
  });
}

/** Who would get a set: computed on the server, writes nothing. */
export function useAssignPreview(deckId: string, studentIds: string[], groupIds: string[]) {
  return useQuery({
    queryKey: ['t', 'preview', deckId, [...studentIds].sort(), [...groupIds].sort()],
    queryFn: () => call('post_teacher_decks_id_preview', { path: { id: deckId }, body: { studentIds, groupIds } }),
    enabled: studentIds.length + groupIds.length > 0,
    placeholderData: keepPreviousData,
  });
}
