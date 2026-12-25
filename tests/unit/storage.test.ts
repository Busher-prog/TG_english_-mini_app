import { describe, expect, it } from 'vitest';
import { baseMime, sniff } from '@/server/services/files';
import { supabaseStore } from '@/server/storage';

const bytes = (...b: (number | string)[]) => new Uint8Array(b.flatMap((x) => (typeof x === 'string' ? [...x].map((c) => c.charCodeAt(0)) : [x])));

describe('file types from the first bytes', () => {
  it('recognises the allowed formats and nothing else', () => {
    expect(sniff(bytes('%PDF-1.7'))).toBe('pdf');
    expect(sniff(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('jpeg');
    expect(sniff(bytes(0x89, 'PNG', 0x0d))).toBe('png');
    expect(sniff(bytes('RIFF', 0, 0, 0, 0, 'WEBP'))).toBe('webp');
    expect(sniff(bytes('OggS', 0))).toBe('ogg');
    expect(sniff(bytes('ID3', 4))).toBe('mp3');
    expect(sniff(bytes(0xff, 0xfb, 0x90))).toBe('mp3');
    expect(sniff(bytes(0x1a, 0x45, 0xdf, 0xa3))).toBe('webm');
    expect(sniff(bytes(0, 0, 0, 0x20, 'ftypM4A '))).toBe('mp4');
    expect(sniff(bytes('MZ', 0x90, 0))).toBeNull();
    expect(sniff(bytes('<html>'))).toBeNull();
  });

  it('drops codec parameters from the declared type', () => {
    expect(baseMime('audio/webm;codecs=opus')).toBe('audio/webm');
    expect(baseMime(' Image/PNG ')).toBe('image/png');
    expect(baseMime(undefined)).toBe('');
  });
});

describe('Supabase Storage requests', () => {
  function fakeFetch(replies: Record<string, () => Response>) {
    const calls: { url: string; init: RequestInit }[] = [];
    const http = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const key = `${init.method} ${url.replace('https://p.supabase.co/storage/v1', '')}`;
      const reply = Object.entries(replies).find(([k]) => key.startsWith(k));
      return reply ? reply[1]() : new Response('{}', { status: 500 });
    }) as unknown as typeof fetch;
    return { http, calls };
  }
  const file = { id: 'f1', key: 'teacher-1/f1', mime: 'image/png', name: 'a.png' };
  const now = new Date('2026-12-20T10:00:00Z');
  const sql = {} as never;

  it('creates a private bucket once, signs uploads and downloads with the service key', async () => {
    const { http, calls } = fakeFetch({
      'POST /bucket': () => new Response('{"error":"Duplicate"}', { status: 400 }),
      'POST /object/upload/sign/lumi-files/teacher-1/f1': () => Response.json({ url: '/object/upload/sign/lumi-files/teacher-1/f1?token=up' }),
      'POST /object/sign/lumi-files/teacher-1/f1': () => Response.json({ signedURL: '/object/sign/lumi-files/teacher-1/f1?token=down' }),
    });
    const store = supabaseStore('https://p.supabase.co/', 'service-key', 'lumi-files', http);
    const up = await store.uploadUrl(sql, file, now);
    expect(up.url).toBe('https://p.supabase.co/storage/v1/object/upload/sign/lumi-files/teacher-1/f1?token=up');
    await store.uploadUrl(sql, file, now);
    expect(calls.filter((c) => c.url.endsWith('/bucket'))).toHaveLength(1);
    expect(JSON.parse(String(calls[0]!.init.body))).toMatchObject({ id: 'lumi-files', public: false });
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe('Bearer service-key');

    const down = await store.downloadUrl(sql, file, now);
    expect(down.url).toBe('https://p.supabase.co/storage/v1/object/sign/lumi-files/teacher-1/f1?token=down');
    expect(down.expiresAt.getTime() - now.getTime()).toBe(300_000);
    expect(JSON.parse(String(calls.at(-1)!.init.body))).toEqual({ expiresIn: 300 });
  });

  it('reads the size and the first bytes of an upload with a range request', async () => {
    const { http, calls } = fakeFetch({
      'GET /object/authenticated/lumi-files/teacher-1/f1': () =>
        new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), { status: 206, headers: { 'Content-Range': 'bytes 0-3/2048' } }),
    });
    const store = supabaseStore('https://p.supabase.co', 'k', 'lumi-files', http);
    const found = await store.inspect(sql, file);
    expect(found?.size).toBe(2048);
    expect(sniff(found!.head)).toBe('png');
    expect((calls[0]!.init.headers as Record<string, string>).Range).toBe('bytes=0-63');

    const missing = supabaseStore('https://p.supabase.co', 'k', 'lumi-files', fakeFetch({ 'GET /object': () => new Response('{}', { status: 400 }) }).http);
    expect(await missing.inspect(sql, file)).toBeNull();
  });

  it('reports an unreachable storage as 503', async () => {
    const down = supabaseStore('https://p.supabase.co', 'k', 'b', (async () => {
      throw new Error('network');
    }) as unknown as typeof fetch);
    await expect(down.downloadUrl(sql, file, now)).rejects.toMatchObject({ status: 503, code: 'STORAGE_UNAVAILABLE' });
  });
});
