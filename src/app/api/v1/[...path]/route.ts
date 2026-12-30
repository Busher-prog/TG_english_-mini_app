import { after, NextResponse, type NextRequest } from 'next/server';
import { isApiError, newId } from '@/client/errors';
import { routes, type OperationId } from '@/client/generated/routes';
import { currentTeacher } from '@/server/auth';
import { getPool, hasDatabase, tx } from '@/server/db';
import { idempotent } from '@/server/idempotency';
import { deliverDue } from '@/server/outbox';
import { authenticate, login } from '@/server/services/student-app';
import { ensureTeacher } from '@/server/services/teachers';
import { studentHandlers } from '@/server/student-handlers';
import { ownerHandlers, teacherHandlers, UNCACHED } from '@/server/teacher-handlers';
import { isOwner } from '@/server/services/owner';
import { getProvider } from '@/server/ai/provider';
import { runDrafts } from '@/server/services/ai-drafts';
import { botToken, botUsername, getBot } from '@/server/telegram/api';
import { appUrl } from '@/server/telegram/setup';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// An AI lesson runs after the response, within this request's time (the provider call can take a minute).
export const maxDuration = 300;

interface Match {
  op: OperationId;
  path: Record<string, string>;
}

const table = (Object.entries(routes) as [OperationId, (typeof routes)[OperationId]][]).map(([op, r]) => {
  const names: string[] = [];
  const re = new RegExp(`^${r.path.replace(/\{(\w+)\}/g, (_, n: string) => (names.push(n), '([^/]+)'))}$`);
  return { op, method: r.method as string, role: r.role as string, re, names };
});

function match(method: string, pathname: string): Match | 'method' | null {
  let pathOnly = false;
  for (const r of table) {
    const m = r.re.exec(pathname);
    if (!m) continue;
    if (r.method !== method) {
      pathOnly = true;
      continue;
    }
    return { op: r.op, path: Object.fromEntries(r.names.map((n, i) => [n, decodeURIComponent(m[i + 1]!)])) };
  }
  return pathOnly ? 'method' : null;
}

/** Writes that queue a Telegram notification. */
const NOTIFYING: ReadonlySet<OperationId> = new Set([
  'post_threads',
  'post_threads_id_messages',
  'post_teacher_threads_id_messages',
  'post_teacher_decks_id_assign',
  'post_teacher_students_id_minitest',
  'post_teacher_lessons_id_publish',
  'post_teacher_works',
  'post_teacher_payers_id_remind',
  'post_teacher_payers_id_confirm',
  'post_teacher_messages_scheduled',
  'put_teacher_messages_scheduled_id',
  'post_teacher_payment_claims_id_resolve',
  'post_teacher_reminders_test',
  'post_teacher_assignments',
  'put_teacher_submissions_id_review',
  'post_assignments_id_submissions',
]);

/** Writes that queue an AI lesson. */
const AI_STARTING: ReadonlySet<OperationId> = new Set(['post_teacher_ai_drafts', 'post_teacher_ai_drafts_id_retry']);

/** POST only because of a large body: they write nothing, so no Idempotency-Key. */
const READS: ReadonlySet<OperationId> = new Set(['post_teacher_decks_id_preview', 'post_teacher_reminders_preview', 'post_teacher_messages_preview']);

/** Writes that are safe to repeat on their own, so they need no Idempotency-Key. */
const REPEATABLE: ReadonlySet<OperationId> = new Set(['post_assignments_id_open']);

function error(status: number, code: string, message: string, requestId = newId()) {
  return NextResponse.json({ code, message, requestId }, { status, headers: { 'Cache-Control': 'no-store' } });
}

