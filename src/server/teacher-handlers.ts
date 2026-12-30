import { getProvider } from './ai/provider';
import * as aiDrafts from './services/ai-drafts';
import type { OperationId } from '@/client/generated/routes';
import type { Sql } from './db';
import * as cards from './services/cards';
import { exportCsv } from './services/exports';
import * as imports from './services/imports';
import * as reminders from './services/reminders';
import * as automation from './services/automation';
import * as billing from './services/billing';
import * as outreach from './services/outreach';
import * as owner from './services/owner';
import * as plans from './services/plans';
import * as recipients from './services/recipients';
import * as decks from './services/decks';
import * as events from './services/events';
import * as files from './services/files';
import * as lessons from './services/lessons';
import * as groups from './services/groups';
import * as app from './services/student-app';
import * as students from './services/students';
import * as tasks from './services/tasks';
import * as threads from './services/threads';
import * as words from './services/words';
import * as works from './services/works';
import type { Bot } from './telegram/api';
import * as telegram from './telegram/setup';

export interface TeacherContext {
  sql: Sql;
  teacherId: string;
  now: Date;
  path: Record<string, string>;
  query: Record<string, string>;
  body: unknown;
  botUsername: string;
  /** Address the request came to; links and the webhook are built from it unless APP_URL is set. */
  origin: string;
  bot: Bot | null;
  /** The platform owner (OWNER_EMAILS). */
  owner: boolean;
  email: string;
  /** X-Version header (lesson drafts). */
  version?: number;
  /** Idempotency-Key of a write: AI credits are reserved under it. */
  key?: string;
}

type Handler = (c: TeacherContext) => Promise<unknown>;

const num = (v: string | undefined) => (v === undefined || v === '' ? undefined : Number(v));

/**
 * Teacher operations served from PostgreSQL. Operations not listed here answer 501 until their
 * stage (TEACHER_PLAN.md §4): the cabinet shows them as "coming soon".
 */
