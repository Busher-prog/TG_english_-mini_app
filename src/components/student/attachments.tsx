'use client';

import { FileText, ImageIcon, Loader2, Music, Paperclip, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { resolveFile, uploadFile, type ResolvedFile } from '@/client';
import { useApp, useStudentMode } from './app-provider';
import { useToast } from './toast';

const ACCEPT = 'image/jpeg,image/png,application/pdf,audio/ogg,audio/mpeg';
const MAX = 10 * 1024 * 1024;

export interface PickedFile {
  id: string;
  name: string;
  mime: string;
}

/** Uploads files through POST /files and returns their ids. */
/** Files go to private storage from stage T4; on the real server the picker is hidden until then. */
export function FilePicker(props: { files: PickedFile[]; onChange: (files: PickedFile[]) => void; disabled?: boolean }) {
  return useStudentMode() === 'http' ? null : <DemoFilePicker {...props} />;
}

function DemoFilePicker({ files, onChange, disabled }: { files: PickedFile[]; onChange: (files: PickedFile[]) => void; disabled?: boolean }) {
  const { t } = useApp();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  async function onPick(list: FileList | null) {
    if (!list?.length) return;
    setBusy(true);
    const added: PickedFile[] = [];
    for (const file of Array.from(list)) {
      if (file.size > MAX) {
        toast('Max 10 MB', 'error');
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
      <button
        type="button"
        disabled={disabled || busy}
        onClick={() => input.current?.click()}
        className="inline-flex h-10 items-center gap-2 rounded-xl px-3 text-sm font-medium text-primary hover:bg-primary-soft disabled:opacity-50"
      >
        {busy ? <Loader2 className="size-4 animate-spin" /> : <Paperclip className="size-4" />}
        {busy ? t('common.uploading') : t('common.attach')}
      </button>
    </div>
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
  if (failed) return <span className="rounded-xl bg-muted px-3 py-2 text-xs text-muted-foreground">File unavailable</span>;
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
