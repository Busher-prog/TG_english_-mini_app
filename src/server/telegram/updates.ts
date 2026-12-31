import { enqueue } from '../outbox';
import { isApiError } from '@/client/errors';
import type { Sql } from '../db';
import { teacherReply, teacherThread } from '../services/threads';
import { hashToken } from '../services/students';
import { bindPayer, claimFromTelegram, PAYER_LINK_PREFIX, payerLink } from '../services/billing';
import { confirmLogin, LOGIN_LINK, LOGIN_PREFIX, pendingLogin, signupOpen } from '../services/teacher-login';
import { botLocale, texts, type BotLocale } from './texts';

/**
 * Telegram updates → business events. Runs inside the webhook's transaction together with the
 * update_id dedup row, so a repeated update changes nothing. Replies to the chat are returned as
 * Bot API calls and sent after commit; notifications to other people go through the outbox.
 */

interface TgUser {
  id: number;
  is_bot?: boolean;
  language_code?: string;
  first_name?: string;
  last_name?: string;
  username?: string;
}
interface TgMessage {
  message_id: number;
  from?: TgUser;
  chat: { id: number; type: string };
  text?: string;
}
interface TgCallback {
  id: string;
  from: TgUser;
  data?: string;
  message?: { message_id: number; chat: { id: number; type?: string } };
}
export interface Update {
  update_id: number;
  message?: TgMessage;
  callback_query?: TgCallback;
}

export interface BotCall {
  method: string;
  params: Record<string, unknown>;
}

/** Student invite tokens are 32 random bytes in base64url; teacher links carry a prefix and are longer. */
const INVITE = /^[A-Za-z0-9_-]{43}$/;
export const TEACHER_LINK_PREFIX = 'tch_';
const TEACHER_LINK = /^tch_[A-Za-z0-9_-]{43}$/;
const PAYER_LINK = /^pay_[A-Za-z0-9_-]{43}$/;
const REPLY_WINDOW_MS = 30 * 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Who {
  teacher?: { id: string; locale: BotLocale };
  student?: { id: string; locale: BotLocale };
  locale: BotLocale;
}

async function who(sql: Sql, user: TgUser): Promise<Who> {
  const t = await sql.query<{ id: string; bot_locale: string }>('SELECT id, bot_locale FROM learning.teachers WHERE telegram_id = $1', [user.id]);
  const s = await sql.query<{ id: string; ui: string | null }>(`SELECT id, settings->>'ui' AS ui FROM learning.students WHERE telegram_id = $1`, [user.id]);
  const teacher = t.rows[0] ? { id: t.rows[0].id, locale: botLocale(t.rows[0].bot_locale) } : undefined;
  const student = s.rows[0] ? { id: s.rows[0].id, locale: botLocale(s.rows[0].ui ?? user.language_code) } : undefined;
  return { ...(teacher ? { teacher } : {}), ...(student ? { student } : {}), locale: teacher?.locale ?? student?.locale ?? botLocale(user.language_code) };
}

function openButton(locale: BotLocale, appUrl: string, path = '/learn/home') {
  return appUrl.startsWith('https://') ? { inline_keyboard: [[{ text: texts(locale).open, web_app: { url: `${appUrl}${path}` } }]] } : undefined;
}

function say(chatId: number, text: string, replyMarkup?: unknown): BotCall {
  return { method: 'sendMessage', params: { chat_id: chatId, text, ...(replyMarkup ? { reply_markup: replyMarkup } : {}) } };
}