export const teacherHandlers: Partial<Record<OperationId, Handler>> = {
  get_teacher_students: (c) => students.listStudents(c.sql, c.teacherId, c.now, { offset: num(c.query.offset), limit: num(c.query.limit) }),
  post_teacher_students: (c) => students.createStudent(c.sql, c.teacherId, c.body as never, c.now),
  get_teacher_students_id: (c) => students.getStudent(c.sql, c.teacherId, c.path.id, c.now),
  put_teacher_students_id: (c) => students.updateStudent(c.sql, c.teacherId, c.path.id, c.body as never, c.now),
  put_teacher_students_id_status: (c) => students.setStatus(c.sql, c.teacherId, c.path.id, c.body as never, c.now),
  post_teacher_students_id_erase: (c) => students.eraseStudent(c.sql, c.teacherId, c.path.id, c.body as never, c.now),
  post_teacher_students_id_invite: (c) => students.inviteStudent(c.sql, c.teacherId, c.path.id, c.botUsername, c.now),
  get_teacher_students_id_notes: (c) => students.getNotes(c.sql, c.teacherId, c.path.id, c.now),
  put_teacher_students_id_notes: (c) => students.putNotes(c.sql, c.teacherId, c.path.id, c.body as never, c.now),
  get_teacher_students_id_progress: async (c) => {
    const s = await students.getStudent(c.sql, c.teacherId, c.path.id, c.now);
    return app.stats(c.sql, { id: s.id, teacherId: c.teacherId, timezone: s.profile.timezone, dailyLimit: s.profile.dailyLimit }, num(c.query.days) ?? 30, c.now);
  },
  get_teacher_students_id_words: async (c) => {
    const s = await students.getStudent(c.sql, c.teacherId, c.path.id, c.now);
    return words.listWords(c.sql, s.id, { ...c.query, offset: num(c.query.offset), limit: num(c.query.limit) });
  },
  get_teacher_students_id_cards: (c) => cards.cardReport(c.sql, c.teacherId, c.path.id, c.query.filter, c.now),
  get_teacher_students_id_words_wordid_answers: (c) => cards.answerLog(c.sql, c.teacherId, c.path.id, c.path.wordId, c.now),
  post_teacher_students_id_minitest: (c) => cards.miniTest(c.sql, c.teacherId, c.path.id, c.body as never, c.now),
  get_teacher_decks: (c) => decks.listDecks(c.sql, c.teacherId, c.query.q),
  post_teacher_decks: (c) => decks.createDeck(c.sql, c.teacherId, c.body as never, c.now),
  get_teacher_decks_id: (c) => decks.getDeck(c.sql, c.teacherId, c.path.id),
  put_teacher_decks_id: (c) => decks.updateDeck(c.sql, c.teacherId, c.path.id, c.body as never, c.now),
  delete_teacher_decks_id: (c) => decks.deleteDeck(c.sql, c.teacherId, c.path.id, c.now),
  post_teacher_decks_id_preview: (c) => decks.previewAssign(c.sql, c.teacherId, c.path.id, c.body as never, c.now),
  post_teacher_decks_id_assign: (c) => works.assignDeckFromLibrary(c.sql, c.teacherId, c.path.id, c.body as never, c.now),
  post_teacher_decks_id_sync: (c) => decks.syncDeck(c.sql, c.teacherId, c.path.id),
  delete_teacher_deck_assignments_id: (c) => decks.revokeSending(c.sql, c.teacherId, c.path.id, c.now),
  get_teacher_groups: (c) => groups.listGroups(c.sql, c.teacherId),
  get_teacher_tasks: (c) => tasks.listTasks(c.sql, c.teacherId),
  get_teacher_workspace: (c) => tasks.getWorkspace(c.sql, c.teacherId),
  put_teacher_workspace: (c) => tasks.putWorkspace(c.sql, c.teacherId, c.body, c.now),
  post_teacher_tasks: (c) => tasks.createTask(c.sql, c.teacherId, c.body, c.now),
  put_teacher_tasks_id: (c) => tasks.updateTask(c.sql, c.teacherId, c.path.id, c.body, c.now),
  delete_teacher_tasks_id: async (c) => {
    await tasks.deleteTask(c.sql, c.teacherId, c.path.id);
    return { ok: true };
  },
  get_teacher_billing_monthly: (c) => billing.monthlyReceived(c.sql, c.teacherId, { months: num(c.query.months) }, c.now),
  post_teacher_groups: (c) => groups.createGroup(c.sql, c.teacherId, c.body, c.now),
  put_teacher_groups_id: (c) => groups.updateGroup(c.sql, c.teacherId, c.path.id, c.body, c.now),
  delete_teacher_groups_id: (c) => groups.deleteGroup(c.sql, c.teacherId, c.path.id),
  get_teacher_threads: (c) => threads.teacherThreads(c.sql, c.teacherId, { offset: num(c.query.offset), limit: num(c.query.limit), ...(c.query.studentId ? { studentId: c.query.studentId } : {}) }),
  post_teacher_threads_id_messages: (c) => threads.teacherReply(c.sql, c.teacherId, c.path.id, c.body as never, c.now),
  get_teacher_lessons: (c) =>
    lessons.listLessons(c.sql, c.teacherId, { offset: num(c.query.offset), limit: num(c.query.limit), studentId: c.query.studentId, q: c.query.q, from: c.query.from, to: c.query.to }),
  post_teacher_lessons: (c) => lessons.createLesson(c.sql, c.teacherId, c.body as never, c.now),
  get_teacher_lessons_id: (c) => lessons.getLesson(c.sql, c.teacherId, c.path.id),
  put_teacher_lessons_id: (c) => lessons.updateLesson(c.sql, c.teacherId, c.path.id, c.version, c.body as never, c.now),
  post_teacher_lessons_id_publish: (c) => lessons.publishLesson(c.sql, c.teacherId, c.path.id, c.body as never, c.now),
  get_teacher_works: (c) => works.listWorks(c.sql, c.teacherId, { q: c.query.q, view: c.query.view }, c.now),
  post_teacher_works: (c) => works.createWork(c.sql, c.teacherId, c.body as never, c.now),
  get_teacher_works_id: (c) => works.getWork(c.sql, c.teacherId, c.path.id, c.now),
  put_teacher_works_id: (c) => works.updateWork(c.sql, c.teacherId, c.path.id, c.body as never, c.now),
  delete_teacher_works_id: (c) => works.revokeWork(c.sql, c.teacherId, c.path.id, c.now),
  get_teacher_assignments: (c) =>
    works.teacherAssignments(
      c.sql,
      c.teacherId,
      { offset: num(c.query.offset), limit: num(c.query.limit), studentId: c.query.studentId, workId: c.query.workId, lessonId: c.query.lessonId, state: c.query.state },
      c.now,
    ),
  post_teacher_assignments: (c) => works.assignTask(c.sql, c.teacherId, c.body as never, c.now),
  put_teacher_submissions_id_review: (c) => works.review(c.sql, c.teacherId, c.path.id, c.body as never, c.now),
  post_files: (c) => files.createUpload(c.sql, { role: 'teacher', teacherId: c.teacherId }, c.body as never, c.now),
  post_files_id_complete: (c) => files.completeUpload(c.sql, { role: 'teacher', teacherId: c.teacherId }, c.path.id),
  get_files_id: (c) => files.fileUrl(c.sql, { role: 'teacher', teacherId: c.teacherId }, c.path.id, c.now),
  get_teacher_billing: async (c) =>
    reminders.withReminders(c.sql, c.teacherId, await billing.billingSummary(c.sql, c.teacherId, { from: c.query.from, to: c.query.to, currency: c.query.currency, groupId: c.query.groupId }, c.now), c.now),
  get_teacher_reminders_rules: (c) => reminders.getRules(c.sql, c.teacherId),
  put_teacher_reminders_rules: (c) => reminders.putRules(c.sql, c.teacherId, c.body as never, c.now),
  post_teacher_reminders_preview: (c) => reminders.preview(c.sql, c.teacherId, c.body as never, num(c.query.days), c.now),
  get_teacher_reminders_log: (c) => reminders.reminderLog(c.sql, c.teacherId, num(c.query.limit)),
  post_teacher_reminders_test: (c) => reminders.testReminder(c.sql, c.teacherId, c.body as never, c.now),
  post_teacher_imports_preview: (c) => imports.previewImport(c.sql, c.teacherId, c.body as never, c.now),
  post_teacher_imports_id_commit: (c) => imports.commitImport(c.sql, c.teacherId, c.path.id, c.body as never, c.now),
  get_teacher_exports_kind: async (c) => (await plans.assertFeature(c.sql, c.teacherId, 'exports'), exportCsv(c.sql, c.teacherId, c.path.kind, c.now)),
  get_teacher_students_id_billing: (c) => billing.studentBilling(c.sql, c.teacherId, c.path.id, c.now),
  put_teacher_students_id_plan: (c) => billing.setPlan(c.sql, c.teacherId, c.path.id, c.body as never, c.now),
  get_teacher_payers: (c) => billing.listPayers(c.sql, c.teacherId),
  post_teacher_payers: (c) => billing.createPayer(c.sql, c.teacherId, c.body as never, c.now),
  put_teacher_payers_id: (c) => billing.updatePayer(c.sql, c.teacherId, c.path.id, c.body as never, c.now),
  post_teacher_payers_id_invite: (c) => billing.invitePayer(c.sql, c.teacherId, c.path.id, c.botUsername, c.now),
  post_teacher_payers_id_remind: (c) => billing.remind(c.sql, c.teacherId, c.path.id, c.query.currency, c.now),
  post_teacher_charges: (c) => billing.createCharge(c.sql, c.teacherId, c.body as never, c.now),
  put_teacher_charges_id: (c) => billing.moveCharge(c.sql, c.teacherId, c.path.id, c.body as never, c.now),
  post_teacher_charges_id_void: (c) => billing.voidCharge(c.sql, c.teacherId, c.path.id, c.body as never, c.now),
  post_teacher_payments: (c) => billing.createPayment(c.sql, c.teacherId, c.body as never, c.now),
  post_teacher_payments_id_void: (c) => billing.voidPayment(c.sql, c.teacherId, c.path.id, c.body as never, c.now),
  post_teacher_packages: async (c) => (await plans.assertFeature(c.sql, c.teacherId, 'packages'), billing.createPackage(c.sql, c.teacherId, c.body as never, c.now)),
  get_teacher_ai_drafts: (c) => aiDrafts.listDrafts(c.sql, c.teacherId, c.query.lessonId),
  post_teacher_ai_drafts: (c) => aiDrafts.createDraft(c.sql, c.teacherId, c.body as never, c.key!, getProvider() !== null, c.now),
  get_teacher_ai_drafts_id: (c) => aiDrafts.getDraft(c.sql, c.teacherId, c.path.id),
  post_teacher_ai_drafts_id_cancel: (c) => aiDrafts.cancelDraft(c.sql, c.teacherId, c.path.id, c.now),
  post_teacher_ai_drafts_id_retry: (c) => aiDrafts.retryDraft(c.sql, c.teacherId, c.path.id, c.key!, getProvider() !== null, c.now),
  post_teacher_ai_drafts_id_applied: (c) => aiDrafts.markApplied(c.sql, c.teacherId, c.path.id, c.now),
  get_teacher_plan: (c) => plans.teacherPlan(c.sql, c.teacherId, c.owner, c.now),
  post_teacher_plan_requests: (c) => plans.requestPlan(c.sql, c.teacherId, c.body as never, c.now),
  post_teacher_packages_id_close: (c) => billing.closePackage(c.sql, c.teacherId, c.path.id, c.now),
  post_teacher_payment_claims_id_resolve: (c) => billing.resolveClaim(c.sql, c.teacherId, c.path.id, c.body as never, c.now),
  get_teacher_events: (c) => events.listEvents(c.sql, c.teacherId, { from: c.query.from, to: c.query.to, studentId: c.query.studentId, groupId: c.query.groupId }, c.now),
  post_teacher_events: (c) => events.createEvent(c.sql, c.teacherId, c.body as never, c.now),
  get_teacher_events_id: (c) => events.getEvent(c.sql, c.teacherId, c.path.id, c.now),
  put_teacher_events_id: (c) => events.updateEvent(c.sql, c.teacherId, c.path.id, c.body as never, c.now),
  delete_teacher_events_id: (c) => events.removeEvent(c.sql, c.teacherId, c.path.id, c.query.scope, c.now),
  put_teacher_events_id_attendance: (c) => events.setAttendance(c.sql, c.teacherId, c.path.id, c.body as never, c.now),
  get_teacher_students_id_brief: (c) => events.brief(c.sql, c.teacherId, c.path.id, c.now),
  get_teacher_telegram: (c) => telegram.telegramStatus(c.sql, c.teacherId, c.bot, c.origin),
  delete_teacher_telegram: (c) => telegram.unlinkTeacher(c.sql, c.teacherId),
  post_teacher_telegram_link: (c) => telegram.createTeacherLink(c.sql, c.teacherId, c.now),
  post_teacher_telegram_webhook: (c) => telegram.setupWebhook(c.sql, c.teacherId, c.bot, c.origin),
  get_teacher_students_id_recipients: (c) => recipients.getRecipients(c.sql, c.teacherId, c.path.id, c.now),
  put_teacher_students_id_recipients: (c) => recipients.setRecipients(c.sql, c.teacherId, c.path.id, c.body as never, c.now),
  post_teacher_students_id_parent: (c) => recipients.addParent(c.sql, c.teacherId, c.path.id, c.body as never, c.now),
  post_teacher_payers_id_confirm: (c) => billing.confirmPayer(c.sql, c.teacherId, c.path.id, c.body as never, c.now),
  post_teacher_payers_id_disconnect: (c) => billing.disconnectPayer(c.sql, c.teacherId, c.path.id),
  get_teacher_templates: (c) => outreach.listTemplates(c.sql, c.teacherId),
  post_teacher_templates: (c) => outreach.createTemplate(c.sql, c.teacherId, c.body as never, c.now),
  put_teacher_templates_id: (c) => outreach.updateTemplate(c.sql, c.teacherId, c.path.id, c.body as never, c.now),
  delete_teacher_templates_id: (c) => outreach.deleteTemplate(c.sql, c.teacherId, c.path.id),
  get_teacher_messages_scheduled: (c) => outreach.listScheduled(c.sql, c.teacherId),
  post_teacher_messages_scheduled: (c) => outreach.createScheduled(c.sql, c.teacherId, c.body as never, c.now),
  put_teacher_messages_scheduled_id: (c) => outreach.updateScheduled(c.sql, c.teacherId, c.path.id, c.body as never, c.now),
  delete_teacher_messages_scheduled_id: (c) => outreach.cancelScheduled(c.sql, c.teacherId, c.path.id, c.now),
  post_teacher_messages_preview: (c) => outreach.preview(c.sql, c.teacherId, c.body as never, c.now),
  get_teacher_messages_log: (c) => outreach.messageLog(c.sql, c.teacherId, c.query.limit),
  get_teacher_automation: (c) => automation.automationStatus(c.sql, c.teacherId, c.now),
  put_teacher_automation: (c) => automation.saveAutomation(c.sql, c.teacherId, c.body, c.now),
  get_teacher_students_id_report: (c) => automation.getReport(c.sql, c.teacherId, c.path.id, c.now),
  put_teacher_students_id_report: (c) => automation.saveReportComment(c.sql, c.teacherId, c.path.id, c.body as never, c.now),
};

/** Writes whose response must not be replayed from the idempotency cache. */
export const UNCACHED: ReadonlySet<OperationId> = new Set(['post_teacher_students_id_invite', 'post_teacher_telegram_link', 'post_teacher_telegram_webhook', 'post_files']);

/** The platform owner’s operations (tag owner): plans, limits, AI budget, teachers, requests. */
export const ownerHandlers: Partial<Record<OperationId, Handler>> = {
  get_owner_config: (c) => plans.loadConfig(c.sql),
  put_owner_config: (c) => plans.saveConfig(c.sql, c.body, c.email, c.now),
  get_owner_overview: (c) => owner.overview(c.sql, c.now),
  get_owner_teachers: (c) => owner.listTeachers(c.sql, c.now),
  put_owner_teachers_id_plan: (c) => owner.setTeacherPlan(c.sql, c.path.id, c.body as never, c.email, c.now),
  post_owner_teachers_id_credits: (c) => owner.grantCredits(c.sql, c.path.id, c.body as never, c.email, c.now),
  get_owner_requests: (c) => owner.listRequests(c.sql),
  post_owner_requests_id_resolve: (c) => owner.resolveRequest(c.sql, c.path.id, c.body as never, c.now),
};
