'use client';

import { ChevronDown, ClipboardPaste, Plus, RefreshCw, Send, Trash2, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { newId } from '@/client';
import { useTeacherWrite } from '@/client/teacher-hooks';
import type { Deck, DeckInput, Term } from '@/client/types';
import { Field, Panel, Select, TextArea, TextInput } from '@/components/teacher/common';
import { useToast } from '@/components/student/toast';
import { Button } from '@/components/ui/button';
import { parsePairs } from '@/lib/pairs';
import { cn } from '@/lib/utils';
import { AssignDialog, Sendings } from './deck-assign';
import { useCabinet } from './i18n';
import { BASE } from './shell';
import { useErrorText } from './ui';

const LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const;
const MAX_ITEMS = 300;

interface Row {
  key: string;
  id?: string;
  en: string;
  translation: string;
  sense: string;
  pos: string;
  ipa: string;
  example: string;
  exampleTr: string;
  accepted: string;
  open: boolean;
}

interface State {
  title: string;
  topic: string;
  level: string;
  native: 'uk' | 'ru';
  rows: Row[];
}

const emptyRow = (): Row => ({ key: newId(), en: '', translation: '', sense: '', pos: '', ipa: '', example: '', exampleTr: '', accepted: '', open: false });

function rowOf(id: string | undefined, t: Term): Row {
  return {
    ...emptyRow(),
    ...(id ? { id } : {}),
    en: t.en,
    translation: t.translation,
    sense: t.sense ?? '',
    pos: t.pos ?? '',
    ipa: t.ipa ?? '',
    example: t.examples[0]?.en ?? '',
    exampleTr: t.examples[0]?.translation ?? '',
    accepted: (t.accepted ?? []).join(', '),
  };
}

function stateOf(deck?: Deck): State {
  if (!deck) return { title: '', topic: '', level: '', native: 'uk', rows: [emptyRow(), emptyRow(), emptyRow()] };
  return { title: deck.title, topic: deck.topic ?? '', level: deck.level ?? '', native: deck.native, rows: deck.items.map((x) => rowOf(x.id, x.term)) };
}

/** Rows without English and translation are drafts the teacher has not filled: they are not saved. */
function inputOf(s: State): DeckInput {
  const items = s.rows
    .filter((r) => r.en.trim() || r.translation.trim())
    .map((r) => {
      const term: Term = { en: r.en.trim(), translation: r.translation.trim(), examples: [] };
      if (r.sense.trim()) term.sense = r.sense.trim();
      if (r.pos.trim()) term.pos = r.pos.trim();
      if (r.ipa.trim()) term.ipa = r.ipa.trim();
      if (r.example.trim()) term.examples = [{ en: r.example.trim(), translation: r.exampleTr.trim() }];
      const accepted = r.accepted.split(',').map((a) => a.trim()).filter(Boolean);
      if (accepted.length) term.accepted = accepted;
      return { ...(r.id ? { id: r.id } : {}), term };
    });
  return {
    title: s.title.trim(),
    ...(s.topic.trim() ? { topic: s.topic.trim() } : {}),
    ...(s.level ? { level: s.level as DeckInput['level'] } : {}),
    native: s.native,
    items,
  };
}

export function DeckEditor({ deck }: { deck?: Deck }) {
  const { t } = useCabinet();
  const toast = useToast();
  const errorText = useErrorText();
  const router = useRouter();
  const create = useTeacherWrite('post_teacher_decks');
  const update = useTeacherWrite('put_teacher_decks_id');
  const remove = useTeacherWrite('delete_teacher_decks_id');
  const sync = useTeacherWrite('post_teacher_decks_id_sync');
  const [state, setState] = useState<State>(() => stateOf(deck));
  const [saved, setSaved] = useState(() => JSON.stringify(inputOf(stateOf(deck))));
  const [pasteOpen, setPasteOpen] = useState(false);
  const [paste, setPaste] = useState('');
  const [sendOpen, setSendOpen] = useState(false);
  const input = useMemo(() => inputOf(state), [state]);
  const dirty = JSON.stringify(input) !== saved;
  const busy = create.isPending || update.isPending || remove.isPending;
  const pairs = useMemo(() => parsePairs(paste), [paste]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const set = (patch: Partial<State>) => setState((s) => ({ ...s, ...patch }));
  const setRow = (key: string, patch: Partial<Row>) => setState((s) => ({ ...s, rows: s.rows.map((r) => (r.key === key ? { ...r, ...patch } : r)) }));

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const done = {
      onSuccess: (d: Deck) => {
        toast(t('deck.saved'));
        if (!deck) {
          router.replace(`${BASE}/cards/${d.id}`);
          return;
        }
        // Keep the open/closed rows; take ids (a changed meaning gets a new id) from the server.
        setState(stateOf(d));
        setSaved(JSON.stringify(inputOf(stateOf(d))));
      },
      onError: (err: Error) => toast(errorText(err), 'error'),
    };
    if (deck) update.mutate({ path: { id: deck.id }, body: input }, done);
    else create.mutate({ body: input }, done);
  };

  const addPasted = () => {
    setState((s) => {
      const filled = s.rows.filter((r) => r.en.trim() || r.translation.trim());
      return { ...s, rows: [...filled, ...pairs.map((p) => ({ ...emptyRow(), ...p }))].slice(0, MAX_ITEMS) };
    });
    setPaste('');
    setPasteOpen(false);
  };

  const del = () => {
    if (!deck || !window.confirm(t('deck.deleteConfirm', { name: deck.title }))) return;
    remove.mutate(
      { path: { id: deck.id } },
      {
        onSuccess: () => {
          toast(t('deck.deleted'));
          router.replace(`${BASE}/cards`);
        },
        onError: (err) => toast(errorText(err), 'error'),
      },
    );
  };

  return (
    <div className="space-y-6">
      {deck && deck.outdated > 0 && (
        <div role="status" className="flex flex-wrap items-center gap-3 rounded-2xl border border-warning/30 bg-warning-soft/60 px-4 py-3 text-sm">
          <span className="min-w-0 flex-1">{t('deck.outdated', { n: deck.outdated })}</span>
          <Button
            size="sm"
            variant="outline"
            disabled={sync.isPending || dirty}
            data-testid="deck-sync"
            onClick={() =>
              sync.mutate(
                { path: { id: deck.id } },
                { onSuccess: (r) => toast(t('deck.synced', { n: r.updated, skipped: r.skipped })), onError: (err) => toast(errorText(err), 'error') },
              )
            }
          >
            <RefreshCw className="size-4" /> {t('deck.sync')}
          </Button>
        </div>
      )}

      <form onSubmit={save} className="space-y-6">
        <Panel>
          <div className="grid gap-4 sm:grid-cols-[2fr_1.4fr_0.8fr_1fr]">
            <Field label={t('deck.name')} htmlFor="deck-title">
              <TextInput id="deck-title" required maxLength={120} value={state.title} onChange={(e) => set({ title: e.target.value })} autoComplete="off" />
            </Field>
            <Field label={t('deck.topic')} htmlFor="deck-topic">
              <TextInput id="deck-topic" maxLength={100} value={state.topic} onChange={(e) => set({ topic: e.target.value })} autoComplete="off" />
            </Field>
            <Field label={t('deck.level')} htmlFor="deck-level">
              <Select id="deck-level" value={state.level} onChange={(e) => set({ level: e.target.value })}>
                <option value="">—</option>
                {LEVELS.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('deck.native')} htmlFor="deck-native">
              <Select id="deck-native" value={state.native} onChange={(e) => set({ native: e.target.value as 'uk' | 'ru' })}>
                <option value="uk">{t('deck.lang.uk')}</option>
                <option value="ru">{t('deck.lang.ru')}</option>
              </Select>
            </Field>
          </div>
        </Panel>

        <Panel
          title={t('deck.items', { n: input.items.length })}
          action={
            <Button type="button" variant="outline" size="sm" onClick={() => setPasteOpen((v) => !v)} data-testid="deck-paste-toggle">
              <ClipboardPaste className="size-4" /> {t('deck.paste')}
            </Button>
          }
        >
          {pasteOpen && (
            <div className="mb-4 rounded-xl border border-border bg-muted/40 p-3">
              <p className="mb-2 text-sm text-muted-foreground">{t('deck.pasteHint')}</p>
              <TextArea value={paste} onChange={(e) => setPaste(e.target.value)} className="min-h-32 font-mono text-sm" placeholder={'look after\tдоглядати за\nachieve - досягати'} data-testid="deck-paste" aria-label={t('deck.paste')} />
              <div className="mt-2 flex items-center gap-3">
                <Button type="button" size="sm" disabled={!pairs.length} onClick={addPasted} data-testid="deck-paste-add">
                  {t('deck.pasteAdd', { n: pairs.length })}
                </Button>
                {paste.trim() && !pairs.length && <span className="text-sm text-danger">{t('deck.pasteNone')}</span>}
              </div>
            </div>
          )}

          <ol className="space-y-2" data-testid="deck-rows">
            {state.rows.map((r, i) => (
              <li key={r.key} className="rounded-xl border border-border">
                <div className="flex items-center gap-2 p-2">
                  <span className="w-6 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{i + 1}</span>
                  <TextInput value={r.en} onChange={(e) => setRow(r.key, { en: e.target.value })} placeholder={t('deck.en')} aria-label={`${t('deck.en')} ${i + 1}`} maxLength={200} className="min-w-0 flex-1" />
                  <TextInput value={r.translation} onChange={(e) => setRow(r.key, { translation: e.target.value })} placeholder={t('deck.translation')} aria-label={`${t('deck.translation')} ${i + 1}`} maxLength={200} className="min-w-0 flex-1" />
                  <Button type="button" variant="ghost" size="sm" aria-expanded={r.open} aria-label={t('deck.more')} onClick={() => setRow(r.key, { open: !r.open })}>
                    <ChevronDown className={cn('size-4 transition-transform', r.open && 'rotate-180')} />
                  </Button>
                  <Button type="button" variant="ghost" size="sm" aria-label={t('deck.removeCard')} onClick={() => setState((s) => ({ ...s, rows: s.rows.filter((x) => x.key !== r.key) }))}>
                    <X className="size-4" />
                  </Button>
                </div>
                {r.open && (
                  <div className="grid gap-3 border-t border-border p-3 sm:grid-cols-3">
                    <Field label={t('deck.sense')} hint={t('deck.senseHint')}>
                      <TextInput value={r.sense} onChange={(e) => setRow(r.key, { sense: e.target.value })} maxLength={100} />
                    </Field>
                    <Field label={t('deck.pos')}>
                      <TextInput value={r.pos} onChange={(e) => setRow(r.key, { pos: e.target.value })} maxLength={100} />
                    </Field>
                    <Field label={t('deck.ipa')}>
                      <TextInput value={r.ipa} onChange={(e) => setRow(r.key, { ipa: e.target.value })} maxLength={100} />
                    </Field>
                    <Field label={t('deck.example')} className="sm:col-span-3">
                      <TextInput value={r.example} onChange={(e) => setRow(r.key, { example: e.target.value })} maxLength={300} />
                    </Field>
                    <Field label={t('deck.exampleTr')} className="sm:col-span-3">
                      <TextInput value={r.exampleTr} onChange={(e) => setRow(r.key, { exampleTr: e.target.value })} maxLength={300} />
                    </Field>
                    <Field label={t('deck.accepted')} className="sm:col-span-3">
                      <TextInput value={r.accepted} onChange={(e) => setRow(r.key, { accepted: e.target.value })} maxLength={500} />
                    </Field>
                  </div>
                )}
              </li>
            ))}
          </ol>
          <Button type="button" variant="ghost" size="sm" className="mt-3" disabled={state.rows.length >= MAX_ITEMS} onClick={() => set({ rows: [...state.rows, emptyRow()] })}>
            <Plus className="size-4" /> {t('deck.addCard')}
          </Button>
        </Panel>

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={busy || !dirty || !input.title} data-testid="deck-save">
            {busy ? t('common.saving') : deck ? t('common.save') : t('deck.create')}
          </Button>
          {deck && (
            <Button type="button" variant="outline" disabled={dirty || deck.items.length === 0} onClick={() => setSendOpen(true)} data-testid="deck-send">
              <Send className="size-4" /> {t('deck.send')}
            </Button>
          )}
          {dirty && <span className="text-sm text-muted-foreground">{deck ? t('deck.saveFirst') : t('deck.unsaved')}</span>}
          {deck && (
            <Button type="button" variant="ghost" size="sm" className="ml-auto text-danger" onClick={del} disabled={busy}>
              <Trash2 className="size-4" /> {t('deck.delete')}
            </Button>
          )}
        </div>
      </form>

      {deck && <Sendings deck={deck} />}
      {deck && <AssignDialog deck={deck} open={sendOpen} onOpenChange={setSendOpen} />}
    </div>
  );
}
