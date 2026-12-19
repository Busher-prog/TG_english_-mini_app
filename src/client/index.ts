import { createHttpTransport } from './http';
import { createTeacherHttpTransport } from './teacher-http';
import { createMockTransport, mockFiles } from './mock';
import type { ApiTransport, Payload } from './types';
import { newId } from './errors';
import { telegramInitData } from '@/lib/telegram';

export const API_MODE: 'mock' | 'http' = process.env.NEXT_PUBLIC_API_MODE === 'http' ? 'http' : 'mock';

let transport: ApiTransport | null = null;
let teacherTransport: ApiTransport | null = null;

/** The only entry point the UI uses. Switch implementations with NEXT_PUBLIC_API_MODE. */
export function api(): ApiTransport {
  transport ??=
    API_MODE === 'http'
      ? createHttpTransport({ baseUrl: process.env.NEXT_PUBLIC_API_BASE ?? '/api/v1', initData: telegramInitData })
      : createMockTransport();
  return transport;
}

export type TeacherMode = 'demo' | 'live';
let teacherMode: TeacherMode = 'demo';

/**
 * Chooses what teacherApi() talks to: the demo mock (/admin) or the real server (/teacher).
 * Each area sets its mode once when its layout mounts.
 */
export function setTeacherMode(mode: TeacherMode): void {
  if (mode !== teacherMode) teacherTransport = null;
  teacherMode = mode;
}

export function getTeacherMode(): TeacherMode {
  return teacherMode;
}

/** Teacher entry point: the demo mock answers as the teacher on /admin, the real server on /teacher. */
export function teacherApi(): ApiTransport {
  teacherTransport ??= teacherMode === 'live' ? createTeacherHttpTransport() : createMockTransport('teacher');
  return teacherTransport;
}

/** POST /files → PUT to the signed URL → POST /files/{id}/complete. */
export async function uploadFile(file: File, transport: ApiTransport = api()): Promise<string> {
  const upload = await transport.call('post_files', {
    body: { name: file.name, mime: file.type, bytes: file.size },
    idempotencyKey: newId(),
  });
  if (upload.putUrl.startsWith('mock-upload://')) {
    await mockFiles.put(upload.id, { blob: file, name: file.name });
  } else {
    const res = await fetch(upload.putUrl, { method: 'PUT', body: file, headers: { 'Content-Type': file.type } });
    if (!res.ok) throw new Error('Upload failed');
  }
  await transport.call('post_files_id_complete', { path: { id: upload.id }, idempotencyKey: newId() });
  return upload.id;
}

export interface ResolvedFile {
  url: string;
  mime: string;
  name: string;
}

/** GET /files/{id} and turn the short-lived URL into something an <img>/<a> can use. */
export async function resolveFile(id: string, transport: ApiTransport = api()): Promise<ResolvedFile> {
  const { url } = await transport.call('get_files_id', { path: { id } });
  if (url.startsWith('mock-file://')) {
    const stored = await mockFiles.get(id);
    if (!stored) throw new Error('File not found');
    return { url: URL.createObjectURL(stored.blob), mime: stored.blob.type, name: stored.name };
  }
  const head = await fetch(url, { method: 'HEAD' }).catch(() => null);
  return { url, mime: head?.headers.get('content-type') ?? '', name: 'file' };
}

/** Plays GET /words/{id}/audio. "speech:" URLs use the browser speech engine (free, offline). */
export async function playWordAudio(wordId: string, fallbackText: string): Promise<void> {
  let url = `speech:${encodeURIComponent(fallbackText)}`;
  try {
    url = (await api().call('get_words_id_audio', { path: { id: wordId } })).url;
  } catch {
    /* fall back to speech synthesis */
  }
  if (url.startsWith('speech:')) {
    speak(decodeURIComponent(url.slice('speech:'.length)));
    return;
  }
  await new Audio(url).play();
}

export function speak(text: string): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'en-GB';
  u.rate = 0.9;
  const voice = window.speechSynthesis.getVoices().find((v) => v.lang.startsWith('en-GB')) ?? window.speechSynthesis.getVoices().find((v) => v.lang.startsWith('en'));
  if (voice) u.voice = voice;
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(u);
}

export function payload(text: string, fileIds: string[]): Payload {
  const t = text.trim();
  return { ...(t ? { text: t } : {}), fileIds };
}

export { newId };
export { ApiError, isApiError } from './errors';
export type * from './types';
