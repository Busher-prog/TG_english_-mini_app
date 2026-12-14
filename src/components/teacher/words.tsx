'use client';

import { Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useStudentWords, useTeacherWrite } from '@/client/teacher-hooks';
import type { QueryParams, Term, Word } from '@/client/types';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { useToast } from '@/components/student/toast';
import { cn } from '@/lib/utils';
import { Empty, errorText, Failed, Field, inputClass, Loading, Select, td, TextInput, th } from './common';

export const blankTerm = (): Term => ({ en: '', translation: '', examples: [] });

function stageBadge(w: Word) {
  if (w.difficult) return <Badge variant="danger">Difficult</Badge>;
  if (w.stage === 0) return <Badge variant="muted">New</Badge>;
  if (w.stage >= 6) return <Badge variant="success">Learned</Badge>;
  return <Badge variant="info">Learning · {w.stage}</Badge>;
}

/** Editable rows of terms: bulk paste, AI results and lesson words all go through it. */
export function TermTable({ terms, onChange, conflicts }: { terms: Term[]; onChange: (terms: Term[]) => void; conflicts?: Set<number> }) {
  const set = (i: number, patch: Partial<Term>) => onChange(terms.map((t, j) => (j === i ? { ...t, ...patch } : t)));
  const setExample = (i: number, patch: { en?: string; translation?: string }) => {
    const ex = { en: terms[i]!.examples[0]?.en ?? '', translation: terms[i]!.examples[0]?.translation ?? '', ...patch };
    set(i, { examples: ex.en || ex.translation ? [ex] : [] });
  };
  const cell = cn(inputClass, 'h-9 rounded-lg px-2.5');
  return (
    <div className="overflow-x-auto rounded-xl border border-border">
      <table className="w-full min-w-[920px] text-sm" data-testid="term-table">
        <thead className="border-b border-border bg-muted/50">
          <tr>
            <th className={th}>English</th>
            <th className={th}>Translation</th>
            <th className={th}>IPA</th>
            <th className={th}>Part of speech</th>
            <th className={th}>Example</th>
            <th className={th}>Example translation</th>
            <th className={th}>Topic</th>
            <th className={th}>
              <span className="sr-only">Remove</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {terms.map((t, i) => (
            <tr key={i} className={cn('border-b border-border last:border-0', conflicts?.has(i) && 'bg-warning-soft/60')}>
              <td className="p-1.5">
                <input className={cell} value={t.en} onChange={(e) => set(i, { en: e.target.value })} aria-label={`English ${i + 1}`} />
              </td>
              <td className="p-1.5">
                <input
                  className={cn(cell, !t.translation.trim() && 'border-danger/60 bg-danger-soft/40')}
                  value={t.translation}
                  placeholder="Required"
                  onChange={(e) => set(i, { translation: e.target.value })}
                  aria-label={`Translation ${i + 1}`}
                />
              </td>
              <td className="p-1.5">
                <input className={cn(cell, 'w-28')} value={t.ipa ?? ''} onChange={(e) => set(i, { ipa: e.target.value })} aria-label={`IPA ${i + 1}`} />
              </td>
              <td className="p-1.5">
                <input className={cn(cell, 'w-24')} value={t.pos ?? ''} onChange={(e) => set(i, { pos: e.target.value })} aria-label={`Part of speech ${i + 1}`} />
              </td>
              <td className="p-1.5">
                <input className={cell} value={t.examples[0]?.en ?? ''} onChange={(e) => setExample(i, { en: e.target.value })} aria-label={`Example ${i + 1}`} />
              </td>
              <td className="p-1.5">
                <input className={cell} value={t.examples[0]?.translation ?? ''} onChange={(e) => setExample(i, { translation: e.target.value })} aria-label={`Example translation ${i + 1}`} />
              </td>
              <td className="p-1.5">
                <input className={cn(cell, 'w-28')} value={t.topic ?? ''} onChange={(e) => set(i, { topic: e.target.value })} aria-label={`Topic ${i + 1}`} />
              </td>
              <td className="p-1.5 text-right">
                <button type="button" onClick={() => onChange(terms.filter((_, j) => j !== i))} className="grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-danger-soft hover:text-danger" aria-label={`Remove ${t.en || 'row'}`}>
                  <Trash2 className="size-4" />
                </button>
              </td>
            </tr>
          ))}
          {terms.length === 0 && (
            <tr>
              <td colSpan={8} className="px-4 py-6 text-center text-muted-foreground">
                No words yet.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      <div className="border-t border-border p-1.5">
        <button type="button" onClick={() => onChange([...terms, blankTerm()])} className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium text-primary hover:bg-primary-soft">
          <Plus className="size-4" /> Add row
        </button>
      </div>
    </div>
  );
}

/** Clean empty optional fields before sending; returns null if a row has no English or translation. */
export function cleanTerms(terms: Term[]): Term[] | null {
  const out: Term[] = [];
  for (const t of terms) {
    if (!t.en.trim() && !t.translation.trim()) continue;
    if (!t.en.trim() || !t.translation.trim()) return null;
    const clean: Term = { en: t.en.trim(), translation: t.translation.trim(), examples: t.examples.filter((e) => e.en.trim()).slice(0, 3) };
    for (const k of ['sense', 'ipa', 'pos', 'topic'] as const) if (t[k]?.trim()) clean[k] = t[k]!.trim();
    if (t.accepted?.length) clean.accepted = t.accepted;
    out.push(clean);
  }
  return out;
}

export function EditWordDialog({ word, open, onOpenChange }: { word: Word; open: boolean; onOpenChange: (v: boolean) => void }) {
  const toast = useToast();
  const save = useTeacherWrite('put_teacher_words_id');
  const [t, setT] = useState<Term>(word.term);
  const ex = t.examples[0] ?? { en: '', translation: '' };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={`Edit “${word.term.en}”`} description="Changes only this student’s card. Progress is kept." className="max-w-xl">
        <form
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            const clean = cleanTerms([t]);
            if (!clean?.[0]) return toast('English and translation are required', 'error');
            save.mutate(
              { path: { id: word.id }, body: clean[0] },
              {
                onSuccess: () => {
                  toast('Word saved');
                  onOpenChange(false);
                },
                onError: (err) => toast(errorText(err), 'error'),
              },
            );
          }}
        >
          <Field label="English">
            <TextInput value={t.en} onChange={(e) => setT({ ...t, en: e.target.value })} required />
          </Field>
          <Field label="Translation">
            <TextInput value={t.translation} onChange={(e) => setT({ ...t, translation: e.target.value })} required />
          </Field>
          <Field label="Meaning (to tell homonyms apart)">
            <TextInput value={t.sense ?? ''} onChange={(e) => setT({ ...t, sense: e.target.value })} placeholder="e.g. finance / river" />
          </Field>
          <Field label="IPA">
            <TextInput value={t.ipa ?? ''} onChange={(e) => setT({ ...t, ipa: e.target.value })} />
          </Field>
          <Field label="Part of speech">
            <TextInput value={t.pos ?? ''} onChange={(e) => setT({ ...t, pos: e.target.value })} />
          </Field>
          <Field label="Topic">
            <TextInput value={t.topic ?? ''} onChange={(e) => setT({ ...t, topic: e.target.value })} />
          </Field>
          <Field label="Example" className="sm:col-span-2">
            <TextInput value={ex.en} onChange={(e) => setT({ ...t, examples: [{ ...ex, en: e.target.value }] })} />
          </Field>
          <Field label="Example translation" className="sm:col-span-2">
            <TextInput value={ex.translation} onChange={(e) => setT({ ...t, examples: [{ ...ex, translation: e.target.value }] })} />
          </Field>
          <Field label="Also accept (comma separated)" hint="Extra correct English answers in the writing test" className="sm:col-span-2">
            <TextInput value={(t.accepted ?? []).join(', ')} onChange={(e) => setT({ ...t, accepted: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} />
          </Field>
          <div className="sm:col-span-2">
            <Button type="submit" disabled={save.isPending}>
              Save word
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const FILTERS: { value: NonNullable<QueryParams<'get_teacher_students_id_words'>['filter']> | 'all'; label: string }[] = [
  { value: 'all', label: 'All words' },
  { value: 'new', label: 'New' },
  { value: 'learning', label: 'Learning' },
  { value: 'learned', label: 'Learned' },
  { value: 'difficult', label: 'Difficult' },
];

/** One student's personal dictionary with progress and editing. */
export function StudentDictionary({ studentId }: { studentId: string }) {
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<(typeof FILTERS)[number]['value']>('all');
  const [editing, setEditing] = useState<Word | null>(null);
  const words = useStudentWords(studentId, { limit: 100, sort: 'alpha', ...(q.trim() ? { q: q.trim() } : {}), ...(filter !== 'all' ? { filter } : {}) });

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative w-64">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <TextInput className="pl-9" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search words" />
        </div>
        <Select className="w-40" value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} aria-label="Filter">
          {FILTERS.map((f) => (
            <option key={f.value} value={f.value}>
              {f.label}
            </option>
          ))}
        </Select>
        {words.data && <span className="text-sm text-muted-foreground">{words.data.length === 100 ? 'First 100 words' : `${words.data.length} words`}</span>}
      </div>
      {words.isPending ? (
        <Loading />
      ) : words.isError ? (
        <Failed error={words.error} onRetry={() => void words.refetch()} />
      ) : words.data.length === 0 ? (
        <Empty icon={Search} title="No words" hint="Add words on the Vocabulary page or publish a lesson." />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full text-sm" data-testid="student-words">
            <thead className="border-b border-border bg-muted/50">
              <tr>
                <th className={th}>Word</th>
                <th className={th}>Translation</th>
                <th className={th}>Topic</th>
                <th className={th}>Status</th>
                <th className={th}>Source</th>
                <th className={th}>
                  <span className="sr-only">Edit</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {words.data.map((w) => (
                <tr key={w.id} className="border-b border-border last:border-0">
                  <td className={td}>
                    <span className="font-medium">{w.term.en}</span>
                    {w.term.ipa && <span className="ml-2 text-xs text-muted-foreground">{w.term.ipa}</span>}
                    {w.term.sense && <span className="ml-2 text-xs text-muted-foreground">({w.term.sense})</span>}
                  </td>
                  <td className={td}>{w.term.translation}</td>
                  <td className={`${td} text-muted-foreground`}>{w.term.topic ?? '—'}</td>
                  <td className={td}>{stageBadge(w)}</td>
                  <td className={`${td} text-muted-foreground`}>{w.source === 'student' ? 'Added by student' : 'Teacher'}</td>
                  <td className={`${td} text-right`}>
                    <Button variant="ghost" size="icon" aria-label={`Edit ${w.term.en}`} onClick={() => setEditing(w)}>
                      <Pencil className="size-4" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && <EditWordDialog key={editing.id} word={editing} open onOpenChange={(v) => !v && setEditing(null)} />}
    </div>
  );
}
