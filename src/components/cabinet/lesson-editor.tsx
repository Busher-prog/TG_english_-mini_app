'use client';

import { ArrowDown, ArrowUp, ClipboardPaste, Layers, Plus, Send, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isApiError, newId, teacherApi } from '@/client';
import { useDeck, useDecks, useTeacherWrite, useWorks } from '@/client/teacher-hooks';
import type { Block, Draft, Editor, Term } from '@/client/types';
import { useToast } from '@/components/student/toast';
import { Field, Panel, Select, TextArea, TextInput, td, th } from '@/components/teacher/common';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { parsePairs } from '@/lib/pairs';
import { normalize } from '@/domain/normalization';
import { cn } from '@/lib/utils';
import { AiPanel, type AiApply } from './ai-assistant';
import { FilePicker } from './attachments';
import { useCabinet, type CabinetKey } from './i18n';
import { Recipients } from './recipients';
import { BASE } from './shell';
import { useErrorText, useFormat } from './ui';
import { WorkKindIcon } from './work-ui';

export function lessonState(l: Pick<Editor, 'version' | 'publishedVersion'>): 'draft' | 'published' | 'changed' {
  if (l.publishedVersion === undefined) return 'draft';
  return l.publishedVersion === l.version ? 'published' : 'changed';
}

export function LessonBadge({ lesson }: { lesson: Pick<Editor, 'version' | 'publishedVersion'> }) {
  const { t } = useCabinet();
  const s = lessonState(lesson);
  return <Badge variant={s === 'published' ? 'success' : s === 'changed' ? 'warning' : 'muted'}>{t(`lesson.state.${s}` as CabinetKey)}</Badge>;
}

const BLOCK_KINDS: Block['kind'][] = ['summary', 'takeaways', 'grammar', 'mistakes', 'link'];
const SAVE_DELAY_MS = 800;
type SaveState = 'saved' | 'saving' | 'dirty' | 'error' | 'stale';

const termKey = (t: Term) => `${normalize(t.en)}\u0000${normalize(t.sense ?? '')}`;

/**
 * The lesson editor (TEACHER_SPEC §7): every change is saved as a draft with X-Version, so two open
 * windows cannot overwrite each other. Students see the lesson only after «Опубликовать».
 */