export async function handleUpdate(sql: Sql, update: Update, now: Date, appUrl: string): Promise<BotCall[]> {
  if (update.callback_query) return onCallback(sql, update.callback_query, now, appUrl);
  const m = update.message;
  // Only private chats: nothing about a child is ever posted to a group.
  if (!m?.from || m.from.is_bot || m.chat.type !== 'private') return [];
  const w = await who(sql, m.from);
  const t = texts(w.locale);
  const text = m.text?.trim() ?? '';

  const start = /^\/start(?:@\w+)?(?:\s+(\S+))?$/.exec(text);
  if (start) {
    const payload = start[1];
    if (!payload) {
      if (w.teacher) return [say(m.chat.id, t.welcomeTeacher)];
      if (w.student) return [say(m.chat.id, t.welcomeStudent, openButton(w.locale, appUrl))];
      return [say(m.chat.id, t.welcomeStranger)];
    }
    if (LOGIN_LINK.test(payload)) return previewLogin(sql, m, payload.slice(LOGIN_PREFIX.length), w, now);
    if (TEACHER_LINK.test(payload)) return linkTeacher(sql, m, payload.slice(TEACHER_LINK_PREFIX.length), w, now);
    if (PAYER_LINK.test(payload)) return previewPayer(sql, m, payload.slice(PAYER_LINK_PREFIX.length), w, now);
    if (INVITE.test(payload)) return previewInvite(sql, m, payload, w, now, appUrl);
    return [say(m.chat.id, t.inviteInvalid)];
  }

  if (w.teacher) return teacherMessage(sql, m, w.teacher, now);
  if (w.student) return [say(m.chat.id, t.studentChat, openButton(w.locale, appUrl, '/learn/questions'))];
  return [say(m.chat.id, t.welcomeStranger)];
}

// --- Student invitation ------------------------------------------------------------------------

interface InviteRow {
  student_id: string;
  teacher_id: string;
  expires_at: Date;
  used_at: Date | null;
  telegram_id: string | null;
  active: boolean;
  archived_at: Date | null;
  ui: string | null;
}

async function invite(sql: Sql, token: string, lock: boolean): Promise<InviteRow | undefined> {
  const { rows } = await sql.query<InviteRow>(
    `SELECT i.student_id, s.teacher_id, i.expires_at, i.used_at, s.telegram_id, s.active, s.archived_at, s.settings->>'ui' AS ui
       FROM learning.invitations i JOIN learning.students s ON s.id = i.student_id
      WHERE i.token_hash = $1${lock ? ' FOR UPDATE OF i, s' : ''}`,
    [hashToken(token)],
  );
  return rows[0];
}

/** What stops this account from using the invite, or null when it can be used. */
function inviteProblem(row: InviteRow | undefined, from: TgUser, w: Who, now: Date): keyof ReturnType<typeof texts> | null {
  if (!row) return 'inviteInvalid';
  if (row.telegram_id !== null && row.telegram_id === String(from.id)) return 'inviteAlready';
  if (row.used_at || row.telegram_id !== null) return 'inviteUsed';
  if (row.expires_at <= now) return 'inviteInvalid';
  if (!row.active || row.archived_at) return 'inviteInactive';
  if (w.teacher) return 'inviteTeacherAccount';
  if (w.student) return 'inviteOtherProfile';
  return null;
}

/** Step 1: /start <token> shows a confirmation without any data about the child. */
async function previewInvite(sql: Sql, m: TgMessage, token: string, w: Who, now: Date, appUrl: string): Promise<BotCall[]> {
  const row = await invite(sql, token, false);
  const locale = row ? botLocale(row.ui ?? m.from?.language_code) : w.locale;
  const t = texts(locale);
  const problem = inviteProblem(row, m.from!, w, now);
  if (problem === 'inviteAlready') return [say(m.chat.id, t.inviteAlready, openButton(locale, appUrl))];
  if (problem) return [say(m.chat.id, t[problem] as string)];
  return [say(m.chat.id, t.inviteConfirm, { inline_keyboard: [[{ text: t.inviteButton, callback_data: `i:${token}` }]] })];
}

