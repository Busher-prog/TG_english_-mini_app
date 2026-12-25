import { createHttpTransport } from './http';
import { createTeacherHttpTransport } from './teacher-http';
import { createMockTransport, mockFiles } from './mock';
import type { ApiTransport, Payload } from './types';
import { newId } from './errors';
import { telegramInitData } from '@/lib/telegram';

/** Build-time switch. mock: always the demo; http: always the server; auto (default): server inside Telegram. */
const ENV_MODE = process.env.NEXT_PUBLIC_API_MODE ?? 'auto';

/** Demo panels (/admin) still follow the build-time switch only. */
export const API_MODE: 'mock' | 'http' = ENV_MODE === 'http' ? 'http' : 'mock';

const DEMO_CHOICE = 'lumi:student-demo';

/**
 * What the student app talks to. Inside Telegram (signed initData present) it is the real server;
 * in a plain browser, or after "Look at the demo", the in-browser demo.
 */
export function studentMode(): 'mock' | 'http' {
  if (ENV_MODE === 'mock') return 'mock';
  if (ENV_MODE === 'http') return 'http';
  if (typeof window === 'undefined') return 'mock';
  if (window.sessionStorage.getItem(DEMO_CHOICE) === '1') return 'mock';
  return telegramInitData() ? 'http' : 'mock';
}

let transport: ApiTransport | null = null;
let teacherTransport: ApiTransport | null = null;

/** Sign-in problems that no retry fixes (not connected, paused, stale launch). The app shows a screen for them. */
export type AuthProblem = 'NOT_LINKED' | 'PROFILE_INACTIVE' | 'INIT_DATA_EXPIRED' | 'INIT_DATA_INVALID' | 'BOT_NOT_CONFIGURED';
const AUTH_PROBLEMS: readonly string[] = ['NOT_LINKED', 'PROFILE_INACTIVE', 'INIT_DATA_EXPIRED', 'INIT_DATA_INVALID', 'BOT_NOT_CONFIGURED'];
let authProblem: AuthProblem | null = null;
const listeners = new Set<() => void>();

export const authProblems = {
  get: (): AuthProblem | null => authProblem,
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  report(code: string): void {
    if (!AUTH_PROBLEMS.includes(code) || authProblem === code) return;
    authProblem = code as AuthProblem;
    listeners.forEach((fn) => fn());
  },
};

/** "Look at the demo" from the sign-in screen: the rest of this launch uses the in-browser demo. */
export function chooseDemo(): void {
  window.sessionStorage.setItem(DEMO_CHOICE, '1');
  transport = null;
  authProblem = null;
  listeners.forEach((fn) => fn());
}

/** The only entry point the UI uses. */
export function api(): ApiTransport {
  transport ??=
    studentMode() === 'http'
      ? createHttpTransport({ baseUrl: process.env.NEXT_PUBLIC_API_BASE ?? '/api/v1', initData: telegramInitData, onAuthProblem: authProblems.report })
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
  const found = await transport.call('get_files_id', { path: { id } });
  if (found.url.startsWith('mock-file://')) {
    const stored = await mockFiles.get(id);
    if (!stored) throw new Error('File not found');
    return { url: URL.createObjectURL(stored.blob), mime: stored.blob.type, name: stored.name };
  }
  if (found.mime) return { url: found.url, mime: found.mime, name: found.name ?? 'file' };
  const head = await fetch(found.url, { method: 'HEAD' }).catch(() => null);
  return { url: found.url, mime: head?.headers.get('content-type') ?? '', name: found.name ?? 'file' };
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
