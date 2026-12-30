'use client';

import { Check, FileUp, Loader2, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { useAiDrafts, usePlan, useStudents, useTeacherWrite } from '@/client/teacher-hooks';
import type { AiCard, AiDraft, Block, Term } from '@/client/types';
import { readTranscript, scrubTranscript, type Hidden } from '@/domain/ai/transcript';
import { useToast } from '@/components/student/toast';
import { Field, Panel, Select, TextArea, TextInput, fullName } from '@/components/teacher/common';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Sheet, DrawerContent } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';
import { useCabinet, type CabinetKey } from './i18n';
import { useErrorText, useFormat } from './ui';

/**
 * Lumi AI in the lesson editor (TEACHER_SPEC §6): transcript in, a draft out. The teacher sees what
 * is hidden before sending, waits while it is made, then picks sections and cards for the lesson.
 * Adding to the lesson changes only the draft of the lesson: students get it when it is published.
 */

export interface AiApply {
  sections: Pick<Block, 'kind' | 'text'>[];
  terms: Term[];
}

const HIDDEN: Hidden[] = ['name', 'email', 'phone', 'link', 'card', 'handle'];

export function toTerm(c: AiCard): Term {
  return {
    en: c.en,
    translation: c.translation,
    ...(c.sense ? { sense: c.sense } : {}),
    ...(c.pos ? { pos: c.pos } : {}),
    examples: c.example?.en ? [{ en: c.example.en, translation: c.example.translation }] : [],
  };
}

export function AiPanel({ lessonId, studentIds, onApply }: { lessonId: string; studentIds: string[]; onApply: (a: AiApply) => void }) {
  const { t } = useCabinet();
  const drafts = useAiDrafts(lessonId);
  const [open, setOpen] = useState(false);
  const latest = drafts.data?.[0];
  const busy = latest && (latest.status === 'queued' || latest.status === 'running');
  return (
    <Panel>
      <div className="space-y-3" data-testid="ai-panel">
        <p className="flex items-center gap-2 font-semibold">
          <Sparkles className="size-4 text-primary" /> Lumi AI
        </p>
        <p className="text-xs text-muted-foreground">{t('ai.panelHint')}</p>
        {latest && (
          <p className="text-xs" data-testid="ai-latest">
            {busy ? <Loader2 className="mr-1 inline size-3 animate-spin" /> : null}
            {t(`ai.status.${latest.status}` as CabinetKey)}
          </p>
        )}
        <Button variant="outline" className="w-full" onClick={() => setOpen(true)} data-testid="ai-open">
          <Sparkles className="size-4" /> {latest?.status === 'ready' ? t('ai.openDraft') : t('ai.fromTranscript')}
        </Button>
      </div>
      <Sheet open={open} onOpenChange={setOpen}>
        <DrawerContent title={t('ai.title')} description={t('ai.subtitle')} className="max-w-3xl">
          {open && <AiFlow lessonId={lessonId} studentIds={studentIds} drafts={drafts.data ?? []} onApply={(a) => (onApply(a), setOpen(false))} />}
        </DrawerContent>
      </Sheet>
    </Panel>
  );
}

function AiFlow({ lessonId, studentIds, drafts, onApply }: { lessonId: string; studentIds: string[]; drafts: AiDraft[]; onApply: (a: AiApply) => void }) {
  const latest = drafts[0];
  const [fresh, setFresh] = useState(false);
  const hasReady = drafts.some((d) => d.status === 'ready');
  if (latest && !fresh) {
    if (latest.status === 'queued' || latest.status === 'running') return <Waiting draft={latest} />;
    if (latest.status === 'ready') return <Review draft={latest} onApply={onApply} onAgain={() => setFresh(true)} />;
    if (latest.status === 'failed') return <Failed draft={latest} onNew={() => setFresh(true)} />;
  }
  return <Start lessonId={lessonId} studentIds={studentIds} regenerate={hasReady} onStarted={() => setFresh(false)} />;
}