/** Step 2: the button. Under lock: check the token, bind this Telegram ID, consume the token. */
async function acceptInvite(sql: Sql, cb: TgCallback, token: string, now: Date, appUrl: string): Promise<BotCall[]> {
  const w = await who(sql, cb.from);
  const row = await invite(sql, token, true);
  const locale = row ? botLocale(row.ui ?? cb.from.language_code) : w.locale;
  const t = texts(locale);
  const problem = inviteProblem(row, cb.from, w, now);
  const answer: BotCall = { method: 'answerCallbackQuery', params: { callback_query_id: cb.id } };
  const edit = (text: string, markup?: unknown): BotCall[] =>
    cb.message
      ? [answer, { method: 'editMessageText', params: { chat_id: cb.message.chat.id, message_id: cb.message.message_id, text, ...(markup ? { reply_markup: markup } : {}) } }]
      : [{ method: 'answerCallbackQuery', params: { callback_query_id: cb.id, text, show_alert: true } }];
  if (problem === 'inviteAlready') return edit(t.inviteAlready, openButton(locale, appUrl));
  if (problem) return edit(t[problem] as string);

  await sql.query('UPDATE learning.students SET telegram_id = $2, status_changed_at = $3, linked_at = $3 WHERE id = $1', [row!.student_id, cb.from.id, now]);
  // The teacher learns at once that the invite worked (sent after commit; skipped if their Telegram is not linked).
  await enqueue(sql, { teacherId: row!.teacher_id }, `student_linked/${row!.student_id}/${now.getTime()}`, { kind: 'student_linked', studentId: row!.student_id }, now);
  await sql.query('UPDATE learning.invitations SET used_at = $2 WHERE token_hash = $1', [hashToken(token), now]);
  await sql.query('DELETE FROM learning.invitations WHERE student_id = $1 AND used_at IS NULL', [row!.student_id]);
  return edit(t.inviteDone, openButton(locale, appUrl));
}

// --- Teacher sign-in with Telegram ----------------------------------------------------------------

/** /start tlg_<token> from the site's «Войти через Telegram»: ask before opening the cabinet. */
async function previewLogin(sql: Sql, m: TgMessage, token: string, w: Who, now: Date): Promise<BotCall[]> {
  const t = texts(w.locale);
  if (!(await pendingLogin(sql, token, now))) return [say(m.chat.id, t.loginInvalid)];
  if (w.student && !w.teacher) return [say(m.chat.id, t.loginStudent)];
  if (!w.teacher && !(await signupOpen(sql))) return [say(m.chat.id, t.loginClosed)];
  return [say(m.chat.id, t.loginConfirm, { inline_keyboard: [[{ text: t.loginButton, callback_data: `tl:${token}` }]] })];
}

async function acceptLogin(sql: Sql, cb: TgCallback, token: string, now: Date): Promise<BotCall[]> {
  const w = await who(sql, cb.from);
  const t = texts(w.locale);
  const answer: BotCall = { method: 'answerCallbackQuery', params: { callback_query_id: cb.id } };
  const edit = (text: string): BotCall[] =>
    cb.message ? [answer, { method: 'editMessageText', params: { chat_id: cb.message.chat.id, message_id: cb.message.message_id, text } }] : [{ ...answer, params: { ...answer.params, text, show_alert: true } }];
  if (w.student && !w.teacher) return edit(t.loginStudent);
  const result = await confirmLogin(sql, token, cb.from, w.locale, now);
  if (result === 'invalid') return edit(t.loginInvalid);
  if (result === 'closed') return edit(t.loginClosed);
  return edit(result.created ? t.loginCreated : t.loginDone);
}

// --- Teacher ------------------------------------------------------------------------------------

async function linkTeacher(sql: Sql, m: TgMessage, token: string, w: Who, now: Date): Promise<BotCall[]> {
  const { rows } = await sql.query<{ teacher_id: string; expires_at: Date; used_at: Date | null }>(
    'SELECT teacher_id, expires_at, used_at FROM learning.teacher_links WHERE token_hash = $1 FOR UPDATE',
    [hashToken(token)],
  );
  const link = rows[0];
  const locale = botLocale(m.from!.language_code);
  const t = texts(locale);
  if (!link || link.used_at || link.expires_at <= now) return [say(m.chat.id, t.teacherLinkInvalid)];
  if (w.student) return [say(m.chat.id, t.teacherLinkStudent)];
  if (w.teacher && w.teacher.id !== link.teacher_id) return [say(m.chat.id, t.teacherLinkTaken)];
  // A teacher re-linking from a new account frees the old one.
  await sql.query('UPDATE learning.teachers SET telegram_id = $2, bot_locale = $3 WHERE id = $1', [link.teacher_id, m.from!.id, locale]);
  await sql.query('UPDATE learning.teacher_links SET used_at = $2 WHERE token_hash = $1', [hashToken(token), now]);
  await sql.query('DELETE FROM learning.teacher_links WHERE teacher_id = $1 AND used_at IS NULL', [link.teacher_id]);
  return [say(m.chat.id, t.teacherLinked)];
}

