'use client';

import { Eye, Loader2, Pencil, Plus, RefreshCw, Save, Send, Trash2, Wand2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { isApiError, teacherApi, newId } from '@/client';
import { useStudents, useTeacherWrite } from '@/client/teacher-hooks';
import type { Block, Content, Draft, Editor, Term } from '@/client/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { RichText } from '@/components/student/rich-text';
import { useToast } from '@/components/student/toast';
import { cn } from '@/lib/utils';
import { errorText, Field, fmtDate, fmtDateTime, LANGUAGE, Panel, StudentPicker, TextArea, TextInput } from './common';
import { TeacherAttachments, TeacherFilePicker } from './files';
import { lessonState } from './lesson-list';
import { cleanTerms, TermTable } from './words';

export const BLOCK_LABEL: Record<Block['kind'], string> = {
  summary: 'Summary',
  takeaways: 'Key takeaways',
  grammar: 'Grammar',
  mistakes: 'Typical mistakes',
  link: 'Link',
};

const NOTES_KEY = (id: string) => `ela:admin:notes:${id}`;
export const NEW_LESSON_KEY = 'ela:admin:new-lesson';

/** Notes the lesson was generated from stay on the teacher's device for "Regenerate". */
export function rememberNotes(id: string, notes: string) {
  try {
    localStorage.setItem(NOTES_KEY(id), notes);
  } catch {
    /* storage full: regenerate is simply unavailable */
  }
}

function readNotes(id: string | undefined): string {
  if (typeof window === 'undefined' || !id) return '';
  return localStorage.getItem(NOTES_KEY(id)) ?? '';
}

export function blankContent(date: string): Content {
  return { title: '', date, blocks: [], terms: [], fileIds: [] };
}

const DUE_TIME = 'T20:59:00';

/** Lesson editor (SPEC §14.3): everything is editable before publishing. */
export function LessonEditor({ editor, initial, initialNotes }: { editor?: Editor; initial: Draft; initialNotes?: string }) {
  const router = useRouter();
  const toast = useToast();
  const students = useStudents();
  const create = useTeacherWrite('post_teacher_lessons');
  const update = useTeacherWrite('put_teacher_lessons_id');
  const publish = useTeacherWrite('post_teacher_lessons_id_publish');

  const [draft, setDraft] = useState<Draft>(initial);
  const [saved, setSaved] = useState(JSON.stringify(initial));
  const [version, setVersion] = useState(editor?.version ?? 0);
  const [publishedVersion, setPublishedVersion] = useState(editor?.publishedVersion);
  const [notes] = useState(() => initialNotes ?? readNotes(editor?.id));
  const [editing, setEditing] = useState<number | null>(null);
  const [regenerating, setRegenerating] = useState<number | null>(null);
  const [preview, setPreview] = useState(false);
  const [filling, setFilling] = useState(false);
  const [busy, setBusy] = useState(false);

  const c = draft.content;
  const dirty = JSON.stringify(draft) !== saved || !editor;
  const locked = publishedVersion !== undefined;
  const list = students.data ?? [];
  const chosen = list.filter((s) => draft.studentIds.includes(s.id));
  const natives = new Set(chosen.map((s) => s.profile.native));
  const setContent = (patch: Partial<Content>) => setDraft((d) => ({ ...d, content: { ...d.content, ...patch } }));
  const setBlock = (i: number, patch: Partial<Block>) => setContent({ blocks: c.blocks.map((b, j) => (j === i ? { ...b, ...patch } : b)) });

  function prepared(): Draft | null {
    const terms = cleanTerms(c.terms);
    if (!terms) {
      toast('Every word needs English and a translation', 'error');
      return null;
    }
    if (!draft.studentIds.length) {
      toast('Choose at least one student', 'error');
      return null;
    }
    const blocks = c.blocks.filter((b) => b.text.trim() || b.url?.trim());
    const homework = c.homework;
    if (homework && (!homework.title.trim() || !homework.description.trim())) {
      toast('Homework needs a title and a task, or switch it off', 'error');
      return null;
    }
    return { studentIds: draft.studentIds, content: { ...c, blocks, terms } };
  }

  async function save(): Promise<Editor | null> {
    const body = prepared();
    if (!body) return null;
    setBusy(true);
    try {
      const result = editor ? await update.mutateAsync({ path: { id: editor.id }, body, version }) : await create.mutateAsync({ body });
      setDraft(result.draft);
      setSaved(JSON.stringify(result.draft));
      setVersion(result.version);
      setPublishedVersion(result.publishedVersion);
      if (!editor) {
        if (notes) rememberNotes(result.id, notes);
        sessionStorage.removeItem(NEW_LESSON_KEY);
        router.replace(`/admin/lessons/${result.id}`);
      }
      return result;
    } catch (e) {
      toast(isApiError(e) && e.code === 'STALE_DRAFT' ? 'This lesson was changed in another tab. Reload the page.' : errorText(e), 'error');
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function onPublish() {
    if (!c.title.trim()) return toast('Add a title before publishing', 'error');
    if (natives.size > 1) return toast('A shared lesson needs students with the same native language', 'error');
    const current = dirty ? await save() : editor ? { id: editor.id, version, publishedVersion } : null;
    if (!current) return;
    setBusy(true);
    try {
      const result = await publish.mutateAsync({ path: { id: current.id }, body: { version: current.version } });
      setPublishedVersion(result.publishedVersion);
      setVersion(result.version);
      toast(`Published to ${chosen.map((s) => s.profile.firstName).join(', ')}`);
      if (!editor) router.replace(`/admin/lessons/${current.id}`);
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function regenerate(i: number) {
    const block = c.blocks[i]!;
    const studentId = draft.studentIds[0];
    if (!notes || !studentId) return;
    setRegenerating(i);
    try {
      const generated = await teacherApi().call('post_teacher_ai_lesson', { body: { studentId, notes, section: block.kind }, idempotencyKey: newId() });
      const fresh = generated.blocks.find((b) => b.kind === block.kind);
      if (fresh) {
        setBlock(i, { text: fresh.text });
        toast(`${BLOCK_LABEL[block.kind]} regenerated`);
      } else toast('Your notes do not mention this section, so it stays as it is', 'info');
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setRegenerating(null);
    }
  }

  async function fillWords() {
    const studentId = draft.studentIds[0];
    if (!studentId) return toast('Choose a student first', 'error');
    setFilling(true);
    let missing = 0;
    const next: Term[] = [];
    for (const t of c.terms) {
      if (!t.en.trim() || t.translation.trim()) {
        next.push(t);
        continue;
      }
      try {
        const s = await teacherApi().call('post_ai_term', { body: { en: t.en, studentId }, idempotencyKey: newId() });
        next.push({ ...s, ...(t.topic ? { topic: t.topic } : {}), en: t.en.trim() });
      } catch {
        missing++;
        next.push(t);
      }
    }
    setContent({ terms: next });
    setFilling(false);
    toast(missing ? `${missing} word(s) are not in the offline dictionary: fill them in yourself` : 'Fields filled in', missing ? 'info' : 'success');
  }

  const addBlock = (kind: Block['kind']) => {
    setContent({ blocks: [...c.blocks, { kind, text: '', ...(kind === 'link' ? { url: '' } : {}) }] });
    setEditing(c.blocks.length);
  };

  return (
    <div className="space-y-6 pb-28">
      <Panel
        title="Lesson"
        action={
          <span className="flex items-center gap-2 text-xs text-muted-foreground">
            {editor && lessonState({ id: editor.id, version, ...(publishedVersion !== undefined ? { publishedVersion } : {}), draft })}
            {editor && <span>v{version}</span>}
          </span>
        }
      >
        <div className="grid gap-4 md:grid-cols-[1fr_180px]">
          <Field label="Title">
            <TextInput value={c.title} onChange={(e) => setContent({ title: e.target.value })} maxLength={120} placeholder="e.g. Present Perfect: Life Experience" data-testid="lesson-title" />
          </Field>
          <Field label="Lesson date">
            <TextInput type="date" value={c.date} onChange={(e) => setContent({ date: e.target.value })} required />
          </Field>
          <Field label="Students" className="md:col-span-2" hint={locked ? 'Students of a published lesson are fixed. For other students create a separate lesson.' : 'A shared lesson goes to students with the same native language.'}>
            <StudentPicker students={list} value={draft.studentIds} onChange={(ids) => setDraft((d) => ({ ...d, studentIds: ids }))} locked={locked} />
          </Field>
          {natives.size > 1 && <p className="text-sm text-danger md:col-span-2">These students have different native languages ({[...natives].map((n) => LANGUAGE[n]).join(', ')}). Publish separate lessons.</p>}
        </div>
      </Panel>

      <section className="space-y-3" aria-label="Sections">
        {c.blocks.map((b, i) => (
          <article key={i} className="rounded-2xl border border-border bg-card" data-testid="lesson-block">
            <div className="flex items-center justify-between gap-2 border-b border-border px-5 py-2.5">
              <span className="text-sm font-semibold">{BLOCK_LABEL[b.kind]}</span>
              <span className="flex gap-1">
                <Button size="sm" variant="ghost" onClick={() => setEditing(editing === i ? null : i)} aria-label={`Edit ${BLOCK_LABEL[b.kind]}`}>
                  <Pencil className="size-4" /> {editing === i ? 'Done' : 'Edit'}
                </Button>
                {b.kind !== 'link' && (
                  <Button size="sm" variant="ghost" disabled={!notes || regenerating !== null} title={notes ? 'Regenerate from your notes' : 'Available for lessons made from notes'} onClick={() => void regenerate(i)}>
                    {regenerating === i ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />} Regenerate
                  </Button>
                )}
                <Button size="sm" variant="ghost" className="text-danger hover:bg-danger-soft" onClick={() => setContent({ blocks: c.blocks.filter((_, j) => j !== i) })} aria-label={`Delete ${BLOCK_LABEL[b.kind]}`}>
                  <Trash2 className="size-4" /> Delete
                </Button>
              </span>
            </div>
            <div className="px-5 py-4">
              {editing === i ? (
                <div className="space-y-2">
                  {b.kind === 'link' && <TextInput value={b.url ?? ''} onChange={(e) => setBlock(i, { url: e.target.value })} placeholder="https://…" aria-label="URL" />}
                  <TextArea
                    autoFocus
                    value={b.text}
                    onChange={(e) => setBlock(i, { text: e.target.value })}
                    className="min-h-32 font-mono text-[13px]"
                    placeholder={b.kind === 'link' ? 'Link text' : 'Text. **bold**, *italic*, ~~wrong~~, "- " for a list'}
                    aria-label={`${BLOCK_LABEL[b.kind]} text`}
                  />
                  <p className="text-xs text-muted-foreground">Formatting: **bold**, *italic*, ~~wrong form~~, lines starting with “- ” make a list.</p>
                </div>
              ) : b.text.trim() || b.url ? (
                b.kind === 'link' ? (
                  <a href={b.url} target="_blank" rel="noreferrer" className="text-sm font-medium text-primary underline">
                    {b.text || b.url}
                  </a>
                ) : (
                  <RichText text={b.text} className="text-sm" />
                )
              ) : (
                <button type="button" onClick={() => setEditing(i)} className="text-sm text-muted-foreground">
                  Empty: click to write
                </button>
              )}
            </div>
          </article>
        ))}
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-dashed border-border px-4 py-3">
          <span className="mr-1 inline-flex items-center gap-1.5 text-sm text-muted-foreground">
            <Plus className="size-4" /> Add section:
          </span>
          {(Object.keys(BLOCK_LABEL) as Block['kind'][]).map((k) => (
            <Button key={k} size="sm" variant="outline" onClick={() => addBlock(k)}>
              {BLOCK_LABEL[k]}
            </Button>
          ))}
        </div>
      </section>

      <Panel
        title={`New words (${c.terms.length})`}
        action={
          <Button size="sm" variant="soft" onClick={() => void fillWords()} disabled={filling || !c.terms.some((t) => t.en.trim() && !t.translation.trim())}>
            {filling ? <Loader2 className="animate-spin" /> : <Wand2 />} Fill empty fields
          </Button>
        }
      >
        <p className="mb-3 text-sm text-muted-foreground">On publishing, new words go to each student’s dictionary. Words they already have keep their progress.</p>
        <TermTable terms={c.terms} onChange={(terms) => setContent({ terms })} />
      </Panel>

      <Panel
        title="Homework"
        action={
          <Switch
            checked={Boolean(c.homework)}
            onCheckedChange={(on) => setContent({ homework: on ? (c.homework ?? { title: '', description: '', fileIds: [] }) : undefined })}
            aria-label="Homework"
          />
        }
      >
        {c.homework ? (
          <div className="grid gap-4 md:grid-cols-[1fr_180px]">
            <Field label="Title">
              <TextInput value={c.homework.title} onChange={(e) => setContent({ homework: { ...c.homework!, title: e.target.value } })} data-testid="hw-title" />
            </Field>
            <Field label="Deadline (end of day)">
              <TextInput
                type="date"
                value={c.homework.dueAt ? new Date(c.homework.dueAt).toLocaleDateString('sv-SE') : ''}
                onChange={(e) => {
                  const { dueAt: _old, ...rest } = c.homework!;
                  void _old;
                  setContent({ homework: e.target.value ? { ...rest, dueAt: new Date(`${e.target.value}${DUE_TIME}`).toISOString() } : rest });
                }}
              />
            </Field>
            <Field label="Task" className="md:col-span-2">
              <TextArea value={c.homework.description} onChange={(e) => setContent({ homework: { ...c.homework!, description: e.target.value } })} data-testid="hw-description" />
            </Field>
            <div className="md:col-span-2">
              <TeacherFilePicker fileIds={c.homework.fileIds} onChange={(fileIds) => setContent({ homework: { ...c.homework!, fileIds } })} />
            </div>
            {locked && <p className="text-xs text-muted-foreground md:col-span-2">Students who already submitted keep their homework unchanged: changing it after a submission is refused.</p>}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No homework for this lesson.</p>
        )}
      </Panel>

      <Panel title="Materials">
        <TeacherFilePicker fileIds={c.fileIds} onChange={(fileIds) => setContent({ fileIds })} />
      </Panel>

      <div className="fixed right-0 bottom-0 left-60 z-30 border-t border-border bg-card/95 backdrop-blur max-md:left-[72px]">
        <div className="mx-auto flex max-w-6xl items-center gap-2 px-8 py-3 max-md:px-5">
          <span className="mr-auto text-sm text-muted-foreground" aria-live="polite">
            {dirty ? (editor ? 'Unsaved changes' : 'Not saved yet') : publishedVersion === version ? 'Published, students see this version' : 'Saved as draft, students do not see it'}
          </span>
          <Button variant="outline" size="sm" onClick={() => void save()} disabled={busy || (!dirty && Boolean(editor))} data-testid="save-draft">
            <Save /> Save as Draft
          </Button>
          <Button variant="outline" size="sm" onClick={() => setPreview(true)} data-testid="preview">
            <Eye /> Preview as Student
          </Button>
          <Button size="sm" onClick={() => void onPublish()} disabled={busy || (!dirty && publishedVersion === version)} data-testid="publish">
            {busy ? <Loader2 className="animate-spin" /> : <Send />} {publishedVersion !== undefined ? 'Publish changes' : 'Publish Lesson'}
          </Button>
        </div>
      </div>

      <Dialog open={preview} onOpenChange={setPreview}>
        <DialogContent title="Preview as student" description="This is how the lesson looks in the Mini App." className="max-w-md">
          <StudentPreview content={c} />
        </DialogContent>
      </Dialog>
    </div>
  );
}

function StudentPreview({ content: c }: { content: Content }) {
  return (
    <div className="mx-auto max-w-sm rounded-[28px] border-8 border-foreground/90 bg-background p-4" data-testid="student-preview">
      <p className="text-xs text-muted-foreground">{fmtDate(c.date, { day: 'numeric', month: 'long', year: 'numeric' })}</p>
      <h2 className="mt-1 text-xl font-semibold tracking-tight">{c.title || 'Untitled lesson'}</h2>
      <div className="mt-4 space-y-3">
        {c.blocks
          .filter((b) => b.text.trim() || b.url)
          .map((b, i) => (
            <div key={i} className="rounded-2xl border border-border bg-card p-4">
              <p className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{BLOCK_LABEL[b.kind]}</p>
              {b.kind === 'link' ? (
                <span className="text-sm font-medium text-primary underline">{b.text || b.url}</span>
              ) : (
                <RichText text={b.text} className="text-sm" />
              )}
            </div>
          ))}
        {c.terms.length > 0 && (
          <div className="rounded-2xl border border-border bg-card p-4">
            <p className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Words · {c.terms.length}</p>
            <ul className="divide-y divide-border text-sm">
              {c.terms.map((t, i) => (
                <li key={i} className="flex justify-between gap-3 py-2">
                  <span className="font-medium">{t.en}</span>
                  <span className={cn('text-right text-muted-foreground', !t.translation && 'text-danger')}>{t.translation || 'no translation'}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        <TeacherAttachments fileIds={c.fileIds} />
        {c.homework && (
          <div className="rounded-2xl bg-primary-soft p-4">
            <p className="text-xs font-semibold text-primary uppercase">Homework</p>
            <p className="mt-1 font-medium">{c.homework.title}</p>
            <p className="mt-1 text-sm text-muted-foreground">{c.homework.description}</p>
            {c.homework.dueAt && <p className="mt-2 text-xs text-muted-foreground">Due {fmtDateTime(c.homework.dueAt)}</p>}
          </div>
        )}
        {c.blocks.length === 0 && c.terms.length === 0 && !c.homework && <Badge variant="muted">Nothing to show yet</Badge>}
      </div>
    </div>
  );
}

