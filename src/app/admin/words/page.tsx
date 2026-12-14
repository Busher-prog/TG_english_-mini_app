'use client';

import { Download, Loader2, Save, Sparkles, Upload, Wand2 } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useRef, useState } from 'react';
import { newId, teacherApi } from '@/client';
import { useStudents, useTeacherWrite } from '@/client/teacher-hooks';
import type { Term, Word } from '@/client/types';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/segmented';
import { useToast } from '@/components/student/toast';
import { errorText, Failed, Field, fullName, Loading, PageTitle, Panel, Select, StudentPicker, TextArea, TextInput } from '@/components/teacher/common';
import { blankTerm, cleanTerms, StudentDictionary, TermTable } from '@/components/teacher/words';
import { normalize } from '@/domain/normalization';

const MAX = 200;
const CSV_FIELDS = ['en', 'translation', 'sense', 'ipa', 'pos', 'topic'] as const;
const STOP = new Set('the a an and or but to of in on at for with from by is are was were be been have has had do does did it this that these those i you he she we they my your his her our their me him us them not no yes can will would could should very so than then there here what when where who how why all some any just also about into over after before'.split(' '));

/** "word", "word - translation" or "word: translation" per line. */
function parseLines(text: string): { en: string; translation: string }[] {
  const seen = new Set<string>();
  const out: { en: string; translation: string }[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.replace(/^[\s\-–•*\d.)]+/, '').trim();
    if (!line) continue;
    const m = /^(.+?)\s+[-—–:=]\s+(.+)$/.exec(line) ?? /^(.+?)\t(.+)$/.exec(line);
    const en = (m ? m[1]! : line).trim();
    const key = normalize(en);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ en, translation: m ? m[2]!.trim() : '' });
  }
  return out.slice(0, MAX);
}

function csvCell(v: string): string {
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',' || ch === ';') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

