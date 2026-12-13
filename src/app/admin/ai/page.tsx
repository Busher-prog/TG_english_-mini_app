'use client';

import { FilePlus2, Info, Loader2, Mic, Sparkles } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { newId, teacherApi } from '@/client';
import { useStudents } from '@/client/teacher-hooks';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/student/toast';
import { errorText, Failed, Field, LANGUAGE, Loading, PageTitle, Panel, StudentPicker, TextArea, TextInput, TZ } from '@/components/teacher/common';
import { blankContent, NEW_LESSON_KEY } from '@/components/teacher/lesson-editor';
import { localDate } from '@/domain/time';

const EXAMPLE =
  'Сегодня проходили Present Perfect, разницу между since и for. Новые слова experience, recently, already, yet, abroad. Постоянно забывает третью форму глагола. На домашку написать 10 предложений о своём жизненном опыте.';

export default function AiAssistantPage() {
  const router = useRouter();
  const toast = useToast();
  const params = useSearchParams();
  const students = useStudents();
  const [ids, setIds] = useState<string[]>(() => (params.get('student') ? [params.get('student')!] : []));
  const [date, setDate] = useState(() => localDate(new Date(), TZ));
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const chosen = (students.data ?? []).filter((s) => ids.includes(s.id));
  const natives = [...new Set(chosen.map((s) => s.profile.native))];

  const open = (content: ReturnType<typeof blankContent>, withNotes?: string) => {
    sessionStorage.setItem(NEW_LESSON_KEY, JSON.stringify({ draft: { studentIds: ids, content: { ...content, date } }, ...(withNotes ? { notes: withNotes } : {}) }));
    router.push('/admin/lessons/new?from=ai');
  };

  async function generate() {
    const first = chosen[0];
    if (!first) return toast('Choose a student', 'error');
    if (!notes.trim()) return toast('Paste your lesson notes', 'error');
    setBusy(true);
    try {
      const content = await teacherApi().call('post_teacher_ai_lesson', { body: { studentId: first.id, notes }, idempotencyKey: newId() });
      open(content, notes);
    } catch (e) {
      toast(errorText(e), 'error');
      setBusy(false);
    }
  }

  return (
    <>
      <PageTitle title="AI Lesson Assistant" subtitle="Turn your notes into a lesson in a couple of minutes. You check everything before publishing." />
      {students.isPending ? (
        <Loading rows={3} height="h-24" />
      ) : students.isError ? (
        <Failed error={students.error} />
      ) : (
        <div className="grid gap-6 xl:grid-cols-[1fr_320px]">
          <Panel title="Create Lesson">
            <div className="space-y-5">
              <Field label="Student or students">
                <StudentPicker students={students.data.filter((s) => s.profile.active)} value={ids} onChange={setIds} />
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Lesson date">
                  <TextInput type="date" value={date} onChange={(e) => setDate(e.target.value)} />
                </Field>
                <Field label="Explanations and translations" hint="Taken from the student profile, together with the level">
                  <TextInput readOnly value={chosen.length ? `${natives.map((n) => LANGUAGE[n]).join(' / ')} · ${[...new Set(chosen.map((s) => s.profile.level))].join(', ')}` : '—'} />
                </Field>
              </div>
              {natives.length > 1 && <p className="text-sm text-danger">These students have different native languages. A shared lesson cannot be published: create one lesson per language.</p>}
              <Field label="Lesson notes">
                <TextArea value={notes} onChange={(e) => setNotes(e.target.value)} className="min-h-48" maxLength={10000} placeholder={EXAMPLE} data-testid="ai-notes" />
              </Field>
              <div className="flex flex-wrap items-center gap-2">
                <Button onClick={() => void generate()} disabled={busy || !ids.length || !notes.trim()} data-testid="ai-generate">
                  {busy ? <Loader2 className="animate-spin" /> : <Sparkles />} Generate lesson
                </Button>
                <Button variant="outline" onClick={() => open(blankContent(date))} disabled={!ids.length}>
                  <FilePlus2 /> Start from scratch
                </Button>
                <Button variant="ghost" onClick={() => setNotes(EXAMPLE)}>
                  Use an example
                </Button>
                <Button variant="ghost" disabled title="Voice notes need the transcription service (stage 8)">
                  <Mic /> Voice note
                </Button>
              </div>
            </div>
          </Panel>
          <Panel title="How it works">
            <ul className="space-y-3 text-sm text-muted-foreground">
              <li>The assistant writes the title, summary, takeaways, grammar, typical mistakes, new words with translations and homework.</li>
              <li>If your notes say nothing about a section, it stays empty: the assistant never invents what happened in the lesson.</li>
              <li>Only the notes, level and language are used. Names and other personal data are not sent.</li>
              <li>Nothing is published automatically. You edit, preview and publish yourself.</li>
            </ul>
            <p className="mt-4 flex gap-2 rounded-xl bg-info-soft p-3 text-xs text-info">
              <Info className="size-4 shrink-0" /> Demo: an offline generator with a small dictionary stands in for the AI service. The real model is connected in stage 8.
            </p>
          </Panel>
        </div>
      )}
    </>
  );
}