/** Step 1 of an answer from Telegram: the "Answer" button bound to one thread. */
async function startReply(sql: Sql, cb: TgCallback, threadId: string, now: Date): Promise<BotCall[]> {
  const w = await who(sql, cb.from);
  const t = texts(w.locale);
  const gone: BotCall[] = [{ method: 'answerCallbackQuery', params: { callback_query_id: cb.id, text: t.replyGone, show_alert: true } }];
  // The recipient is checked: only the teacher of this student can answer, from the linked account.
  if (!w.teacher || !UUID.test(threadId)) return gone;
  let thread;
  try {
    thread = await teacherThread(sql, w.teacher.id, threadId);
  } catch (e) {
    if (isApiError(e)) return gone;
    throw e;
  }
  await sql.query(
    `INSERT INTO learning.bot_replies(telegram_id, teacher_id, thread_id, expires_at) VALUES ($1, $2, $3, $4)
     ON CONFLICT (telegram_id) DO UPDATE SET teacher_id = EXCLUDED.teacher_id, thread_id = EXCLUDED.thread_id, expires_at = EXCLUDED.expires_at`,
    [cb.from.id, w.teacher.id, thread.id, new Date(now.getTime() + REPLY_WINDOW_MS)],
  );
  const chatId = cb.message?.chat.id ?? cb.from.id;
  return [
    { method: 'answerCallbackQuery', params: { callback_query_id: cb.id } },
    say(chatId, t.replyPrompt(thread.firstName), { force_reply: true, input_field_placeholder: t.replyButton }),
  ];
}

/** Step 2: the teacher's next text goes to the chosen thread. */
async function teacherMessage(sql: Sql, m: TgMessage, teacher: { id: string; locale: BotLocale }, now: Date): Promise<BotCall[]> {
  const t = texts(teacher.locale);
  const { rows } = await sql.query<{ thread_id: string }>(
    'SELECT thread_id FROM learning.bot_replies WHERE telegram_id = $1 AND teacher_id = $2 AND expires_at > $3 FOR UPDATE',
    [m.from!.id, teacher.id, now],
  );
  const pending = rows[0];
  if (!pending) return [say(m.chat.id, t.replyNoPending)];
  if (!m.text?.trim() || m.text.trim().startsWith('/')) return [say(m.chat.id, t.replyTextOnly)];
  try {
    await teacherReply(sql, teacher.id, pending.thread_id, { text: m.text, fileIds: [] }, now);
  } catch (e) {
    if (!isApiError(e)) throw e;
    return [say(m.chat.id, e.status === 404 ? t.replyGone : t.replyTextOnly)];
  }
  await sql.query('DELETE FROM learning.bot_replies WHERE telegram_id = $1', [m.from!.id]);
  return [say(m.chat.id, t.replySent)];
}

// --- Payer (parent) ------------------------------------------------------------------------------

/** A parent's account must be their own: not a student's or a teacher's (no debts in a child's chat). */
async function payerProblem(sql: Sql, token: string, from: TgUser, w: Who, now: Date, lock: boolean): Promise<'payerInvalid' | 'payerTaken' | 'payerAlready' | null> {
  const link = await payerLink(sql, token, lock);
  if (!link || link.used_at || link.expires_at <= now) return link?.telegram_id === String(from.id) ? 'payerAlready' : 'payerInvalid';
  if (w.student || w.teacher) return 'payerTaken';
  if (link.telegram_id === String(from.id)) return 'payerAlready';
  return null;
}