export default function VocabularyPage() {
  const params = useSearchParams();
  const toast = useToast();
  const students = useStudents();
  const save = useTeacherWrite('post_teacher_words');
  const [ids, setIds] = useState<string[]>(() => (params.get('student') ? [params.get('student')!] : []));
  const [mode, setMode] = useState<'manual' | 'paste' | 'ai'>('paste');
  const [terms, setTerms] = useState<Term[]>([]);
  const [paste, setPaste] = useState('');
  const [aiText, setAiText] = useState('');
  const [single, setSingle] = useState<Term>(blankTerm());
  const [working, setWorking] = useState(false);
  const [conflicts, setConflicts] = useState<{ student: string; word: Word; wanted: string }[]>([]);
  const [viewing, setViewing] = useState(params.get('student') ?? '');
  const csvInput = useRef<HTMLInputElement>(null);

  const all = students.data ?? [];
  const lookupStudent = ids[0];

  async function suggest(en: string): Promise<Term | null> {
    if (!lookupStudent) return null;
    try {
      return await teacherApi().call('post_ai_term', { body: { en, studentId: lookupStudent }, idempotencyKey: newId() });
    } catch {
      return null;
    }
  }

  async function prepare(lines: { en: string; translation: string }[]) {
    if (!lookupStudent) return toast('Choose students first: translations depend on their language', 'error');
    setWorking(true);
    const filled = await Promise.all(
      lines.map(async (l) => {
        const s = await suggest(l.en);
        return s ? { ...s, en: l.en, ...(l.translation ? { translation: l.translation } : {}) } : { ...blankTerm(), en: l.en, translation: l.translation };
      }),
    );
    setTerms((prev) => [...prev, ...filled].slice(0, MAX));
    setWorking(false);
    const missing = filled.filter((t) => !t.translation).length;
    toast(missing ? `Table ready. ${missing} word(s) need a translation from you.` : 'Table ready. Check it and save.', missing ? 'info' : 'success');
  }

  async function fromText() {
    const tokens = [...new Set((aiText.toLowerCase().match(/[a-z][a-z'-]{3,}/g) ?? []).filter((w) => !STOP.has(w)))].slice(0, 40);
    if (!tokens.length) return toast('Paste an English text first', 'error');
    if (!lookupStudent) return toast('Choose students first', 'error');
    setWorking(true);
    const found = (await Promise.all(tokens.map((t) => suggest(t)))).filter((t): t is Term => Boolean(t?.translation));
    setTerms((prev) => [...prev, ...found.filter((f) => !prev.some((p) => normalize(p.en) === normalize(f.en)))].slice(0, MAX));
    setWorking(false);
    toast(found.length ? `${found.length} useful words found` : 'No words from the offline dictionary in this text', found.length ? 'success' : 'info');
  }

  async function onSave(list: Term[], after?: () => void) {
    const clean = cleanTerms(list);
    if (!clean) return toast('Every word needs English and a translation', 'error');
    if (!clean.length) return toast('Nothing to save', 'error');
    if (!ids.length) return toast('Choose at least one student', 'error');
    try {
      const words = await save.mutateAsync({ body: { studentIds: ids, terms: clean } });
      // Existing words are kept (ON CONFLICT DO NOTHING): show the ones whose translation differs.
      const found: typeof conflicts = [];
      words.forEach((w, i) => {
        const wanted = clean[i % clean.length]!;
        const sid = ids[Math.floor(i / clean.length)]!;
        if (normalize(w.term.translation) !== normalize(wanted.translation)) {
          const s = all.find((x) => x.id === sid);
          found.push({ student: s ? fullName(s.profile) : '', word: w, wanted: wanted.translation });
        }
      });
      setConflicts(found);
      toast(`Saved ${clean.length} word(s) for ${ids.length} student(s)`);
      after?.();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  }

  function importCsv(file: File) {
    void file.text().then((text) => {
      const rows = parseCsv(text);
      if (!rows.length) return toast('The file is empty', 'error');
      const header = rows[0]!.map((h) => h.trim().toLowerCase());
      const hasHeader = header.includes('en');
      const cols = hasHeader ? header : [...CSV_FIELDS];
      const body = (hasHeader ? rows.slice(1) : rows).slice(0, MAX);
      const imported = body.map((r) => {
        const get = (k: string) => (cols.indexOf(k) >= 0 ? (r[cols.indexOf(k)] ?? '').trim() : '');
        const t: Term = { en: get('en'), translation: get('translation'), examples: [] };
        for (const k of ['sense', 'ipa', 'pos', 'topic'] as const) if (get(k)) t[k] = get(k);
        return t;
      });
      setTerms((prev) => [...prev, ...imported].slice(0, MAX));
      setMode('paste');
      toast(`${imported.length} rows imported${rows.length - (hasHeader ? 1 : 0) > MAX ? ` (first ${MAX})` : ''}`);
    });
  }

  async function exportCsv() {
    if (!viewing) return toast('Choose a student below to export their dictionary', 'error');
    const words = await teacherApi().call('get_teacher_students_id_words', { path: { id: viewing }, query: { limit: 100, sort: 'alpha' } });
    const more = words.length === 100 ? await teacherApi().call('get_teacher_students_id_words', { path: { id: viewing }, query: { limit: 100, offset: 100, sort: 'alpha' } }) : [];
    const lines = [CSV_FIELDS.join(','), ...[...words, ...more].map((w) => CSV_FIELDS.map((k) => csvCell(w.term[k] ?? '')).join(','))];
    const blob = new Blob([`﻿${lines.join('\n')}\n`], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    const s = all.find((x) => x.id === viewing);
    a.href = URL.createObjectURL(blob);
    a.download = `words-${(s?.profile.firstName ?? 'student').toLowerCase()}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  if (students.isPending) return <Loading rows={4} height="h-24" />;
  if (students.isError) return <Failed error={students.error} />;

  return (
    <>
      <PageTitle
        title="Vocabulary"
        subtitle="Add words to one or several students at once. Words they already have keep their progress."
        actions={
          <>
            <input ref={csvInput} type="file" accept=".csv,text/csv" hidden onChange={(e) => e.target.files?.[0] && importCsv(e.target.files[0])} />
            <Button size="sm" variant="outline" onClick={() => csvInput.current?.click()}>
              <Upload /> Import CSV
            </Button>
            <Button size="sm" variant="outline" onClick={() => void exportCsv()}>
              <Download /> Export CSV
            </Button>
          </>
        }
      />

      <Panel title="Add words">
        <div className="space-y-5">
          <Field label="For students">
            <StudentPicker students={all} value={ids} onChange={setIds} />
          </Field>
          <Segmented
            ariaLabel="How to add"
            className="mx-0 px-0"
            value={mode}
            onChange={setMode}
            options={[
              { value: 'manual', label: 'One by one' },
              { value: 'paste', label: 'Paste a list' },
              { value: 'ai', label: 'AI from a text' },
            ]}
          />

          {mode === 'manual' && (
            <form
              className="grid gap-3 md:grid-cols-[1fr_1fr_1fr_auto]"
              onSubmit={(e) => {
                e.preventDefault();
                void onSave([single], () => setSingle(blankTerm()));
              }}
            >
              <Field label="English">
                <TextInput
                  value={single.en}
                  onChange={(e) => setSingle({ ...single, en: e.target.value })}
                  onBlur={async () => {
                    if (single.en.trim() && !single.translation) {
                      const s = await suggest(single.en.trim());
                      if (s) setSingle((cur) => (cur.translation ? cur : { ...s, en: cur.en.trim() }));
                    }
                  }}
                  data-testid="manual-en"
                />
              </Field>
              <Field label="Translation">
                <TextInput value={single.translation} onChange={(e) => setSingle({ ...single, translation: e.target.value })} data-testid="manual-translation" />
              </Field>
              <Field label="Example">
                <TextInput value={single.examples[0]?.en ?? ''} onChange={(e) => setSingle({ ...single, examples: e.target.value ? [{ en: e.target.value, translation: single.examples[0]?.translation ?? '' }] : [] })} />
              </Field>
              <div className="flex items-end">
                <Button type="submit" size="sm" className="h-10" disabled={save.isPending}>
                  <Save /> Add
                </Button>
              </div>
              <p className="text-xs text-muted-foreground md:col-span-4">Leave the English field and the translation, transcription and example are suggested when the offline dictionary knows the word.</p>
            </form>
          )}

          {mode === 'paste' && (
            <div className="grid gap-3 lg:grid-cols-[320px_1fr]">
              <div>
                <TextArea value={paste} onChange={(e) => setPaste(e.target.value)} className="min-h-56 font-mono text-[13px]" placeholder={'achieve\nimprove\nto look forward to\ndiscover\nexperience\nto take care of'} aria-label="Word list" data-testid="paste-list" />
                <p className="mt-1 text-xs text-muted-foreground">One word per line. “word - translation” keeps your translation. Up to {MAX} words.</p>
                <Button
                  size="sm"
                  variant="soft"
                  className="mt-2"
                  disabled={working || !paste.trim()}
                  onClick={() =>
                    void prepare(parseLines(paste).map((l) => ({ ...l, en: l.en.replace(/^to\s+(?=\w+\s+\w)/i, '') }))).then(() => setPaste(''))
                  }
                  data-testid="paste-prepare"
                >
                  {working ? <Loader2 className="animate-spin" /> : <Wand2 />} Fill in the table
                </Button>
              </div>
              <TermTable terms={terms} onChange={setTerms} />
            </div>
          )}

          {mode === 'ai' && (
            <div className="grid gap-3 lg:grid-cols-[320px_1fr]">
              <div>
                <TextArea value={aiText} onChange={(e) => setAiText(e.target.value)} className="min-h-56" placeholder="Paste an English text (a story, song lyrics, an article)…" aria-label="Text" />
                <Button size="sm" variant="soft" className="mt-2" disabled={working || !aiText.trim()} onClick={() => void fromText()}>
                  {working ? <Loader2 className="animate-spin" /> : <Sparkles />} Pick useful words
                </Button>
                <p className="mt-1 text-xs text-muted-foreground">Demo: words come from a small offline dictionary.</p>
              </div>
              <TermTable terms={terms} onChange={setTerms} />
            </div>
          )}

          {mode !== 'manual' && terms.length > 0 && (
            <div className="flex items-center gap-3">
              <Button onClick={() => void onSave(terms, () => setTerms([]))} disabled={save.isPending} data-testid="save-words">
                <Save /> Save {terms.length} word(s) for {ids.length || '…'} student(s)
              </Button>
              <Button variant="ghost" onClick={() => setTerms([])}>
                Clear
              </Button>
            </div>
          )}

          {conflicts.length > 0 && (
            <div className="rounded-xl border border-warning/30 bg-warning-soft p-4 text-sm" role="status">
              <p className="mb-2 font-medium">Some students already had these words. Their cards were kept as they were:</p>
              <ul className="space-y-1">
                {conflicts.map((c, i) => (
                  <li key={i}>
                    {c.student}: <b>{c.word.term.en}</b> = “{c.word.term.translation}” (you wrote “{c.wanted}”). Edit it in the student’s dictionary below if needed.
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </Panel>

      <Panel
        className="mt-6"
        title="Student dictionary"
        action={
          <Select className="w-56" value={viewing} onChange={(e) => setViewing(e.target.value)} aria-label="Student dictionary">
            <option value="">Choose a student</option>
            {all.map((s) => (
              <option key={s.id} value={s.id}>
                {fullName(s.profile)}
              </option>
            ))}
          </Select>
        }
      >
        {viewing ? <StudentDictionary key={viewing} studentId={viewing} /> : <p className="text-sm text-muted-foreground">Choose a student to see and edit their words.</p>}
      </Panel>
    </>
  );
}
