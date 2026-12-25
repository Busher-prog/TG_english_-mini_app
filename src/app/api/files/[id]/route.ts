import { NextResponse, type NextRequest } from 'next/server';
import { getPool, hasDatabase, tx } from '@/server/db';
import { UUID } from '@/server/services/students';
import { databaseStore, getStore, redeemToken, tokenHash } from '@/server/storage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Upload and download links of the database file store (used when the server has no Supabase
 * Storage keys). Both need a short-lived token from POST /files or GET /files/{id}.
 */

type Params = { params: Promise<{ id: string }> };

function deny(status = 404) {
  return NextResponse.json({ code: 'NOT_FOUND', message: 'File not found' }, { status, headers: { 'Cache-Control': 'no-store' } });
}

async function guard(request: NextRequest, params: Params['params']) {
  if (getStore() !== databaseStore || !hasDatabase()) return null;
  const { id } = await params;
  const t = request.nextUrl.searchParams.get('t') ?? '';
  if (!UUID.test(id) || !t) return null;
  return { id, t };
}

export async function PUT(request: NextRequest, { params }: Params) {
  const g = await guard(request, params);
  if (!g) return deny();
  const now = new Date();
  const data = Buffer.from(await request.arrayBuffer());
  const ok = await tx(async (sql) => {
    if (!(await redeemToken(sql, g.id, g.t, 'put', now))) return false;
    const { rows } = await sql.query<{ bytes: string }>('SELECT bytes FROM learning.files WHERE id = $1 AND NOT ready FOR UPDATE', [g.id]);
    if (!rows[0] || data.length !== Number(rows[0].bytes) || data.length > databaseStore.maxBytes) return false;
    await sql.query('INSERT INTO learning.file_blobs(file_id, data) VALUES ($1, $2) ON CONFLICT (file_id) DO UPDATE SET data = EXCLUDED.data', [g.id, data]);
    return true;
  });
  return ok ? NextResponse.json({ ok: true }) : deny(403);
}

export async function GET(request: NextRequest, { params }: Params) {
  const g = await guard(request, params);
  if (!g) return deny();
  const now = new Date();
  const pool = getPool();
  const { rows } = await pool.query<{ data: Buffer; mime: string; name: string }>(
    `SELECT b.data, f.mime, f.name FROM learning.file_tokens t
       JOIN learning.files f ON f.id = t.file_id AND f.ready
       JOIN learning.file_blobs b ON b.file_id = f.id
      WHERE t.token_hash = $1 AND t.file_id = $2 AND t.purpose = 'get' AND t.expires_at > $3`,
    [tokenHash(g.t), g.id, now],
  );
  const f = rows[0];
  if (!f) return deny();
  return new NextResponse(new Uint8Array(f.data), {
    headers: {
      'Content-Type': f.mime,
      'Content-Length': String(f.data.length),
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(f.name)}`,
      'Cache-Control': 'private, max-age=300',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export async function HEAD(request: NextRequest, ctx: Params) {
  const res = await GET(request, ctx);
  return new NextResponse(null, { status: res.status, headers: res.headers });
}