async function previewPayer(sql: Sql, m: TgMessage, token: string, w: Who, now: Date): Promise<BotCall[]> {
  const link = await payerLink(sql, token, false);
  const t = texts(link ? botLocale(link.locale) : w.locale);
  const problem = await payerProblem(sql, token, m.from!, w, now, false);
  if (problem === 'payerAlready') return [say(m.chat.id, t.payerDone)];
  if (problem) return [say(m.chat.id, t[problem])];
  return [say(m.chat.id, t.payerConfirm, { inline_keyboard: [[{ text: t.payerButton, callback_data: `l:${token}` }]] })];
}

async function acceptPayer(sql: Sql, cb: TgCallback, token: string, now: Date): Promise<BotCall[]> {
  const w = await who(sql, cb.from);
  const link = await payerLink(sql, token, true);
  const t = texts(link ? botLocale(link.locale) : w.locale);
  const problem = await payerProblem(sql, token, cb.from, w, now, true);
  const answer: BotCall = { method: 'answerCallbackQuery', params: { callback_query_id: cb.id } };
  const edit = (text: string): BotCall[] =>
    cb.message ? [answer, { method: 'editMessageText', params: { chat_id: cb.message.chat.id, message_id: cb.message.message_id, text } }] : [{ ...answer, params: { ...answer.params, text, show_alert: true } }];
  if (problem === 'payerAlready') return edit(t.payerDone);
  if (problem) return edit(t[problem]);
  // One Telegram account pays for one cabinet's family at a time: a new link moves it.
  await sql.query('UPDATE learning.payers SET telegram_id = NULL WHERE telegram_id = $1', [cb.from.id]);
  await bindPayer(sql, token, cb.from.id, now);
  return edit(t.payerDone);
}

/** «Я оплатил»: a claim for the teacher; it does not confirm the money. */
async function paidPressed(sql: Sql, cb: TgCallback, requestId: string, now: Date): Promise<BotCall[]> {
  const result = await claimFromTelegram(sql, cb.from.id, requestId, now);
  const { rows } = await sql.query<{ locale: string }>(
    `SELECT p.locale FROM learning.payment_requests r JOIN learning.payers p ON p.id = r.payer_id WHERE r.id::text = $1`,
    [requestId],
  );
  const t = texts(botLocale(rows[0]?.locale ?? cb.from.language_code));
  const text = result === 'created' ? t.claimThanks : result === 'again' ? t.claimAgain : result === 'paid' ? t.claimPaid : t.claimInvalid;
  const calls: BotCall[] = [{ method: 'answerCallbackQuery', params: { callback_query_id: cb.id, text } }];
  if (cb.message && (result === 'created' || result === 'again' || result === 'paid')) {
    calls.push({ method: 'editMessageReplyMarkup', params: { chat_id: cb.message.chat.id, message_id: cb.message.message_id, reply_markup: { inline_keyboard: [] } } });
    calls.push(say(cb.message.chat.id, text));
  }
  return calls;
}

async function onCallback(sql: Sql, cb: TgCallback, now: Date, appUrl: string): Promise<BotCall[]> {
  if (cb.from.is_bot || (cb.message?.chat.type && cb.message.chat.type !== 'private')) return [];
  const data = cb.data ?? '';
  if (data.startsWith('i:') && INVITE.test(data.slice(2))) return acceptInvite(sql, cb, data.slice(2), now, appUrl);
  if (data.startsWith('r:')) return startReply(sql, cb, data.slice(2), now);
  if (data.startsWith('l:') && INVITE.test(data.slice(2))) return acceptPayer(sql, cb, data.slice(2), now);
  if (data.startsWith('tl:') && INVITE.test(data.slice(3))) return acceptLogin(sql, cb, data.slice(3), now);
  if (data.startsWith('pc:')) return paidPressed(sql, cb, data.slice(3), now);
  return [{ method: 'answerCallbackQuery', params: { callback_query_id: cb.id } }];
}
