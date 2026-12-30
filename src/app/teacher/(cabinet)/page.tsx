'use client';

import { ArrowLeft, ArrowRight, Eye, EyeOff, GripVertical, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { tkeys, useTeacherWrite, useWorkspace } from '@/client/teacher-hooks';
import { useCabinet, DATE_LOCALE, type CabinetKey } from '@/components/cabinet/i18n';
import { useErrorText } from '@/components/cabinet/ui';
import {
  AiWidget,
  FinanceWidget,
  InboxWidget,
  NextLessonWidget,
  PracticeWidget,
  QuickWidget,
  ScheduleWidget,
  TasksWidget,
  WIDGET_META,
} from '@/components/cabinet/workspace/widgets';
import { useToast } from '@/components/student/toast';
import { Button } from '@/components/ui/button';
import { DEFAULT_LAYOUTS, DEFAULT_WORKSPACE, PRESETS, layoutOf, type PresetId, type Slot, type WidgetId, type Workspace } from '@/domain/workspace';
import { cn } from '@/lib/utils';

const SPAN: Record<Slot['width'], string> = { 1: '', 2: 'md:col-span-2', 3: 'md:col-span-2 xl:col-span-3' };

function Widget({ id, width }: { id: WidgetId; width: Slot['width'] }) {
  switch (id) {
    case 'next':
      return <NextLessonWidget wide={width > 1} />;
    case 'schedule':
      return <ScheduleWidget />;
    case 'inbox':
      return <InboxWidget />;
    case 'practice':
      return <PracticeWidget />;
    case 'finance':
      return <FinanceWidget />;
    case 'tasks':
      return <TasksWidget />;
    case 'quick':
      return <QuickWidget />;
    case 'ai':
      return <AiWidget />;
  }
}

const noSubscribe = () => () => {};
/** Today and the teacher's zone as the browser sees them; empty during server render (no mismatch). */
function useToday() {
  const { locale } = useCabinet();
  return useSyncExternalStore(
    noSubscribe,
    () => {
      const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const date = new Intl.DateTimeFormat(DATE_LOCALE[locale], { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());
      const city = zone.split('/').pop()?.replace(/_/g, ' ') ?? zone;
      return `${date.charAt(0).toUpperCase()}${date.slice(1)} · ${city}`;
    },
    () => '',
  );
}

/** «Мой рабочий стол» (Lumy redesign §3): widgets in a preset the teacher can arrange; stored per teacher on the server. */
export default function WorkspacePage() {
  const { t } = useCabinet();
  const toast = useToast();
  const errorText = useErrorText();
  const qc = useQueryClient();
  const stored = useWorkspace();
  const save = useTeacherWrite('put_teacher_workspace');
  const today = useToday();
  const ws: Workspace = stored.data ? (stored.data as Workspace) : DEFAULT_WORKSPACE;
  const [draft, setDraft] = useState<Slot[] | null>(null);
  const editing = draft !== null;
  const slots = draft ?? layoutOf(ws);
  const dirty = editing && JSON.stringify(draft) !== JSON.stringify(layoutOf(ws));

  const persist = (next: Workspace, done?: () => void) => {
    qc.setQueryData(tkeys.workspace, next);
    save.mutate({ body: next }, { onSuccess: () => done?.(), onError: (e) => (toast(errorText(e), 'error'), void stored.refetch()) });
  };
  const cancel = () => {
    if (dirty && !window.confirm(t('ws.discard'))) return;
    setDraft(null);
  };
  useEffect(() => {
    if (!editing) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || (e.target as HTMLElement).closest('input,select,textarea')) return;
      if (dirty && !window.confirm(t('ws.discard'))) return;
      setDraft(null);
    };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [editing, dirty, t]);

  const move = (from: number, to: number) => {
    if (!draft || to < 0 || to >= draft.length || from === to) return;
    const next = [...draft];
    const [x] = next.splice(from, 1);
    next.splice(to, 0, x!);
    setDraft(next);
  };
  const patch = (id: WidgetId, p: Partial<Slot>) => draft && setDraft(draft.map((s) => (s.id === id ? { ...s, ...p } : s)));
  const [dragging, setDragging] = useState<number | null>(null);

  const visible = slots.filter((s) => !s.hidden);
  const hidden = slots.filter((s) => s.hidden);

  return (
    <>
      <header className="mb-7 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[30px] leading-tight font-bold tracking-tight">{t('ws.title')}</h1>
          <p className="mt-1 min-h-5 text-sm text-muted-foreground">{today}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {editing ? (
            <>
              <Button variant="ghost" size="sm" onClick={() => setDraft(DEFAULT_LAYOUTS[ws.preset].map((s) => ({ ...s })))} data-testid="ws-reset">
                <RotateCcw className="size-4" /> {t('ws.reset')}
              </Button>
              <Button variant="outline" size="sm" onClick={cancel}>
                {t('common.cancel')}
              </Button>
              <Button
                size="sm"
                disabled={save.isPending}
                data-testid="ws-done"
                onClick={() => persist({ ...ws, layouts: { ...ws.layouts, [ws.preset]: draft! } }, () => setDraft(null))}
              >
                {t('ws.done')}
              </Button>
            </>
          ) : (
            <>
              <label className="sr-only" htmlFor="ws-preset">
                {t('ws.preset')}
              </label>
              <select
                id="ws-preset"
                value={ws.preset}
                disabled={stored.isPending || save.isPending}
                onChange={(e) => persist({ ...ws, preset: e.target.value as PresetId })}
                className="h-10 rounded-xl border border-border bg-card px-3 text-sm font-medium"
                data-testid="ws-preset"
              >
                {PRESETS.map((p) => (
                  <option key={p} value={p}>
                    {t(`ws.preset.${p}` as CabinetKey)}
                  </option>
                ))}
              </select>
              <Button variant="outline" size="sm" className="h-10" onClick={() => setDraft(layoutOf(ws))} disabled={stored.isPending} data-testid="ws-customize">
                <SlidersHorizontal className="size-4" /> {t('ws.customize')}
              </Button>
            </>
          )}
        </div>
      </header>

      {editing && <p className="mb-4 rounded-xl border border-primary/30 bg-primary-soft px-4 py-3 text-sm">{t('ws.customizeHint')}</p>}

      <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3" data-testid="ws-grid">
        {visible.map((s) => {
          const index = slots.indexOf(s);
          return (
            <div
              key={s.id}
              className={cn('relative min-w-0', SPAN[s.width], editing && 'rounded-[20px] ring-2 ring-primary/40 ring-offset-4 ring-offset-background', dragging === index && 'opacity-50')}
              draggable={editing}
              onDragStart={(e) => {
                setDragging(index);
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragEnd={() => setDragging(null)}
              onDragOver={(e) => editing && e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (dragging !== null) move(dragging, index);
                setDragging(null);
              }}
              data-widget={s.id}
            >
              {editing && (
                <div className="absolute inset-x-3 top-3 z-10 flex items-center gap-1 rounded-xl border border-border bg-card/95 p-1 shadow-lg backdrop-blur">
                  <GripVertical className="size-4 cursor-grab text-muted-foreground" aria-hidden />
                  <span className="mr-auto truncate px-1 text-xs font-medium">{t(WIDGET_META[s.id].key)}</span>
                  <button type="button" className="grid size-8 place-items-center rounded-lg hover:bg-muted" aria-label={t('ws.moveEarlier', { name: t(WIDGET_META[s.id].key) })} onClick={() => move(index, index - 1)}>
                    <ArrowLeft className="size-4" />
                  </button>
                  <button type="button" className="grid size-8 place-items-center rounded-lg hover:bg-muted" aria-label={t('ws.moveLater', { name: t(WIDGET_META[s.id].key) })} onClick={() => move(index, index + 1)}>
                    <ArrowRight className="size-4" />
                  </button>
                  <select
                    aria-label={t('ws.width', { name: t(WIDGET_META[s.id].key) })}
                    value={s.width}
                    onChange={(e) => patch(s.id, { width: Number(e.target.value) as Slot['width'] })}
                    className="h-8 rounded-lg border border-border bg-card px-1.5 text-xs"
                  >
                    {[1, 2, 3].map((n) => (
                      <option key={n} value={n}>
                        {t('ws.cols', { n })}
                      </option>
                    ))}
                  </select>
                  <button type="button" className="grid size-8 place-items-center rounded-lg hover:bg-muted" aria-label={t('ws.hide', { name: t(WIDGET_META[s.id].key) })} onClick={() => patch(s.id, { hidden: true })} data-testid={`hide-${s.id}`}>
                    <EyeOff className="size-4" />
                  </button>
                </div>
              )}
              <div className={cn('h-full', editing && 'pointer-events-none select-none')} aria-hidden={editing || undefined}>
                <Widget id={s.id} width={s.width} />
              </div>
            </div>
          );
        })}
      </div>

      {editing && hidden.length > 0 && (
        <section className="mt-6 rounded-2xl border border-dashed border-border p-4" aria-labelledby="ws-hidden">
          <h2 id="ws-hidden" className="mb-3 text-sm font-semibold">
            {t('ws.hidden')}
          </h2>
          <div className="flex flex-wrap gap-2">
            {hidden.map((s) => (
              <Button key={s.id} variant="outline" size="sm" onClick={() => patch(s.id, { hidden: false })} data-testid={`show-${s.id}`}>
                <Eye className="size-4" /> {t(WIDGET_META[s.id].key)}
              </Button>
            ))}
          </div>
        </section>
      )}
      {!editing && visible.length === 0 && (
        <p className="rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">{t('ws.allHidden')}</p>
      )}
    </>
  );
}
