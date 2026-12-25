'use client';

import { AlertTriangle, Send } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useAssignPreview, useDecks, useTeacherLessons, useTeacherWrite } from '@/client/teacher-hooks';
import type { WorkInput, WorkKind } from '@/client/types';
import { useToast } from '@/components/student/toast';
import { Field, Panel, Select, TextArea, TextInput } from '@/components/teacher/common';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { FilePicker } from './attachments';
import { useCabinet, type CabinetKey } from './i18n';
import { Recipients } from './recipients';
import { BASE } from './shell';
import { useErrorText } from './ui';
import { WORK_KINDS, WorkKindIcon } from './work-ui';

const DAY_MS = 24 * 3_600_000;

export interface BuilderStart {
  kind: WorkKind;
  title: string;
  instructions: string;
  fileIds: string[];
  deckId: string;
  passPercent: number;
  lessonId: string;
  studentIds: string[];
  groupIds: string[];
}

export const emptyStart = (): BuilderStart => ({ kind: 'text', title: '', instructions: '', fileIds: [], deckId: '', passPercent: 80, lessonId: '', studentIds: [], groupIds: [] });

/** Local date/time input value → ISO in the teacher's time zone. */
const toIso = (v: string) => (v ? new Date(v).toISOString() : undefined);

/**
 * The assignment builder (TEACHER_SPEC §7): kind, text and materials, recipients, opening and due
 * dates, the completion condition. A template saves the same thing without issuing it.
 */
