'use client';

import { FileText, ImageIcon, Loader2, Music, Paperclip, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { resolveFile, teacherApi, uploadFile, type ResolvedFile } from '@/client';
import { useToast } from '@/components/student/toast';
import { errorText } from './common';

const ACCEPT = 'image/jpeg,image/png,application/pdf,audio/ogg,audio/mpeg';
const MAX = 10 * 1024 * 1024;

function FileIcon({ mime }: { mime: string }) {
  if (mime.startsWith('image/')) return <ImageIcon className="size-4 text-info" />;
  if (mime.startsWith('audio/')) return <Music className="size-4 text-warning" />;
  return <FileText className="size-4 text-danger" />;
}

/** Teacher uploads (lesson materials, homework files, replies) through POST /files. */
export function TeacherFilePicker({ fileIds, onChange, disabled }: { fileIds: string[]; onChange: (ids: string[]) => void; disabled?: boolean }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  async function onPick(list: FileList | null) {
    if (!list?.length) return;
    setBusy(true);
    const added: string[] = [];
    for (const file of Array.from(list)) {
      if (file.size > MAX) {
        toast('Max 10 MB per file', 'error');
        continue;
      }
      try {
        added.push(await uploadFile(file, teacherApi()));
      } catch (e) {
        toast(errorText(e), 'error');
      }
    }
    onChange([...fileIds, ...added]);
    setBusy(false);
    if (input.current) input.current.value = '';
  }

  return (
    <div className="space-y-2">
      {fileIds.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {fileIds.map((id) => (
            <li key={id} className="flex items-center gap-1 rounded-xl bg-muted py-1 pr-1 pl-1">
              <TeacherAttachment id={id} compact />
              <button type="button" aria-label="Remove file" onClick={() => onChange(fileIds.filter((x) => x !== id))} className="grid size-6 place-items-center rounded-lg hover:bg-background">
                <X className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <input ref={input} type="file" accept={ACCEPT} multiple hidden onChange={(e) => void onPick(e.target.files)} />
      <button
        type="button"
        disabled={disabled || busy}
        onClick={() => input.current?.click()}
        className="inline-flex h-9 items-center gap-2 rounded-xl px-3 text-sm font-medium text-primary hover:bg-primary-soft disabled:opacity-50"
      >
        {busy ? <Loader2 className="size-4 animate-spin" /> : <Paperclip className="size-4" />}
        {busy ? 'Uploading…' : 'Attach files'}
      </button>
    </div>
  );
}

export function TeacherAttachments({ fileIds }: { fileIds: string[] }) {
  if (!fileIds.length) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {fileIds.map((id) => (
        <TeacherAttachment key={id} id={id} />
      ))}
    </div>
  );
}

function TeacherAttachment({ id, compact }: { id: string; compact?: boolean }) {
  const [file, setFile] = useState<ResolvedFile | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let url: string | null = null;
    resolveFile(id, teacherApi())
      .then((f) => {
        url = f.url;
        setFile(f);
      })
      .catch(() => setFailed(true));
    return () => {
      if (url?.startsWith('blob:')) URL.revokeObjectURL(url);
    };
  }, [id]);
  if (failed) return <span className="rounded-xl bg-muted px-3 py-1.5 text-xs text-muted-foreground">File unavailable</span>;
  if (!file) return <span className="h-8 w-24 animate-pulse rounded-xl bg-muted" />;
  if (!compact && file.mime.startsWith('image/')) {
    return (
      <a href={file.url} target="_blank" rel="noreferrer">
        {/* eslint-disable-next-line @next/next/no-img-element -- private short-lived URLs, not optimizable */}
        <img src={file.url} alt={file.name} className="h-28 max-w-48 rounded-xl object-cover" />
      </a>
    );
  }
  if (!compact && file.mime.startsWith('audio/')) return <audio controls src={file.url} className="h-10 max-w-full" />;
  return (
    <a href={file.url} target="_blank" rel="noreferrer" className="flex items-center gap-2 rounded-xl bg-muted px-3 py-1.5 text-sm hover:bg-muted/70">
      <FileIcon mime={file.mime} />
      <span className="max-w-44 truncate">{file.name}</span>
    </a>
  );
}