async function handle(request: NextRequest, segments: string[]): Promise<NextResponse> {
  const method = request.method;
  const found = match(method, '/' + segments.join('/'));
  if (found === null) return error(404, 'NOT_FOUND', 'Unknown endpoint');
  if (found === 'method') return error(405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
  const { op } = found;

  // Files serve both: the Mini App signs requests with a bearer token, the cabinet with its session cookie.
  const declared = routes[op].role as string;
  const role = declared === 'both' ? (request.headers.get('Authorization') ? 'student' : 'teacher') : declared;
  const handler = role === 'teacher' ? teacherHandlers[op] : role === 'owner' ? ownerHandlers[op] : op === 'post_auth_telegram' ? undefined : studentHandlers[op];
  if (!handler && op !== 'post_auth_telegram') return error(501, 'NOT_AVAILABLE', 'This section arrives in a later stage');
  if (!hasDatabase()) return error(503, 'NO_DATABASE', 'The database is not configured on this server');

  let body: unknown;
  if (method !== 'GET' && method !== 'DELETE') {
    // Some actions (invite) carry no body at all: that is not an error.
    const text = await request.text();
    try {
      body = text.trim() === '' ? undefined : JSON.parse(text);
    } catch {
      return error(400, 'BAD_JSON', 'Request body must be JSON');
    }
  }
  const key = request.headers.get('Idempotency-Key');
  const reads = method === 'GET' || READS.has(op) || REPEATABLE.has(op);
  if (!reads && !key && op !== 'post_auth_telegram') return error(422, 'VALIDATION', 'Idempotency-Key header is required');

  const query = Object.fromEntries(request.nextUrl.searchParams);
  const origin = request.nextUrl.origin;
  try {
    const now = new Date();
    let result: unknown;
    if (op === 'post_auth_telegram') {
      result = await tx((sql) => login(sql, body as never, botToken(), now));
    } else if (role === 'teacher' || role === 'owner') {
      const teacher = await currentTeacher();
      const owner = isOwner(teacher.email);
      // The owner’s page is closed to everyone else; it does not even confirm it exists.
      if (role === 'owner' && !owner) return error(404, 'NOT_FOUND', 'Unknown endpoint');
      result = await tx(async (sql) => {
        // A Telegram teacher's row was made at sign-up; an e-mail teacher's on the first request.
        if (teacher.email) await ensureTeacher(sql, teacher);
        const versionHeader = request.headers.get('X-Version');
        const version = versionHeader !== null && /^\d+$/.test(versionHeader) ? Number(versionHeader) : undefined;
        const context = { sql, teacherId: teacher.id, email: teacher.email, owner, now, path: found.path, query, body, botUsername: botUsername(), origin, bot: getBot(), version, ...(key ? { key } : {}) };
        const run = (role === 'owner' ? ownerHandlers : teacherHandlers)[op]!;
        if (reads) return run(context);
        return idempotent(sql, `teacher:${teacher.id}`, key!, { method, path: request.nextUrl.pathname, body }, now, () => run(context), !UNCACHED.has(op));
      });
    } else {
      const authorization = request.headers.get('Authorization');
      result = await tx(async (sql) => {
        const student = await authenticate(sql, authorization, now);
        const context = { sql, student, now, path: found.path, query, body };
        if (reads) return studentHandlers[op]!(context);
        return idempotent(sql, `student:${student.id}`, key!, { method, path: request.nextUrl.pathname, body }, now, () => studentHandlers[op]!(context), !UNCACHED.has(op));
      });
    }
    // Notifications written by this request go out right after the response (TECH_SPEC: после commit).
    // An AI lesson is processed after the response; the cabinet polls the draft for its status.
    if (AI_STARTING.has(op)) after(() => runDrafts(getPool(), getProvider()).then(() => undefined, (e) => console.error('ai drafts failed', e instanceof Error ? e.message : e)));
    if (NOTIFYING.has(op)) after(() => deliverDue(getPool(), getBot(), new Date(), appUrl(origin)).catch((e) => console.error('outbox delivery failed', e instanceof Error ? e.message : e)));
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    if (isApiError(e)) return error(e.status, e.code, e.message, e.requestId);
    const requestId = newId();
    // Log the failure without request bodies (they may hold children's data).
    console.error(`api ${method} ${op} failed`, requestId, e instanceof Error ? e.message : e);
    return error(500, 'INTERNAL', 'Something went wrong. Try again.', requestId);
  }
}

type Params = { params: Promise<{ path: string[] }> };

export async function GET(request: NextRequest, { params }: Params) {
  return handle(request, (await params).path);
}
export async function POST(request: NextRequest, { params }: Params) {
  return handle(request, (await params).path);
}
export async function PUT(request: NextRequest, { params }: Params) {
  return handle(request, (await params).path);
}
export async function DELETE(request: NextRequest, { params }: Params) {
  return handle(request, (await params).path);
}