export function WorkBuilder({ start }: { start: BuilderStart }) {
  const { t } = useCabinet();
  const router = useRouter();
  const toast = useToast();
  const errorText = useErrorText();
  const create = useTeacherWrite('post_teacher_works');
  const decks = useDecks();
  const lessons = useTeacherLessons();
  const [f, setF] = useState(start);
  const [due, setDue] = useState('');
  const [opens, setOpens] = useState('');
  const [later, setLater] = useState(false);
  const [now] = useState(() => Date.now());
  const set = (patch: Partial<BuilderStart>) => setF((x) => ({ ...x, ...patch }));
  const deckKind = f.kind === 'cards' || f.kind === 'test';
  const dueAt = due ? new Date(`${due}T23:59:00`) : null;
  const opensAt = later && opens ? new Date(opens) : null;
  const daysLeft = dueAt ? Math.max(1, Math.ceil((dueAt.getTime() - (opensAt?.getTime() ?? now)) / DAY_MS)) : null;
  const preview = useAssignPreview(deckKind ? f.deckId : '', deckKind && f.deckId ? f.studentIds : [], deckKind && f.deckId ? f.groupIds : []);
  const overLimit = daysLeft !== null ? (preview.data?.students ?? []).filter((r) => r.new > r.dailyLimit * daysLeft) : [];
  const mismatch = (preview.data?.students ?? []).filter((r) => r.languageMismatch);

  const submit = (template: boolean) => {
    if (!f.title.trim()) return toast(t('work.needTitle'), 'error');
    if (deckKind && !f.deckId) return toast(t('work.needSet'), 'error');
    if (!deckKind && !f.instructions.trim()) return toast(t('work.needInstructions'), 'error');
    if (!template && f.studentIds.length + f.groupIds.length === 0) return toast(t('work.needStudents'), 'error');
    const body: WorkInput = {
      kind: f.kind,
      title: f.title.trim(),
      instructions: f.instructions.trim(),
      fileIds: f.fileIds,
      studentIds: template ? [] : f.studentIds,
      groupIds: template ? [] : f.groupIds,
      ...(deckKind ? { deckId: f.deckId } : {}),
      ...(f.kind === 'test' ? { passPercent: f.passPercent } : {}),
      ...(f.lessonId ? { lessonId: f.lessonId } : {}),
      ...(!template && dueAt ? { dueAt: dueAt.toISOString() } : {}),
      ...(!template && opensAt ? { opensAt: toIso(opens)! } : {}),
      ...(template ? { template: true } : {}),
    };
    create.mutate(
      { body },
      {
        onSuccess: (w) => {
          toast(template ? t('work.templateSaved') : t('work.sent'));
          router.push(template ? `${BASE}/assignments?tab=templates` : `${BASE}/assignments/${w.id}`);
        },
        onError: (e) => toast(errorText(e), 'error'),
      },
    );
  };

  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_320px]">
      <div className="min-w-0 space-y-6">
        <Panel title={t('work.kind')}>
          <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-5" role="radiogroup" aria-label={t('work.kind')}>
            {WORK_KINDS.map((k) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={f.kind === k}
                data-testid={`kind-${k}`}
                onClick={() => set({ kind: k })}
                className={cn('rounded-xl border p-3 text-left transition-colors', f.kind === k ? 'border-primary bg-primary-soft/60' : 'border-border hover:bg-muted/50')}
              >
                <span className="flex items-center gap-2 text-sm font-semibold">
                  <WorkKindIcon kind={k} className={f.kind === k ? 'text-primary' : undefined} />
                  {t(`work.kind.${k}` as CabinetKey)}
                </span>
                <span className="mt-1 block text-xs text-muted-foreground">{t(`work.kindHint.${k}` as CabinetKey)}</span>
              </button>
            ))}
          </div>
        </Panel>

        <Panel>
          <div className="space-y-4">
            <Field label={t('work.title')} htmlFor="work-title">
              <TextInput id="work-title" value={f.title} maxLength={120} onChange={(e) => set({ title: e.target.value })} placeholder={t('work.titlePh')} data-testid="work-title" />
            </Field>
            {deckKind && (
              <div className="grid gap-4 sm:grid-cols-[1fr_160px]">
                <Field label={t('work.set')} htmlFor="work-deck">
                  <Select
                    id="work-deck"
                    value={f.deckId}
                    data-testid="work-deck"
                    onChange={(e) => {
                      const d = decks.data?.find((x) => x.id === e.target.value);
                      set({ deckId: e.target.value, ...(d && !f.title.trim() ? { title: d.title } : {}) });
                    }}
                  >
                    <option value="">{t('work.pickSet')}</option>
                    {(decks.data ?? []).map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.title} ({d.itemCount})
                      </option>
                    ))}
                  </Select>
                </Field>
                {f.kind === 'test' && (
                  <Field label={t('work.pass')} htmlFor="work-pass">
                    <TextInput id="work-pass" type="number" min={1} max={100} value={f.passPercent} onChange={(e) => set({ passPercent: Math.min(100, Math.max(1, Number(e.target.value) || 80)) })} />
                  </Field>
                )}
              </div>
            )}
            {deckKind && <p className="text-xs text-muted-foreground">{t(f.kind === 'test' ? 'work.criterion.test' : 'work.criterion.cards', { n: f.passPercent })}</p>}
            <Field label={deckKind ? t('work.noteOptional') : t('work.instructions')} htmlFor="work-text">
              <TextArea id="work-text" value={f.instructions} maxLength={5000} onChange={(e) => set({ instructions: e.target.value })} className="min-h-32" placeholder={t(`work.instructionsPh.${f.kind}` as CabinetKey)} data-testid="work-instructions" />
            </Field>
            <Field label={t('lesson.files')}>
              <FilePicker fileIds={f.fileIds} onChange={(fileIds) => set({ fileIds })} />
            </Field>
            <Field label={t('work.lesson')} htmlFor="work-lesson">
              <Select id="work-lesson" value={f.lessonId} onChange={(e) => set({ lessonId: e.target.value })}>
                <option value="">{t('work.noLesson')}</option>
                {(lessons.data ?? []).map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.draft.content.title || t('lesson.untitled')} · {l.draft.content.date}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        </Panel>

        <Panel title={t('work.recipients')}>
          <Recipients studentIds={f.studentIds} groupIds={f.groupIds} onChange={(r) => set(r)} />
          {mismatch.length > 0 && <p className="mt-3 text-sm text-danger">{t('work.langMismatch', { names: mismatch.map((r) => r.name).join(', ') })}</p>}
        </Panel>
      </div>

      <aside className="space-y-4 xl:sticky xl:top-20 xl:self-start">
        <Panel>
          <div className="space-y-4">
            <Field label={t('work.due')} htmlFor="work-due">
              <TextInput id="work-due" type="date" value={due} min={new Date(now).toLocaleDateString('sv-SE')} onChange={(e) => setDue(e.target.value)} data-testid="work-due" />
            </Field>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={later} onChange={(e) => setLater(e.target.checked)} className="size-4 accent-primary" data-testid="work-later" />
              {t('work.openLater')}
            </label>
            {later && (
              <Field label={t('work.opens')} htmlFor="work-opens">
                <TextInput id="work-opens" type="datetime-local" value={opens} onChange={(e) => setOpens(e.target.value)} data-testid="work-opens" />
              </Field>
            )}
            {overLimit.length > 0 && (
              <p className="flex items-start gap-1.5 rounded-xl bg-warning-soft px-3 py-2 text-xs text-warning" data-testid="work-limit-warning">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                {t('work.limitWarn', { names: overLimit.map((r) => r.name).join(', ') })}
              </p>
            )}
            <Button className="w-full" disabled={create.isPending || mismatch.length > 0} onClick={() => submit(false)} data-testid="work-send">
              <Send className="size-4" /> {t('work.send')}
            </Button>
            <Button variant="outline" className="w-full" disabled={create.isPending} onClick={() => submit(true)} data-testid="work-template">
              {t('work.saveTemplate')}
            </Button>
            <p className="text-xs text-muted-foreground">{t('work.notifyHint')}</p>
          </div>
        </Panel>
      </aside>
    </div>
  );
}