export function LessonEditor({ initial }: { initial: Editor }) {
  const { t } = useCabinet();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const [editor, setEditor] = useState(initial);
  const [draft, setDraft] = useState<Draft>(initial.draft);
  const [save, setSave] = useState<SaveState>('saved');
  const [error, setError] = useState('');
  const version = useRef(initial.version);
  const pending = useRef<Draft | null>(null);
  const running = useRef<Promise<void> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const publish = useTeacherWrite('post_teacher_lessons_id_publish');
  const locked = editor.publishedVersion !== undefined;

  // One PUT at a time; changes made while it runs go in the next one.
  const flush = useCallback(async (): Promise<boolean> => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    while (running.current) await running.current;
    const body = pending.current;
    if (!body) return true;
    pending.current = null;
    setSave('saving');
    let ok = true;
    running.current = (async () => {
      try {
        const next = await teacherApi().call('put_teacher_lessons_id', { path: { id: initial.id }, body, version: version.current, idempotencyKey: newId() });
        version.current = next.version;
        setEditor(next);
        setSave(pending.current ? 'dirty' : 'saved');
        setError('');
      } catch (e) {
        ok = false;
        const stale = isApiError(e) && e.code === 'STALE_DRAFT';
        setSave(stale ? 'stale' : 'error');
        setError(stale ? t('lesson.stale') : errorText(e));
        // Keep the unsaved change so the next edit or «Повторить» sends it again.
        if (!stale) pending.current ??= body;
      }
    })();
    await running.current;
    running.current = null;
    return ok;
  }, [initial.id, t, errorText]);

  const change = (next: Draft) => {
    setDraft(next);
    if (save === 'stale') return;
    pending.current = next;
    setSave('dirty');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), SAVE_DELAY_MS);
  };
  const content = (patch: Partial<Draft['content']>) => change({ ...draft, content: { ...draft.content, ...patch } });

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (pending.current || running.current) e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      // Leaving the page inside the delay still saves the last change.
      if (pending.current) void flush();
    };
  }, [flush]);

  const doPublish = async () => {
    if (!draft.content.title.trim()) return toast(t('lesson.needTitle'), 'error');
    if (!draft.studentIds.length) return toast(t('lesson.needStudents'), 'error');
    if (!(await flush())) return;
    publish.mutate(
      { path: { id: initial.id }, body: { version: version.current } },
      {
        onSuccess: (next) => {
          setEditor(next);
          toast(locked ? t('lesson.updated') : t('lesson.published'));
        },
        onError: (e) => toast(errorText(e), 'error'),
      },
    );
  };

  /** Lumi AI: sections fill empty ones of the same kind or are added; cards join the words without duplicates. */
  const applyAi = (a: AiApply) => {
    const blocks = [...draft.content.blocks];
    for (const s of a.sections) {
      const empty = blocks.findIndex((b) => b.kind === s.kind && !b.text.trim());
      if (empty >= 0) blocks[empty] = { kind: s.kind, text: s.text };
      else if (blocks.length < 30) blocks.push({ kind: s.kind, text: s.text });
    }
    const seen = new Set(draft.content.terms.map(termKey));
    const terms = [...draft.content.terms, ...a.terms.filter((x) => !seen.has(termKey(x)) && seen.add(termKey(x)))].slice(0, 200);
    content({ blocks, terms });
  };

  const state = lessonState(editor);
  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_320px]">
      <div className="min-w-0 space-y-6">
        <Panel>
          <div className="grid gap-4 sm:grid-cols-[1fr_180px]">
            <Field label={t('lesson.title')} htmlFor="lesson-title">
              <TextInput id="lesson-title" value={draft.content.title} maxLength={120} onChange={(e) => content({ title: e.target.value })} placeholder={t('lesson.titlePh')} data-testid="lesson-title" />
            </Field>
            <Field label={t('lesson.date')} htmlFor="lesson-date">
              <TextInput id="lesson-date" type="date" value={draft.content.date} onChange={(e) => e.target.value && content({ date: e.target.value })} />
            </Field>
          </div>
        </Panel>

        <Panel title={t('lesson.students')}>
          <Recipients studentIds={draft.studentIds} groupIds={[]} expandGroups disabled={locked} onChange={(r) => change({ ...draft, studentIds: r.studentIds })} />
          {locked && <p className="mt-3 text-xs text-muted-foreground">{t('lesson.recipientsLocked')}</p>}
        </Panel>

        <Panel title={t('lesson.blocks')}>
          <Blocks blocks={draft.content.blocks} onChange={(blocks) => content({ blocks })} />
        </Panel>

        <Panel title={t('lesson.words', { n: draft.content.terms.length })}>
          <Words terms={draft.content.terms} onChange={(terms) => content({ terms })} />
        </Panel>

        <Panel title={t('lesson.files')}>
          <FilePicker fileIds={draft.content.fileIds} onChange={(fileIds) => content({ fileIds })} />
        </Panel>
      </div>

      <aside className="space-y-4 xl:sticky xl:top-20 xl:self-start">
        <Panel>
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <LessonBadge lesson={editor} />
              <span className={cn('text-xs', save === 'error' || save === 'stale' ? 'text-danger' : 'text-muted-foreground')} data-testid="lesson-save" aria-live="polite">
                {t(`lesson.save.${save}` as CabinetKey)}
              </span>
            </div>
            {error && (
              <p role="alert" className="text-xs text-danger">
                {error}
              </p>
            )}
            {save === 'error' && (
              <Button variant="outline" size="sm" className="w-full" onClick={() => void flush()}>
                {t('common.retry')}
              </Button>
            )}
            {save === 'stale' && (
              <Button variant="outline" size="sm" className="w-full" onClick={() => window.location.reload()}>
                {t('lesson.reload')}
              </Button>
            )}
            {editor.publishedAt && <p className="text-xs text-muted-foreground">{t('lesson.publishedAt', { date: fmt.dateTime(editor.publishedAt) })}</p>}
            <Button className="w-full" onClick={() => void doPublish()} disabled={publish.isPending || save === 'stale' || state === 'published'} data-testid="lesson-publish">
              <Send className="size-4" /> {locked ? t('lesson.publishChanges') : t('lesson.publish')}
            </Button>
            <p className="text-xs text-muted-foreground">{locked ? t('lesson.publishAgainHint') : t('lesson.publishHint')}</p>
          </div>
        </Panel>
        <AiPanel lessonId={initial.id} studentIds={draft.studentIds} onApply={applyAi} />
        <LessonWorks lessonId={initial.id} />
      </aside>
    </div>
  );
}

