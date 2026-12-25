'use client';

import { FileText, ImageIcon, Loader2, Mic, Music, Paperclip, Square, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { resolveFile, uploadFile, type ResolvedFile } from '@/client';
import { useApp } from './app-provider';
import { useToast } from './toast';

const ACCEPT = 'image/jpeg,image/png,image/webp,application/pdf,audio/ogg,audio/mpeg,audio/webm,audio/mp4,audio/x-m4a';
/** The server checks the real limit (10 MB in Supabase Storage, 4 MB in the database store). */
const MAX = 10 * 1024 * 1024;
const MAX_FILES = 10;
const MAX_RECORDING_MS = 5 * 60_000;

export interface PickedFile {
  id: string;
  name: string;
  mime: string;
}

/** Uploads files through POST /files (private storage) and returns their ids. */
export function FilePicker({ files, onChange, disabled, record }: { files: PickedFile[]; onChange: (files: PickedFile[]) => void; disabled?: boolean; record?: boolean }) {
  const { t } = useApp();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  async function onPick(list: FileList | null) {
    if (!list?.length) return;
    setBusy(true);
    const added: PickedFile[] = [];
    for (const file of Array.from(list)) {
      if (files.length + added.length >= MAX_FILES) break;
      if (file.size > MAX) {
        toast(t('files.tooBig'), 'error');
        continue;
      }
      try {
        const id = await uploadFile(file);
        added.push({ id, name: file.name, mime: file.type });
      } catch (e) {
        toast(e instanceof Error ? e.message : t('common.error'), 'error');
      }
    }
    onChange([...files, ...added]);
    setBusy(false);
    if (input.current) input.current.value = '';
  }

  return (
    <div className="space-y-2">
      {files.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {files.map((f) => (
            <li key={f.id} className="flex max-w-full items-center gap-2 rounded-xl bg-muted py-1.5 pr-1.5 pl-3 text-sm">
              <FileIcon mime={f.mime} />
              <span className="max-w-44 truncate">{f.name}</span>
              <button type="button" aria-label="Remove" onClick={() => onChange(files.filter((x) => x.id !== f.id))} className="grid size-6 place-items-center rounded-lg hover:bg-background">
                <X className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <input ref={input} type="file" accept={ACCEPT} multiple hidden onChange={(e) => void onPick(e.target.files)} data-testid="file-input" />
      <div className="flex flex-wrap gap-1">
        <button
          type="button"
          disabled={disabled || busy || files.length >= MAX_FILES}
          onClick={() => input.current?.click()}
          className="inline-flex h-10 items-center gap-2 rounded-xl px-3 text-sm font-medium text-primary hover:bg-primary-soft disabled:opacity-50"
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Paperclip className="size-4" />}
          {busy ? t('common.uploading') : t('common.attach')}
        </button>
        {record && <Recorder disabled={disabled || busy || files.length >= MAX_FILES} onRecorded={(f) => onChange([...files, f])} />}
      </div>
    </div>
  );
}

/** Voice recording in the app where the browser allows it (MediaRecorder); otherwise attach a file. */
function Recorder({ disabled, onRecorded }: { disabled?: boolean; onRecorded: (f: PickedFile) => void }) {
  const { t } = useApp();
  const toast = useToast();
  const [state, setState] = useState<'idle' | 'recording' | 'uploading'>('idle');
  const [seconds, setSeconds] = useState(0);
  const rec = useRef<MediaRecorder | null>(null);
  const supported = typeof window !== 'undefined' && typeof MediaRecorder !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);
  useEffect(() => {
    if (state !== 'recording') return;
    const started = Date.now();
    const tick = setInterval(() => {
      const ms = Date.now() - started;
      setSeconds(Math.floor(ms / 1000));
      if (ms >= MAX_RECORDING_MS) rec.current?.stop();
    }, 500);
    return () => clearInterval(tick);
  }, [state]);
  useEffect(() => () => rec.current?.stream.getTracks().forEach((x) => x.stop()), []);
  if (!supported) return null;

  async function start() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const type = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find((x) => MediaRecorder.isTypeSupported(x));
      const r = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      const chunks: Blob[] = [];
      r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      r.onstop = async () => {
        stream.getTracks().forEach((x) => x.stop());
        const mime = (r.mimeType || 'audio/webm').split(';')[0]!;
        const ext = mime === 'audio/mp4' ? 'm4a' : mime === 'audio/ogg' ? 'ogg' : 'webm';
        const file = new File(chunks, `recording-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.${ext}`, { type: mime });
        setState('uploading');
        try {
          if (file.size > MAX) throw new Error(t('files.tooBig'));
          onRecorded({ id: await uploadFile(file), name: file.name, mime });
        } catch (e) {
          toast(e instanceof Error ? e.message : t('common.error'), 'error');
        }
        setState('idle');
      };
      rec.current = r;
      r.start();
      setSeconds(0);
      setState('recording');
    } catch {
      toast(t('files.micDenied'), 'error');
    }
  }

  return state === 'recording' ? (
    <button type="button" onClick={() => rec.current?.stop()} className="inline-flex h-10 items-center gap-2 rounded-xl bg-danger-soft px-3 text-sm font-semibold text-danger" data-testid="record-stop">
      <Square className="size-4 fill-current" /> {t('files.stop', { s: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` })}
    </button>
  ) : (
    <button
      type="button"
      disabled={disabled || state === 'uploading'}
      onClick={() => void start()}
      className="inline-flex h-10 items-center gap-2 rounded-xl px-3 text-sm font-medium text-primary hover:bg-primary-soft disabled:opacity-50"
      data-testid="record-start"
    >
      {state === 'uploading' ? <Loader2 className="size-4 animate-spin" /> : <Mic className="size-4" />}
      {t('files.record')}
    </button>
  );
}

function FileIcon({ mime }: { mime: string }) {
  if (mime.startsWith('image/')) return <ImageIcon className="size-4 text-info" />;
  if (mime.startsWith('audio/')) return <Music className="size-4 text-warning" />;
  return <FileText className="size-4 text-danger" />;
}

/** Shows attachments of a message or submission (images inline, other files as links). */
export function Attachments({ fileIds }: { fileIds: string[] }) {
  if (!fileIds.length) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {fileIds.map((id) => (
        <Attachment key={id} id={id} />
      ))}
    </div>
  );
}

function Attachment({ id }: { id: string }) {
  const [file, setFile] = useState<ResolvedFile | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let url: string | null = null;
    resolveFile(id)
      .then((f) => {
        url = f.url;
        setFile(f);
      })
      .catch(() => setFailed(true));
    return () => {
      if (url?.startsWith('blob:')) URL.revokeObjectURL(url);
    };
  }, [id]);
  if (failed) return <span className="rounded-xl bg-muted px-3 py-2 text-xs text-muted-foreground">—</span>;
  if (!file) return <span className="h-16 w-20 animate-pulse rounded-xl bg-muted" />;
  if (file.mime.startsWith('image/')) {
    return (
      <a href={file.url} target="_blank" rel="noreferrer">
        {/* eslint-disable-next-line @next/next/no-img-element -- private short-lived URLs, not optimizable */}
        <img src={file.url} alt={file.name} className="h-24 max-w-40 rounded-xl object-cover" />
      </a>
    );
  }
  if (file.mime.startsWith('audio/')) return <audio controls src={file.url} className="h-10 max-w-full" />;
  return (
    <a href={file.url} target="_blank" rel="noreferrer" className="flex items-center gap-2 rounded-xl bg-muted px-3 py-2 text-sm">
      <FileIcon mime={file.mime} />
      <span className="max-w-44 truncate">{file.name}</span>
    </a>
  );
}
