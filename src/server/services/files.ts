import type { FileInput } from '@/client/types';
import type { Sql } from '../db';
import { fail } from '../errors';
import { getStore, type StoredFile } from '../storage';
import { UUID } from './students';

/**
 * Attachments (TECH_SPEC «Файлы»). A file belongs to whoever uploaded it: the teacher attaches
 * their own uploads to lessons, assignments and answers; a student attaches their own uploads to
 * submissions and questions. A student can open a teacher's file only through something addressed
 * to them: a published lesson, an open assignment or a message in their thread.
 */

export type Actor = { role: 'teacher'; teacherId: string } | { role: 'student'; studentId: string; teacherId: string };

/** Declared type → what the first bytes must look like. */
export const FILE_TYPES: Record<string, 'pdf' | 'jpeg' | 'png' | 'webp' | 'ogg' | 'mp3' | 'webm' | 'mp4'> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpeg',
  'image/png': 'png',
  'image/webp': 'webp',
  'audio/ogg': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/webm': 'webm',
  'audio/mp4': 'mp4',
  'audio/x-m4a': 'mp4',
};
export const MAX_ATTACHMENTS = 10;
const PENDING_MS = 24 * 3_600_000;

const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.slice(from, to));

/** The real type of a file from its first bytes, or null for anything else. */
export function sniff(b: Uint8Array): (typeof FILE_TYPES)[string] | null {
  if (ascii(b, 0, 4) === '%PDF') return 'pdf';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b[0] === 0x89 && ascii(b, 1, 4) === 'PNG') return 'png';
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP') return 'webp';
  if (ascii(b, 0, 4) === 'OggS') return 'ogg';
  if (ascii(b, 0, 3) === 'ID3' || (b[0] === 0xff && ((b[1] ?? 0) & 0xe0) === 0xe0)) return 'mp3';
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'webm';
  if (ascii(b, 4, 8) === 'ftyp') return 'mp4';
  return null;
}

/** "audio/webm;codecs=opus" → "audio/webm". */
export const baseMime = (mime: unknown) => (typeof mime === 'string' ? mime.split(';')[0]!.trim().toLowerCase() : '');

interface FileRow {
  id: string;
  object_key: string;
  mime: string;
  name: string;
  bytes: string;
  ready: boolean;
}

const stored = (r: FileRow): StoredFile => ({ id: r.id, key: r.object_key, mime: r.mime, name: r.name });

export async function createUpload(sql: Sql, actor: Actor, body: Partial<FileInput> | undefined, now: Date) {
  if (!body || typeof body !== 'object') throw fail(400, 'BAD_JSON', 'Body is required');
  const store = getStore();
  const mime = baseMime(body.mime);
  if (!FILE_TYPES[mime]) throw fail(422, 'FILE_TYPE', 'Allowed: PDF, JPEG, PNG, WebP, OGG, MP3, WebM and M4A audio');
  const bytes = Number(body.bytes);
  if (!Number.isInteger(bytes) || bytes <= 0) throw fail(422, 'FILE_SIZE', 'The file is empty');
  if (bytes > store.maxBytes) throw fail(422, 'FILE_SIZE', `Maximum file size is ${Math.floor(store.maxBytes / 1024 / 1024)} MB`);
  const name = String(body.name ?? '').split(/[\\/]/).pop()!.trim().slice(0, 200) || 'file';
  const studentId = actor.role === 'student' ? actor.studentId : null;
  const { rows } = await sql.query<{ id: string }>(
    `INSERT INTO learning.files(teacher_id, student_id, object_key, mime, bytes, name, uploader, created_at)
     VALUES ($1, $2, 'pending/' || gen_random_uuid(), $3, $4, $5, $6, $7) RETURNING id`,
    [actor.teacherId, studentId, mime, bytes, name, actor.role, now],
  );
  const id = rows[0]!.id;
  const key = `${actor.teacherId}/${id}`;
  await sql.query('UPDATE learning.files SET object_key = $2 WHERE id = $1', [id, key]);
  const link = await store.uploadUrl(sql, { id, key, mime, name }, now);
  return { id, putUrl: link.url, expiresAt: link.expiresAt.toISOString() };
}

/** Checks what arrived (size and real type) and makes the file usable. */
export async function completeUpload(sql: Sql, actor: Actor, id: unknown): Promise<{ ok: true }> {
  if (typeof id !== 'string' || !UUID.test(id)) throw fail(404, 'NOT_FOUND', 'File not found');
  const { rows } = await sql.query<FileRow>(
    `SELECT id, object_key, mime, name, bytes, ready FROM learning.files
      WHERE id = $1 AND teacher_id = $2 AND uploader = $3 AND ($4::uuid IS NULL OR student_id = $4) FOR UPDATE`,
    [id, actor.teacherId, actor.role, actor.role === 'student' ? actor.studentId : null],
  );
  const f = rows[0];
  if (!f) throw fail(404, 'NOT_FOUND', 'File not found');
  if (f.ready) return { ok: true };
  const store = getStore();
  const found = await store.inspect(sql, stored(f));
  if (!found) throw fail(422, 'UPLOAD_MISSING', 'The file has not been uploaded yet');
  if (found.size !== Number(f.bytes)) throw fail(422, 'UPLOAD_MISMATCH', 'The uploaded file does not match. Upload it again.');
  if (sniff(found.head) !== FILE_TYPES[f.mime]) {
    await store.remove(sql, [stored(f)]);
    throw fail(422, 'FILE_TYPE', 'The file content does not match its type');
  }
  await sql.query('UPDATE learning.files SET ready = true WHERE id = $1', [f.id]);
  return { ok: true };
}