function Blocks({ blocks, onChange }: { blocks: Block[]; onChange: (b: Block[]) => void }) {
  const { t } = useCabinet();
  const [kind, setKind] = useState<Block['kind']>('summary');
  const set = (i: number, patch: Partial<Block>) => onChange(blocks.map((b, j) => (j === i ? { ...b, ...patch } : b)));
  const move = (i: number, d: -1 | 1) => {
    const next = [...blocks];
    const [b] = next.splice(i, 1);
    next.splice(i + d, 0, b!);
    onChange(next);
  };
  return (
    <div className="space-y-3">
      {blocks.length === 0 && <p className="text-sm text-muted-foreground">{t('lesson.blocksEmpty')}</p>}
      {blocks.map((b, i) => (
        <div key={i} className="rounded-xl border border-border p-3" data-testid="lesson-block">
          <div className="mb-2 flex items-center gap-1">
            <span className="mr-auto text-sm font-medium">{t(`lesson.block.${b.kind}` as CabinetKey)}</span>
            <Button type="button" variant="ghost" size="icon" aria-label={t('lesson.up')} disabled={i === 0} onClick={() => move(i, -1)}>
              <ArrowUp className="size-4" />
            </Button>
            <Button type="button" variant="ghost" size="icon" aria-label={t('lesson.down')} disabled={i === blocks.length - 1} onClick={() => move(i, 1)}>
              <ArrowDown className="size-4" />
            </Button>
            <Button type="button" variant="ghost" size="icon" aria-label={t('common.delete')} onClick={() => onChange(blocks.filter((_, j) => j !== i))}>
              <Trash2 className="size-4" />
            </Button>
          </div>
          {b.kind === 'link' && (
            <TextInput className="mb-2" type="url" value={b.url ?? ''} onChange={(e) => set(i, { url: e.target.value })} placeholder="https://" aria-label={t('lesson.url')} />
          )}
          <TextArea
            value={b.text}
            maxLength={5000}
            onChange={(e) => set(i, { text: e.target.value })}
            className={b.kind === 'link' ? 'min-h-12' : 'min-h-24'}
            placeholder={t(b.kind === 'link' ? 'lesson.linkTitle' : 'lesson.blockPh')}
            aria-label={t(`lesson.block.${b.kind}` as CabinetKey)}
          />
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        <Select value={kind} onChange={(e) => setKind(e.target.value as Block['kind'])} className="w-auto" aria-label={t('lesson.blockKind')}>
          {BLOCK_KINDS.map((k) => (
            <option key={k} value={k}>
              {t(`lesson.block.${k}` as CabinetKey)}
            </option>
          ))}
        </Select>
        <Button type="button" variant="outline" size="sm" disabled={blocks.length >= 20} onClick={() => onChange([...blocks, kind === 'link' ? { kind, text: '', url: '' } : { kind, text: '' }])} data-testid="lesson-add-block">
          <Plus className="size-4" /> {t('lesson.addBlock')}
        </Button>
      </div>
    </div>
  );
}

function Words({ terms, onChange }: { terms: Term[]; onChange: (t: Term[]) => void }) {
  const { t } = useCabinet();
  const [paste, setPaste] = useState('');
  const [open, setOpen] = useState<'paste' | 'deck' | null>(null);
  const [deckId, setDeckId] = useState('');
  const decks = useDecks();
  const deck = useDeck(deckId);
  const pairs = useMemo(() => parsePairs(paste), [paste]);

  const add = (more: Term[]) => {
    const seen = new Set(terms.map(termKey));
    const fresh = more.filter((x) => {
      const k = termKey(x);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    onChange([...terms, ...fresh].slice(0, 200));
    return fresh.length;
  };

  return (
    <div className="space-y-3">
      {terms.length > 0 ? (
        <div className="max-h-80 overflow-auto rounded-xl border border-border">
          <table className="w-full text-sm" data-testid="lesson-words">
            <thead className="sticky top-0 bg-card">
              <tr className="border-b border-border">
                <th className={th}>English</th>
                <th className={th}>{t('lesson.translation')}</th>
                <th className={th} />
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {terms.map((x, i) => (
                <tr key={termKey(x)}>
                  <td className={cn(td, 'py-2 font-medium')}>{x.en}</td>
                  <td className={cn(td, 'py-2')}>{x.translation}</td>
                  <td className={cn(td, 'py-2 text-right')}>
                    <Button type="button" variant="ghost" size="icon" aria-label={t('common.delete')} onClick={() => onChange(terms.filter((_, j) => j !== i))}>
                      <Trash2 className="size-4" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{t('lesson.wordsEmpty')}</p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => setOpen(open === 'paste' ? null : 'paste')} data-testid="lesson-paste-toggle">
          <ClipboardPaste className="size-4" /> {t('deck.paste')}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => setOpen(open === 'deck' ? null : 'deck')}>
          <Layers className="size-4" /> {t('lesson.fromSet')}
        </Button>
      </div>
      {open === 'paste' && (
        <div className="rounded-xl border border-border p-3">
          <p className="mb-2 text-sm text-muted-foreground">{t('deck.pasteHint')}</p>
          <TextArea value={paste} onChange={(e) => setPaste(e.target.value)} className="min-h-28 font-mono text-sm" placeholder={'look after\tдоглядати за\nachieve - досягати'} data-testid="lesson-paste" aria-label={t('deck.paste')} />
          <Button
            type="button"
            size="sm"
            className="mt-2"
            disabled={!pairs.length}
            data-testid="lesson-paste-add"
            onClick={() => {
              add(pairs.map((p) => ({ ...p, examples: [] })));
              setPaste('');
              setOpen(null);
            }}
          >
            {t('deck.pasteAdd', { n: pairs.length })}
          </Button>
        </div>
      )}
      {open === 'deck' && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border p-3">
          <Select value={deckId} onChange={(e) => setDeckId(e.target.value)} className="w-auto min-w-48" aria-label={t('lesson.fromSet')}>
            <option value="">{t('work.pickSet')}</option>
            {(decks.data ?? []).map((d) => (
              <option key={d.id} value={d.id}>
                {d.title} ({d.itemCount})
              </option>
            ))}
          </Select>
          <Button
            type="button"
            size="sm"
            disabled={!deck.data}
            onClick={() => {
              add(deck.data!.items.map((x) => x.term));
              setOpen(null);
            }}
          >
            {t('lesson.addFromSet', { n: deck.data?.items.length ?? 0 })}
          </Button>
        </div>
      )}
    </div>
  );
}

/** Several assignments can belong to one lesson; they are made in the builder. */
function LessonWorks({ lessonId }: { lessonId: string }) {
  const { t } = useCabinet();
  const works = useWorks();
  const list = (works.data ?? []).filter((w) => w.lessonId === lessonId);
  return (
    <Panel
      title={t('lesson.works')}
      action={
        <Button asChild variant="ghost" size="sm">
          <Link href={`${BASE}/assignments/new?lessonId=${lessonId}`} data-testid="lesson-add-work">
            <Plus className="size-4" /> {t('lesson.addWork')}
          </Link>
        </Button>
      }
    >
      {list.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('lesson.worksEmpty')}</p>
      ) : (
        <ul className="space-y-2">
          {list.map((w) => (
            <li key={w.id}>
              <Link href={`${BASE}/assignments/${w.id}`} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-muted">
                <WorkKindIcon kind={w.kind} />
                <span className="min-w-0 flex-1 truncate">{w.title}</span>
                {w.toReview > 0 && <Badge variant="warning">{w.toReview}</Badge>}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
