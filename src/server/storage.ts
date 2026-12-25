import { createHash, randomBytes } from 'node:crypto';
import type { Sql } from './db';
import { fail } from './errors';

/**
 * Private file storage (TECH_SPEC «Файлы»). Production keeps bytes in a private Supabase Storage
 * bucket: the browser uploads straight to a signed URL and downloads through a 5-minute signed
 * link. Without SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (local runs, tests) the bytes go to
 * PostgreSQL (file_blobs) through /api/files/{id} with the same short-lived links.
 */

export interface StoredFile {
  id: string;
  key: string;
  mime: string;
  name: string;
}

export interface Store {
  readonly name: 'supabase' | 'database';
  /** Largest upload this store accepts. The database store goes through a serverless function (≈4.5 MB body limit). */
  readonly maxBytes: number;
  uploadUrl(sql: Sql, file: StoredFile, now: Date): Promise<{ url: string; expiresAt: Date }>;
  /** Size and the first bytes of an uploaded object, or null when nothing was uploaded. */
  inspect(sql: Sql, file: StoredFile): Promise<{ size: number; head: Uint8Array } | null>;
  downloadUrl(sql: Sql, file: StoredFile, now: Date): Promise<{ url: string; expiresAt: Date }>;
  remove(sql: Sql, files: StoredFile[]): Promise<void>;
}

export const LINK_MS = 5 * 60_000;
const MB = 1024 * 1024;

export const tokenHash = (token: string) => createHash('sha256').update(token).digest();

// --- PostgreSQL ------------------------------------------------------------------------------

async function token(sql: Sql, fileId: string, purpose: 'put' | 'get', now: Date): Promise<{ url: string; expiresAt: Date }> {
  const t = randomBytes(24).toString('base64url');
  const expiresAt = new Date(now.getTime() + LINK_MS);
  await sql.query('INSERT INTO learning.file_tokens(token_hash, file_id, purpose, expires_at) VALUES ($1, $2, $3, $4)', [tokenHash(t), fileId, purpose, expiresAt]);
  return { url: `/api/files/${fileId}?t=${t}`, expiresAt };
}

export const databaseStore: Store = {
  name: 'database',
  maxBytes: 4 * MB,
  uploadUrl: (sql, file, now) => token(sql, file.id, 'put', now),
  async inspect(sql, file) {
    const { rows } = await sql.query<{ size: number; head: Buffer }>('SELECT length(data)::int AS size, substring(data FROM 1 FOR 64) AS head FROM learning.file_blobs WHERE file_id = $1', [file.id]);
    return rows[0] ? { size: rows[0].size, head: new Uint8Array(rows[0].head) } : null;
  },
  downloadUrl: (sql, file, now) => token(sql, file.id, 'get', now),
  async remove(sql, files) {
    if (files.length) await sql.query('DELETE FROM learning.file_blobs WHERE file_id = ANY($1::uuid[])', [files.map((f) => f.id)]);
  },
};

/** Whether a link of the database store is valid for this file and purpose. */
export async function redeemToken(sql: Sql, fileId: string, t: string, purpose: 'put' | 'get', now: Date): Promise<boolean> {
  const { rowCount } = await sql.query('SELECT 1 FROM learning.file_tokens WHERE token_hash = $1 AND file_id = $2 AND purpose = $3 AND expires_at > $4', [tokenHash(t), fileId, purpose, now]);
  return (rowCount ?? 0) > 0;
}

// --- Supabase Storage ------------------------------------------------------------------------

type Fetch = typeof fetch;

export function supabaseStore(base: string, serviceKey: string, bucket: string, http: Fetch = fetch): Store {
  const api = `${base.replace(/\/+$/, '')}/storage/v1`;
  const headers = { Authorization: `Bearer ${serviceKey}`, apikey: serviceKey };
  const path = (key: string) => `${encodeURIComponent(bucket)}/${key.split('/').map(encodeURIComponent).join('/')}`;
  let bucketReady = false;

  async function request(url: string, init: RequestInit): Promise<Response> {
    let res: Response;
    try {
      res = await http(url, { ...init, headers: { ...headers, ...(init.headers as Record<string, string> | undefined) } });
    } catch {
      throw fail(503, 'STORAGE_UNAVAILABLE', 'File storage is unavailable. Try again later.');
    }
    return res;
  }

  async function ensureBucket(): Promise<void> {
    if (bucketReady) return;
    const res = await request(`${api}/bucket`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: bucket, name: bucket, public: false, file_size_limit: 10 * MB }),
    });
    // 400/409 "already exists" is the usual answer after the first upload.
    if (!res.ok && res.status !== 400 && res.status !== 409) throw fail(503, 'STORAGE_UNAVAILABLE', 'File storage is not set up');
    bucketReady = true;
  }

  return {
    name: 'supabase',
    maxBytes: 10 * MB,
    async uploadUrl(_sql, file, now) {
      await ensureBucket();
      const res = await request(`${api}/object/upload/sign/${path(file.key)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      if (!res.ok) throw fail(503, 'STORAGE_UNAVAILABLE', 'Could not prepare the upload');
      const { url } = (await res.json()) as { url?: string };
      if (!url) throw fail(503, 'STORAGE_UNAVAILABLE', 'Could not prepare the upload');
      // Supabase keeps signed upload links for two hours; the API reports five minutes like the database store.
      return { url: `${api}${url}`, expiresAt: new Date(now.getTime() + LINK_MS) };
    },
    async inspect(_sql, file) {
      const res = await request(`${api}/object/authenticated/${path(file.key)}`, { method: 'GET', headers: { Range: 'bytes=0-63' } });
      if (res.status === 400 || res.status === 404) return null;
      if (!res.ok) throw fail(503, 'STORAGE_UNAVAILABLE', 'File storage is unavailable. Try again later.');
      const head = new Uint8Array(await res.arrayBuffer());
      const total = /\/(\d+)$/.exec(res.headers.get('Content-Range') ?? '')?.[1];
      return { size: total ? Number(total) : head.length, head: head.slice(0, 64) };
    },
    async downloadUrl(_sql, file, now) {
      const res = await request(`${api}/object/sign/${path(file.key)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expiresIn: LINK_MS / 1000 }),
      });
      if (!res.ok) throw fail(503, 'STORAGE_UNAVAILABLE', 'File storage is unavailable. Try again later.');
      const body = (await res.json()) as { signedURL?: string; signedUrl?: string };
      const signed = body.signedURL ?? body.signedUrl;
      if (!signed) throw fail(503, 'STORAGE_UNAVAILABLE', 'File storage is unavailable. Try again later.');
      return { url: signed.startsWith('http') ? signed : `${api}${signed}`, expiresAt: new Date(now.getTime() + LINK_MS) };
    },
    async remove(_sql, files) {
      if (!files.length) return;
      await request(`${api}/object/${encodeURIComponent(bucket)}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefixes: files.map((f) => f.key) }),
      });
    },
  };
}

let cached: Store | null = null;

/** Supabase Storage when the server has its keys, otherwise PostgreSQL. */
export function getStore(): Store {
  if (cached) return cached;
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  cached = url && key ? supabaseStore(url, key, process.env.STORAGE_BUCKET || 'lumi-files') : databaseStore;
  return cached;
}

/** Tests swap the store. */
export function setStore(store: Store | null): void {
  cached = store;
}