/** Where a student may see a teacher's file: their lesson, open assignment or thread. */
const STUDENT_CAN_SEE = `(
  (f.uploader = 'student' AND f.student_id = $2)
  OR EXISTS (SELECT 1 FROM learning.recipients r JOIN learning.lessons l ON l.id = r.lesson_id
              WHERE r.student_id = $2 AND l.published->'fileIds' ? f.id::text)
  OR EXISTS (SELECT 1 FROM learning.assignments a
              WHERE a.student_id = $2 AND a.revoked_at IS NULL AND (a.opens_at IS NULL OR a.opens_at <= $3) AND a.content->'fileIds' ? f.id::text)
  OR EXISTS (SELECT 1 FROM learning.messages m JOIN learning.threads th ON th.id = m.thread_id
              WHERE th.student_id = $2 AND m.payload->'fileIds' ? f.id::text))`;

export async function fileUrl(sql: Sql, actor: Actor, id: unknown, now: Date) {
  if (typeof id !== 'string' || !UUID.test(id)) throw fail(404, 'NOT_FOUND', 'File not found');
  const { rows } =
    actor.role === 'teacher'
      ? await sql.query<FileRow>('SELECT id, object_key, mime, name, bytes, ready FROM learning.files f WHERE f.id = $1 AND f.teacher_id = $2 AND f.ready', [id, actor.teacherId])
      : await sql.query<FileRow>(`SELECT id, object_key, mime, name, bytes, ready FROM learning.files f WHERE f.id = $1 AND f.ready AND f.teacher_id = $4 AND ${STUDENT_CAN_SEE}`, [
          id,
          actor.studentId,
          now,
          actor.teacherId,
        ]);
  const f = rows[0];
  if (!f) throw fail(404, 'NOT_FOUND', 'File not found');
  const link = await getStore().downloadUrl(sql, stored(f), now);
  return { url: link.url, expiresAt: link.expiresAt.toISOString(), name: f.name, mime: f.mime };
}

/**
 * Validates fileIds the actor attaches: their own finished uploads only, at most MAX_ATTACHMENTS.
 * Returns the ids without duplicates, in the given order.
 */
export async function checkAttachments(sql: Sql, actor: Actor, ids: unknown): Promise<string[]> {
  if (ids === undefined) return [];
  if (!Array.isArray(ids)) throw fail(422, 'VALIDATION', 'fileIds must be an array');
  const unique = [...new Set(ids)];
  if (unique.length > MAX_ATTACHMENTS) throw fail(422, 'VALIDATION', `At most ${MAX_ATTACHMENTS} files`);
  if (unique.some((x) => typeof x !== 'string' || !UUID.test(x))) throw fail(404, 'NOT_FOUND', 'File not found');
  if (!unique.length) return [];
  const { rows } = await sql.query<{ id: string; ready: boolean }>(
    `SELECT id, ready FROM learning.files WHERE id = ANY($1::uuid[]) AND teacher_id = $2 AND uploader = $3 AND ($4::uuid IS NULL OR student_id = $4)`,
    [unique, actor.teacherId, actor.role, actor.role === 'student' ? actor.studentId : null],
  );
  if (rows.length !== unique.length) throw fail(404, 'NOT_FOUND', 'File not found');
  if (rows.some((r) => !r.ready)) throw fail(422, 'FILE_NOT_READY', 'File upload is not complete');
  return unique as string[];
}

/** Kinds of the given files (for "an audio assignment needs a recording"). */
export async function mimesOf(sql: Sql, ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  const { rows } = await sql.query<{ mime: string }>('SELECT mime FROM learning.files WHERE id = ANY($1::uuid[])', [ids]);
  return rows.map((r) => r.mime);
}

/** Uploads never finished within a day, and expired links of the database store. */
export async function cleanupFiles(sql: Sql, now: Date): Promise<number> {
  await sql.query('DELETE FROM learning.file_tokens WHERE expires_at < $1', [now]);
  const { rows } = await sql.query<FileRow>(
    'DELETE FROM learning.files WHERE NOT ready AND created_at < $1 RETURNING id, object_key, mime, name, bytes, ready',
    [new Date(now.getTime() - PENDING_MS)],
  );
  if (rows.length) await getStore().remove(sql, rows.map(stored)).catch(() => undefined);
  return rows.length;
}