function Start({ lessonId, studentIds, regenerate, onStarted }: { lessonId: string; studentIds: string[]; regenerate: boolean; onStarted: () => void }) {
  const { t } = useCabinet();
  const toast = useToast();
  const errorText = useErrorText();
  const students = useStudents();
  const plan = usePlan();
  const create = useTeacherWrite('post_teacher_ai_drafts');
  const [studentId, setStudentId] = useState(studentIds[0] ?? '');
  const [text, setText] = useState('');
  const [instruction, setInstruction] = useState('');
  const [again, setAgain] = useState(false);
  const chosen = students.data?.filter((s) => studentIds.includes(s.id)) ?? [];
  const student = chosen.find((s) => s.id === studentId);
  const names = student ? [student.profile.firstName, student.profile.lastName ?? ''].filter(Boolean) : [];
  // Cheap enough to run on every keystroke; the server applies the same cleaning again.
  const scrubbed = scrubTranscript(text, names);
  const hidden = HIDDEN.filter((k) => scrubbed.hidden[k] > 0);
  const left = plan.data ? Math.max(0, plan.data.ai.limit - plan.data.ai.used) + plan.data.ai.purchased : null;

  if (!studentIds.length) return <p className="text-sm text-muted-foreground">{t('ai.needStudent')}</p>;

  const file = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 2_000_000) return toast(t('ai.fileTooBig'), 'error');
    setText(readTranscript(await f.text(), f.name));
  };
  const submit = () =>
    create.mutate(
      { body: { lessonId, studentId, transcript: text, ...(instruction.trim() ? { instruction: instruction.trim() } : {}), ...(regenerate ? { regenerate: true } : {}) } },
      { onSuccess: () => onStarted(), onError: (e) => toast(errorText(e), 'error') },
    );

  return (
    <div className="space-y-4" data-testid="ai-start">
      {chosen.length > 1 && (
        <Field label={t('ai.student')} htmlFor="ai-student" hint={t('ai.studentHint')}>
          <Select id="ai-student" value={studentId} onChange={(e) => setStudentId(e.target.value)}>
            {chosen.map((s) => (
              <option key={s.id} value={s.id}>
                {fullName(s.profile)}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <Field label={t('ai.transcript')} htmlFor="ai-text" hint={t('ai.transcriptHint')}>
        <TextArea id="ai-text" rows={10} value={text} onChange={(e) => setText(e.target.value)} placeholder={t('ai.transcriptPh')} data-testid="ai-text" />
      </Field>
      <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
        <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-primary hover:underline">
          <FileUp className="size-4" /> {t('ai.upload')}
          <input type="file" accept=".txt,.srt,.vtt,text/plain,text/vtt" className="sr-only" onChange={(e) => void file(e.target.files?.[0])} data-testid="ai-file" />
        </label>
        <span>{t('ai.chars', { n: text.trim().length })}</span>
      </div>
      {text.trim() && (
        <div className="rounded-xl border border-border bg-muted/40 p-3 text-xs" data-testid="ai-privacy">
          <p className="font-medium">{hidden.length ? t('ai.willHide') : t('ai.nothingToHide')}</p>
          {hidden.length > 0 && <p className="mt-1 text-muted-foreground">{hidden.map((k) => t(`ai.hidden.${k}` as CabinetKey, { n: scrubbed.hidden[k] })).join(' · ')}</p>}
          <p className="mt-1 text-muted-foreground">{t('ai.privacy')}</p>
        </div>
      )}
      <Field label={t('ai.instruction')} htmlFor="ai-wish">
        <TextInput id="ai-wish" maxLength={500} value={instruction} onChange={(e) => setInstruction(e.target.value)} placeholder={t('ai.instructionPh')} />
      </Field>
      {regenerate && (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5 size-4 accent-primary" checked={again} onChange={(e) => setAgain(e.target.checked)} data-testid="ai-again" />
          {t('ai.regenerateConfirm')}
        </label>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={submit} disabled={create.isPending || text.trim().length < 20 || (regenerate && !again) || !studentId} data-testid="ai-start-btn">
          <Sparkles className="size-4" /> {t('ai.start')}
        </Button>
        <span className="text-xs text-muted-foreground">{left === null ? t('ai.costOne') : t('ai.costLeft', { n: left })}</span>
      </div>
    </div>
  );
}

function Waiting({ draft }: { draft: AiDraft }) {
  const { t } = useCabinet();
  const toast = useToast();
  const errorText = useErrorText();
  const cancel = useTeacherWrite('post_teacher_ai_drafts_id_cancel');
  return (
    <div className="flex flex-col items-center gap-3 py-12 text-center" data-testid="ai-waiting">
      <Loader2 className="size-8 animate-spin text-primary" />
      <p className="font-medium">{t(`ai.status.${draft.status}` as CabinetKey)}</p>
      <p className="max-w-sm text-sm text-muted-foreground">{t('ai.waitHint')}</p>
      {draft.status === 'queued' && (
        <Button variant="ghost" size="sm" disabled={cancel.isPending} onClick={() => cancel.mutate({ path: { id: draft.id } }, { onError: (e) => toast(errorText(e), 'error') })}>
          {t('ai.cancel')}
        </Button>
      )}
    </div>
  );
}

function Failed({ draft, onNew }: { draft: AiDraft; onNew: () => void }) {
  const { t } = useCabinet();
  const toast = useToast();
  const errorText = useErrorText();
  const retry = useTeacherWrite('post_teacher_ai_drafts_id_retry');
  return (
    <div className="space-y-4 py-6" data-testid="ai-failed">
      <p className="font-medium">{draft.error === 'cancelled' ? t('ai.status.cancelled') : t('ai.failed')}</p>
      <p className="text-sm text-muted-foreground">{t('ai.failedHint')}</p>
      <div className="flex flex-wrap gap-2">
        {draft.canRetry && (
          <Button disabled={retry.isPending} onClick={() => retry.mutate({ path: { id: draft.id } }, { onError: (e) => toast(errorText(e), 'error') })} data-testid="ai-retry">
            {t('ai.retry')}
          </Button>
        )}
        <Button variant="outline" onClick={onNew}>
          {t('ai.newText')}
        </Button>
      </div>
    </div>
  );
}

const GROUPS: AiCard['status'][] = ['new', 'check', 'exists'];

function Review({ draft, onApply, onAgain }: { draft: AiDraft; onApply: (a: AiApply) => void; onAgain: () => void }) {
  const { t } = useCabinet();
  const fmt = useFormat();
  const toast = useToast();
  const applied = useTeacherWrite('post_teacher_ai_drafts_id_applied');
  const pack = draft.result!;
  const [sections, setSections] = useState(pack.sections.map((s) => ({ ...s, on: true })));
  const [cards, setCards] = useState(pack.cards.map((c) => ({ ...c, on: c.status === 'new' })));
  const set = (i: number, patch: Partial<(typeof cards)[number]>) => setCards(cards.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const picked = cards.filter((c) => c.on && c.en.trim() && c.translation.trim());
  const pickedSections = sections.filter((s) => s.on && s.text.trim());

  const apply = () => {
    onApply({ sections: pickedSections.map(({ kind, text }) => ({ kind, text: text.trim() })), terms: picked.map((c) => toTerm({ ...c, en: c.en.trim(), translation: c.translation.trim() })) });
    applied.mutate({ path: { id: draft.id } });
    toast(t('ai.added', { n: picked.length }));
  };

  return (
    <div className="space-y-6 pb-20" data-testid="ai-review">
      <p className="text-xs text-muted-foreground">{t('ai.madeAt', { date: fmt.dateTime(draft.updatedAt) })}</p>
      {pack.teacherSummary && (
        <section className="rounded-xl bg-muted/50 p-3 text-sm">
          <p className="mb-1 text-xs font-medium text-muted-foreground">{t('ai.forYou')}</p>
          <p className="whitespace-pre-line">{pack.teacherSummary}</p>
        </section>
      )}

      {sections.length > 0 && (
        <section className="space-y-3">
          <h3 className="font-semibold">{t('ai.sections')}</h3>
          {sections.map((s, i) => (
            <div key={s.kind} className="space-y-1.5">
              <label className="flex items-center gap-2 text-sm font-medium">
                <input type="checkbox" className="size-4 accent-primary" checked={s.on} onChange={(e) => setSections(sections.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)))} />
                {t(`lesson.block.${s.kind}` as CabinetKey)}
              </label>
              <TextArea rows={3} value={s.text} disabled={!s.on} onChange={(e) => setSections(sections.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} aria-label={t(`lesson.block.${s.kind}` as CabinetKey)} />
            </div>
          ))}
        </section>
      )}

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">{t('ai.cards', { n: cards.length })}</h3>
          <div className="flex gap-2">
            <Button variant="ghost" size="sm" onClick={() => setCards(cards.map((c) => ({ ...c, on: c.status === 'new' })))}>
              {t('ai.pickNew')}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setCards(cards.map((c) => ({ ...c, on: false })))}>
              {t('ai.pickNone')}
            </Button>
          </div>
        </div>
        {cards.length === 0 && <p className="text-sm text-muted-foreground">{t('ai.noCards')}</p>}
        {GROUPS.map((g) => {
          const rows = cards.map((c, i) => ({ c, i })).filter((x) => x.c.status === g);
          if (!rows.length) return null;
          return (
            <div key={g} className="space-y-2" data-testid={`ai-group-${g}`}>
              <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                {t(`ai.group.${g}` as CabinetKey)} · {rows.length}
              </p>
              {rows.map(({ c, i }) => (
                <div key={i} className={cn('rounded-xl border p-3', c.on ? 'border-primary/50 bg-primary-soft/30' : 'border-border')} data-testid="ai-card">
                  <div className="flex items-start gap-3">
                    <input type="checkbox" className="mt-2.5 size-4 accent-primary" checked={c.on} onChange={(e) => set(i, { on: e.target.checked })} aria-label={c.en} />
                    <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-2">
                      <TextInput value={c.en} onChange={(e) => set(i, { en: e.target.value })} aria-label="English" className="h-9 font-medium" />
                      <TextInput value={c.translation} onChange={(e) => set(i, { translation: e.target.value })} aria-label={t('lesson.translation')} className="h-9" />
                    </div>
                  </div>
                  <div className="mt-2 space-y-1 pl-7 text-xs text-muted-foreground">
                    {c.sense && <p>{c.sense}</p>}
                    {c.example?.en && (
                      <p>
                        <span className="text-foreground">{c.example.en}</span>
                        {c.example.translation && ` — ${c.example.translation}`}
                      </p>
                    )}
                    {c.quote && <p className="italic">«{c.quote}»</p>}
                    <p className="flex flex-wrap gap-1.5">
                      {c.review && <Badge variant="muted">{t('ai.review')}</Badge>}
                      {c.authored && <Badge variant="muted">{t('ai.authored')}</Badge>}
                      {c.status === 'check' && <Badge variant="warning">{t('ai.checkHint')}</Badge>}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          );
        })}
      </section>

      {pack.homework && (
        <section className="rounded-xl border border-dashed border-border p-3 text-sm">
          <p className="mb-1 text-xs font-medium text-muted-foreground">{t('ai.homework')}</p>
          <p className="whitespace-pre-line">{pack.homework}</p>
          <button type="button" className="mt-2 text-xs font-medium text-primary hover:underline" onClick={() => void navigator.clipboard?.writeText(pack.homework).then(() => toast(t('ai.copied')))}>
            {t('ai.copy')}
          </button>
        </section>
      )}

      <div className="sticky bottom-0 -mx-6 flex flex-wrap items-center gap-3 border-t border-border bg-card px-6 py-3 max-sm:-mx-4 max-sm:px-4">
        <Button onClick={apply} disabled={!picked.length && !pickedSections.length} data-testid="ai-apply">
          <Check className="size-4" /> {t('ai.apply', { n: picked.length, m: pickedSections.length })}
        </Button>
        <Button variant="ghost" size="sm" onClick={onAgain}>
          {t('ai.again')}
        </Button>
        <p className="w-full text-xs text-muted-foreground">{t('ai.applyHint')}</p>
      </div>
    </div>
  );
}
