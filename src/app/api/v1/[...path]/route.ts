import { NextResponse, type NextRequest } from 'next/server';
import { isApiError, newId } from '@/client/errors';
import { routes, type OperationId } from '@/client/generated/routes';
import { currentTeacher } from '@/server/auth';
import { hasDatabase, tx } from '@/server/db';
import { idempotent } from '@/server/idempotency';
import { ensureTeacher } from '@/server/services/teachers';
import { teacherHandlers, UNCACHED } from '@/server/teacher-handlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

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

function error(status: number, code: string, message: string, requestId = newId()) {
  return NextResponse.json({ code, message, requestId }, { status, headers: { 'Cache-Control': 'no-store' } });
}

async function handle(request: NextRequest, segments: string[]): Promise<NextResponse> {
  const method = request.method;
  const found = match(method, '/' + segments.join('/'));
  if (found === null) return error(404, 'NOT_FOUND', 'Unknown endpoint');
  if (found === 'method') return error(405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
  const { op } = found;

  if (routes[op].role !== 'teacher') {
    return error(501, 'NOT_AVAILABLE', 'The student API is served by the demo until the Telegram bot is connected (stage T2)');
  }
  const handler = teacherHandlers[op];
  if (!handler) return error(501, 'NOT_AVAILABLE', 'This section arrives in a later stage');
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
  if (method !== 'GET' && !key) return error(422, 'VALIDATION', 'Idempotency-Key header is required');

  try {
    const teacher = await currentTeacher();
    const now = new Date();
    const result = await tx(async (sql) => {
      await ensureTeacher(sql, teacher);
      const context = {
        sql,
        teacherId: teacher.id,
        now,
        path: found.path,
        query: Object.fromEntries(request.nextUrl.searchParams),
        body,
        botUsername: process.env.BOT_USERNAME || process.env.NEXT_PUBLIC_BOT_USERNAME || 'MyLumyBot',
      };
      if (method === 'GET') return handler(context);
      return idempotent(sql, `teacher:${teacher.id}`, key!, { method, path: request.nextUrl.pathname, body }, now, () => handler(context), !UNCACHED.has(op));
    });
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
