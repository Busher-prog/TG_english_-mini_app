'use client';

import { AlertCircle, CalendarDays, ChevronLeft, ChevronRight, ClipboardList, Layers, Plus, Repeat, Users, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useEvents, useGroups, useStudents, useTeacherWrite } from '@/client/teacher-hooks';
import type { CalendarEvent, Student } from '@/client/types';
import { EventDetails, EventStatusBadge, NewEventDialog, displayStatus, localDay, localHm } from '@/components/cabinet/event-dialogs';
import { DATE_LOCALE, useCabinet, type CabinetKey } from '@/components/cabinet/i18n';
import { BASE } from '@/components/cabinet/shell';
import { CabinetFailed, useErrorText, useFormat, useInBrowser } from '@/components/cabinet/ui';
import { useToast } from '@/components/student/toast';
import { Avatar, Empty, Loading, fullName } from '@/components/teacher/common';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

type View = 'day' | 'week' | 'list';
type Level = Student['profile']['level'];
const LEVELS: Level[] = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
const HOUR_PX = 76;
const FIRST_HOUR = 7;
const LAST_HOUR = 23;
const LIST_DAYS = 30;
const SNAP_MIN = 15;

/** One colour per level, the same in the grid, the filters and the details. */
export const LEVEL_TONE: Record<Level, { chip: string; dot: string }> = {
  A1: { chip: 'border-l-emerald-400 bg-emerald-500/15', dot: 'bg-emerald-400' },
  A2: { chip: 'border-l-violet-400 bg-violet-500/20', dot: 'bg-violet-400' },
  B1: { chip: 'border-l-sky-400 bg-sky-500/15', dot: 'bg-sky-400' },
  B2: { chip: 'border-l-amber-400 bg-amber-500/15', dot: 'bg-amber-400' },
  C1: { chip: 'border-l-rose-400 bg-rose-500/15', dot: 'bg-rose-400' },
  C2: { chip: 'border-l-fuchsia-400 bg-fuchsia-500/15', dot: 'bg-fuchsia-400' },
};
const NO_LEVEL = { chip: 'border-l-primary bg-primary-soft', dot: 'bg-primary' };

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const startOfWeek = (d: Date) => addDays(startOfDay(d), -((d.getDay() + 6) % 7));
const parseDay = (s: string | null) => {
  const m = s && /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : startOfDay(new Date());
};

const narrowQuery = '(max-width: 1023px)';
function useNarrow() {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(narrowQuery);
      m.addEventListener('change', cb);
      return () => m.removeEventListener('change', cb);
    },
    () => window.matchMedia(narrowQuery).matches,
    () => false,
  );
}

/** Lesson calendar (Lumy redesign §4): filters on the left, the week or day in the middle, the lesson on the right. */
export default function CalendarPage() {
  // Days and hours are the browser's: nothing date-dependent is rendered on the server.
  return useInBrowser() ? (
    <Calendar />
  ) : (
    <div className="p-5">
      <Loading rows={4} height="h-16" />
    </div>
  );
}

function Calendar() {
  const { t } = useCabinet();
  const fmt = useFormat();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const narrow = useNarrow();
  const viewParam = params.get('view');
  // On a phone the day is the default view.
  const view: View = viewParam === 'day' || viewParam === 'list' || viewParam === 'week' ? viewParam : narrow ? 'day' : 'week';
  const anchor = parseDay(params.get('date'));
  const studentId = params.get('student') ?? '';
  const groupId = params.get('group') ?? '';
  const levels = (params.get('levels') ?? '').split(',').filter((x): x is Level => LEVELS.includes(x as Level));
  const openId = params.get('event');
  const [now] = useState(() => Date.now());
  const [creating, setCreating] = useState<Date | null>(null);
  const students = useStudents();
  const groups = useGroups();

  const from = view === 'week' ? startOfWeek(anchor) : anchor;
  const days = view === 'week' ? 7 : view === 'day' ? 1 : LIST_DAYS;
  const to = addDays(from, days);
  const events = useEvents({ from: from.toISOString(), to: to.toISOString(), ...(studentId ? { studentId } : {}) });
  // Lessons of the last 30 days that are over and still planned: ask whether they took place.
  const past = useEvents({ from: new Date(now - 30 * 86_400_000).toISOString(), to: new Date(now).toISOString() });
  const toConfirm = (past.data ?? []).filter((e) => e.needsConfirmation);

  const byId = useMemo(() => new Map((students.data ?? []).map((s) => [s.id, s])), [students.data]);
  const groupMembers = useMemo(() => new Set((groups.data ?? []).find((g) => g.id === groupId)?.studentIds ?? []), [groups.data, groupId]);
  const levelOf = (e: CalendarEvent): Level | undefined => byId.get(e.attendees[0]?.studentId ?? '')?.profile.level;
  const shown = (events.data ?? []).filter((e) => {
    if (groupId && e.groupId !== groupId && !e.attendees.some((a) => groupMembers.has(a.studentId))) return false;
    if (levels.length && !e.attendees.some((a) => levels.includes(byId.get(a.studentId)?.profile.level as Level))) return false;
    return true;
  });
  const open = [...(events.data ?? []), ...toConfirm].find((e) => e.id === openId) ?? null;

  const go = (next: Partial<{ view: View; date: Date; student: string; group: string; levels: Level[]; event: string | null }>) => {
    const q = new URLSearchParams(params.toString());
    if (next.view) q.set('view', next.view);
    if (next.date) q.set('date', localDay(next.date));
    const put = (k: string, v: string | null | undefined) => {
      if (v === undefined) return;
      if (v) q.set(k, v);
      else q.delete(k);
    };
    put('student', next.student);
    put('group', next.group);
    put('levels', next.levels?.join(','));
    put('event', next.event);
    q.delete('new');
    router.replace(`${pathname}?${q.toString()}`, { scroll: false });
  };
  const step = (dir: number) => go({ date: addDays(anchor, dir * days) });
  const nextHour = () => {
    const d = new Date(now);
    d.setMinutes(0, 0, 0);
    d.setHours(d.getHours() + 1);
    return d;
  };
  // «Новый урок» in the top menu and on the workspace open the form here.
  const wantsNew = params.get('new') === '1';
  useEffect(() => {
    if (!wantsNew) return;
    const q = new URLSearchParams(params.toString());
    q.delete('new');
    router.replace(`${pathname}?${q.toString()}`, { scroll: false });
  }, [wantsNew, params, pathname, router]);
  const [newShown, setNewShown] = useState(false);
  if (wantsNew && !newShown) {
    setNewShown(true);
    setCreating(nextHour());
  } else if (!wantsNew && newShown) setNewShown(false);

  const done = shown.filter((e) => e.status === 'done').length;
  const studentsCount = (lv: Level) => new Set(shown.flatMap((e) => e.attendees.filter((a) => byId.get(a.studentId)?.profile.level === lv).map((a) => a.studentId))).size;
  const monthTitle = fmt.month(view === 'week' ? addDays(from, 3) : anchor);

  return (
    <div className="flex h-[calc(100dvh-4rem)] overflow-hidden">
      {/* Left: month, filters, summary. */}
      <aside className="w-[232px] shrink-0 overflow-y-auto border-r border-border px-4 py-5 max-lg:hidden" aria-label={t('cal.filters')}>
        <MiniMonth value={anchor} from={from} days={days} onPick={(d) => go({ date: d })} />
        <section className="mt-6 border-t border-border pt-5">
          <h2 className="mb-2 text-sm font-semibold">{t('cal.levels')}</h2>
          <ul className="space-y-1">
            {LEVELS.filter((lv) => (students.data ?? []).some((s) => s.profile.level === lv)).map((lv) => (
              <li key={lv}>
                <label className="flex cursor-pointer items-center gap-2.5 rounded-lg px-1 py-1 text-sm hover:bg-muted">
                  <input
                    type="checkbox"
                    className="size-4 accent-primary"
                    checked={levels.includes(lv)}
                    onChange={(e) => go({ levels: e.target.checked ? [...levels, lv] : levels.filter((x) => x !== lv) })}
                  />
                  <span className={cn('size-2.5 rounded-full', LEVEL_TONE[lv].dot)} aria-hidden />
                  <span className="flex-1">{lv}</span>
                  <span className="text-xs text-muted-foreground">{t('cal.studentsShort', { n: studentsCount(lv) })}</span>
                </label>
              </li>
            ))}
          </ul>
        </section>
        {(groups.data ?? []).length > 0 && (
          <section className="mt-5">
            <label htmlFor="cal-group" className="mb-2 block text-sm font-semibold">
              {t('cal.group')}
            </label>
            <select id="cal-group" value={groupId} onChange={(e) => go({ group: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-card px-2 text-sm">
              <option value="">{t('cal.allGroups')}</option>
              {(groups.data ?? []).map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </section>
        )}
        <section className="mt-5">
          <label htmlFor="cal-student" className="mb-2 block text-sm font-semibold">
            {t('cal.student')}
          </label>
          <select id="cal-student" value={studentId} onChange={(e) => go({ student: e.target.value })} className="h-9 w-full rounded-lg border border-border bg-card px-2 text-sm">
            <option value="">{t('cal.allStudents')}</option>
            {(students.data ?? [])
              .filter((s) => s.status !== 'archived')
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {fullName(s.profile)}
                </option>
              ))}
          </select>
        </section>
        <section className="mt-6 rounded-2xl border border-border bg-card p-4" data-testid="cal-summary">
          <p className="text-3xl font-bold tabular-nums">{shown.filter((e) => e.status !== 'cancelled').length}</p>
          <p className="text-sm text-muted-foreground">{t(view === 'day' ? 'cal.lessonsDay' : view === 'week' ? 'cal.lessonsWeek' : 'cal.lessonsPeriod')}</p>
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-primary" style={{ width: `${shown.length ? (done / shown.length) * 100 : 0}%` }} />
          </div>
          <p className="mt-2 text-sm text-muted-foreground">{t('cal.held', { n: done })}</p>
        </section>
        <p className="mt-4 text-xs text-muted-foreground">{t('cal.zone', { zone: Intl.DateTimeFormat().resolvedOptions().timeZone })}</p>
      </aside>

      {/* Middle: the grid. */}
      <section className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-5 py-3.5 max-sm:px-3">
          <h1 className="mr-2 text-2xl font-bold tracking-tight first-letter:uppercase max-sm:text-xl" data-testid="cal-range" aria-live="polite">
            {view === 'day' ? fmt.day(anchor) : monthTitle}
          </h1>
          <Button size="icon" variant="ghost" onClick={() => step(-1)} aria-label={t('cal.prev')}>
            <ChevronLeft className="size-4" />
          </Button>
          <Button size="icon" variant="ghost" onClick={() => step(1)} aria-label={t('cal.next')}>
            <ChevronRight className="size-4" />
          </Button>
          <Button size="sm" variant="outline" onClick={() => go({ date: startOfDay(new Date()) })}>
            {t('cal.today')}
          </Button>
          <div className="ml-auto inline-flex rounded-xl border border-border bg-card p-0.5" role="tablist" aria-label={t('cal.view')}>
            {(['week', 'day', 'list'] as View[]).map((v) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={view === v}
                onClick={() => go({ view: v })}
                className={cn('h-8 rounded-lg px-3 text-sm font-medium', view === v ? 'bg-primary-soft text-foreground' : 'text-muted-foreground hover:text-foreground')}
              >
                {t(`cal.${v}` as CabinetKey)}
              </button>
            ))}
          </div>
        </div>

        {toConfirm.length > 0 && (
          <details className="mx-5 mt-3 rounded-2xl border border-warning/40 bg-warning-soft px-4 py-2.5 max-sm:mx-3" data-testid="to-confirm">
            <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-medium">
              <AlertCircle className="size-4 text-warning" /> {t('cal.toConfirm', { n: toConfirm.length })}
              <span className="ml-auto text-xs font-normal text-muted-foreground">{t('cal.show')}</span>
            </summary>
            <p className="mt-1 text-sm text-muted-foreground">{t('cal.toConfirmHint')}</p>
            <div className="mt-3 mb-1 flex flex-wrap gap-2">
              {toConfirm.slice(0, 8).map((e) => (
                <button key={e.id} type="button" onClick={() => go({ event: e.id })} className="rounded-xl border border-border bg-card px-3 py-1.5 text-sm hover:border-primary">
                  {fmt.dateTime(e.startsAt)} · {e.title}
                </button>
              ))}
            </div>
          </details>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto">
          {events.isPending ? (
            <div className="p-5">
              <Loading rows={4} height="h-16" />
            </div>
          ) : events.isError ? (
            <div className="p-5">
              <CabinetFailed error={events.error} onRetry={() => void events.refetch()} />
            </div>
          ) : view === 'list' ? (
            <ListView events={shown} onOpen={(id) => go({ event: id })} onNew={() => setCreating(nextHour())} />
          ) : (
            <Grid
              days={Array.from({ length: days }, (_, i) => addDays(from, i))}
              events={shown}
              now={now}
              selected={openId}
              levelOf={levelOf}
              onOpen={(id) => go({ event: id })}
              onNew={setCreating}
            />
          )}
        </div>
      </section>

      {/* Right: the selected lesson; on a phone it slides over the grid. */}
      {open && (
        <aside
          className="w-[340px] shrink-0 overflow-y-auto border-l border-border bg-card px-5 py-5 max-lg:fixed max-lg:inset-y-0 max-lg:right-0 max-lg:z-40 max-lg:w-full max-lg:max-w-md max-lg:shadow-2xl"
          aria-label={t('cal.lesson')}
          data-testid="event-panel"
        >
          <EventPanel event={open} level={levelOf(open)} onClose={() => go({ event: null })} />
        </aside>
      )}

      <NewEventDialog start={creating} onClose={() => setCreating(null)} />
    </div>
  );
}

function MiniMonth({ value, from, days, onPick }: { value: Date; from: Date; days: number; onPick: (d: Date) => void }) {
  const { t, locale } = useCabinet();
  const fmt = useFormat();
  const [month, setMonth] = useState(() => new Date(value.getFullYear(), value.getMonth(), 1));
  const [shownFor, setShownFor] = useState(localDay(value));
  // Following the grid: a new date from the arrows or «Сегодня» shows its month.
  if (shownFor !== localDay(value)) {
    setShownFor(localDay(value));
    setMonth(new Date(value.getFullYear(), value.getMonth(), 1));
  }
  const start = startOfWeek(month);
  const cells = Array.from({ length: 42 }, (_, i) => addDays(start, i));
  const today = localDay(new Date());
  const inRange = (d: Date) => d >= from && d < addDays(from, days);
  const weekday = (i: number) => new Intl.DateTimeFormat(DATE_LOCALE[locale], { weekday: 'short' }).format(addDays(start, i)).slice(0, 2);
  return (
    <div>
      <div className="mb-2 flex items-center">
        <p className="flex-1 text-sm font-semibold first-letter:uppercase">{fmt.month(month)}</p>
        <button type="button" className="grid size-7 place-items-center rounded-md hover:bg-muted" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))} aria-label={t('cal.prevMonth')}>
          <ChevronLeft className="size-4" />
        </button>
        <button type="button" className="grid size-7 place-items-center rounded-md hover:bg-muted" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))} aria-label={t('cal.nextMonth')}>
          <ChevronRight className="size-4" />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-y-0.5 text-center text-xs">
        {Array.from({ length: 7 }, (_, i) => (
          <span key={i} className="py-1 text-muted-foreground">
            {weekday(i)}
          </span>
        ))}
        {cells.map((d) => (
          <button
            key={d.getTime()}
            type="button"
            onClick={() => onPick(d)}
            aria-label={fmt.day(d)}
            aria-current={localDay(d) === today ? 'date' : undefined}
            className={cn(
              'h-7 rounded-md tabular-nums hover:bg-muted',
              d.getMonth() !== month.getMonth() && 'text-muted-foreground/50',
              inRange(d) && 'bg-primary-soft',
              localDay(d) === localDay(value) && 'bg-primary font-semibold text-primary-foreground hover:bg-primary',
              localDay(d) === today && localDay(d) !== localDay(value) && 'font-semibold text-primary',
            )}
          >
            {d.getDate()}
          </button>
        ))}
      </div>
    </div>
  );
}

function who(e: CalendarEvent) {
  return e.groupName ?? (e.attendees.map((a) => a.name.split(' ')[0]).join(', ') || e.title);
}

/** A lesson being dragged: where the pointer started, where on the chip it grabbed, the slot it is over. */
type Drag = { id: string; x0: number; y0: number; grab: number; day: number; minutes: number; moved: boolean };

function Grid({
  days,
  events,
  now,
  selected,
  levelOf,
  onOpen,
  onNew,
}: {
  days: Date[];
  events: CalendarEvent[];
  now: number;
  selected: string | null;
  levelOf: (e: CalendarEvent) => Level | undefined;
  onOpen: (id: string) => void;
  onNew: (d: Date) => void;
}) {
  const { t, locale } = useCabinet();
  const fmt = useFormat();
  const hours = Array.from({ length: LAST_HOUR - FIRST_HOUR }, (_, i) => FIRST_HOUR + i);
  const today = localDay(new Date(now));
  const scroller = useRef<HTMLDivElement>(null);
  const cols = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [proposal, setProposal] = useState<{ event: CalendarEvent; start: Date } | null>(null);

  // Open on the working morning (or the current hour today).
  useEffect(() => {
    const h = Math.max(new Date(now).getHours() - 1, 8);
    scroller.current?.scrollTo({ top: (Math.min(h, 17) - FIRST_HOUR) * HOUR_PX });
  }, [now]);

  const slotAt = (clientX: number, clientY: number) => {
    const box = cols.current!.getBoundingClientRect();
    const day = Math.min(days.length - 1, Math.max(0, Math.floor(((clientX - box.left) / box.width) * days.length)));
    const raw = ((clientY - box.top) / HOUR_PX) * 60;
    const minutes = Math.min((LAST_HOUR - FIRST_HOUR) * 60 - SNAP_MIN, Math.max(0, Math.round(raw / SNAP_MIN) * SNAP_MIN));
    return { day, minutes };
  };
  const startOf = (day: number, minutes: number) => {
    const d = days[day]!;
    return new Date(d.getFullYear(), d.getMonth(), d.getDate(), FIRST_HOUR, minutes);
  };

  return (
    <div ref={scroller} className="h-full overflow-auto" data-testid="cal-grid">
      <div className="min-w-fit" style={{ minWidth: days.length > 1 ? 7 * 96 + 56 : undefined }}>
        <div className="sticky top-0 z-20 grid border-b border-border bg-background" style={{ gridTemplateColumns: `56px repeat(${days.length}, minmax(0, 1fr))` }}>
          <div className="px-2 py-3 text-[11px] text-muted-foreground">{Intl.DateTimeFormat().resolvedOptions().timeZone.split('/').pop()}</div>
          {days.map((d) => {
            const isToday = localDay(d) === today;
            return (
              <div key={d.getTime()} className={cn('flex items-center justify-center gap-2 border-l border-border py-3 text-sm', isToday && 'bg-primary-soft/40')}>
                <span className="text-muted-foreground capitalize">{new Intl.DateTimeFormat(DATE_LOCALE[locale], { weekday: 'short' }).format(d)}</span>
                <span className={cn('grid min-w-7 place-items-center rounded-full px-1 text-base font-semibold tabular-nums', isToday && 'bg-primary text-primary-foreground')}>{d.getDate()}</span>
              </div>
            );
          })}
        </div>
        <div className="grid" style={{ gridTemplateColumns: `56px 1fr` }}>
          <div>
            {hours.map((h) => (
              <div key={h} style={{ height: HOUR_PX }} className="pt-1 pr-2 text-right text-[11px] text-muted-foreground tabular-nums">
                {String(h).padStart(2, '0')}:00
              </div>
            ))}
          </div>
          <div ref={cols} className="relative grid" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}>
            {days.map((d, di) => {
              const dayEvents = events.filter((e) => localDay(new Date(e.startsAt)) === localDay(d)).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
              // Lessons that overlap share the column width.
              const lanes: CalendarEvent[][] = [];
              for (const e of dayEvents) {
                const lane = lanes.find((l) => new Date(l.at(-1)!.endsAt) <= new Date(e.startsAt));
                if (lane) lane.push(e);
                else lanes.push([e]);
              }
              return (
                <div key={d.getTime()} className={cn('relative border-l border-border', localDay(d) === today && 'bg-primary-soft/25')} style={{ height: hours.length * HOUR_PX }}>
                  {hours.map((h) => (
                    <button
                      key={h}
                      type="button"
                      aria-label={t('cal.newAt', { when: `${fmt.day(d)} ${String(h).padStart(2, '0')}:00` })}
                      onClick={() => onNew(new Date(d.getFullYear(), d.getMonth(), d.getDate(), h))}
                      className="block w-full border-t border-border/60 hover:bg-primary-soft/40 focus-visible:bg-primary-soft/50 focus-visible:outline-none"
                      style={{ height: HOUR_PX }}
                    />
                  ))}
                  {lanes.flatMap((lane, li) =>
                    lane.map((e) => {
                      const s = new Date(e.startsAt);
                      const minutes = Math.max((s.getHours() - FIRST_HOUR) * 60 + s.getMinutes(), 0);
                      const lv = levelOf(e);
                      const tone = lv ? LEVEL_TONE[lv] : NO_LEVEL;
                      const isDrag = drag?.id === e.id && drag.moved;
                      const movable = e.status === 'scheduled';
                      return (
                        <button
                          key={e.id}
                          type="button"
                          data-testid="event"
                          aria-label={`${fmt.time(e.startsAt)} ${who(e)} · ${e.lessonTitle ?? e.title} · ${t(`event.status.${displayStatus(e)}` as CabinetKey)}`}
                          aria-pressed={selected === e.id}
                          onPointerDown={(x) => {
                            if (!movable || x.button !== 0) return;
                            x.currentTarget.setPointerCapture(x.pointerId);
                            const grab = x.clientY - x.currentTarget.getBoundingClientRect().top + 2;
                            setDrag({ id: e.id, x0: x.clientX, y0: x.clientY, grab, day: di, minutes, moved: false });
                          }}
                          onPointerMove={(x) => {
                            if (!drag || drag.id !== e.id) return;
                            const far = Math.abs(x.clientX - drag.x0) + Math.abs(x.clientY - drag.y0) > 6;
                            if (!far && !drag.moved) return;
                            setDrag({ ...drag, ...slotAt(x.clientX, x.clientY - drag.grab), moved: true });
                          }}
                          onPointerUp={() => {
                            if (drag?.id === e.id && drag.moved) {
                              const start = startOf(drag.day, drag.minutes);
                              if (start.getTime() !== s.getTime()) setProposal({ event: e, start });
                              setDrag(null);
                              return;
                            }
                            setDrag(null);
                            onOpen(e.id);
                          }}
                          onPointerCancel={() => setDrag(null)}
                          onKeyDown={(x) => (x.key === 'Enter' || x.key === ' ') && (x.preventDefault(), onOpen(e.id))}
                          style={{
                            top: (minutes / 60) * HOUR_PX + 2,
                            height: Math.max((e.durationMin / 60) * HOUR_PX - 4, 26),
                            left: `calc(${(li / lanes.length) * 100}% + 4px)`,
                            width: `calc(${100 / lanes.length}% - 8px)`,
                          }}
                          className={cn(
                            'absolute touch-none overflow-hidden rounded-xl border-l-[3px] px-2.5 py-1.5 text-left text-xs leading-snug transition-shadow select-none',
                            tone.chip,
                            movable ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer',
                            e.status === 'cancelled' && 'line-through opacity-50',
                            (e.status === 'done' || e.status === 'missed') && 'opacity-75',
                            e.needsConfirmation && 'ring-2 ring-warning',
                            selected === e.id && 'ring-2 ring-primary ring-offset-2 ring-offset-background',
                            isDrag && 'opacity-30',
                          )}
                        >
                          <span className="flex items-center gap-1 text-muted-foreground tabular-nums">
                            {fmt.time(e.startsAt)}
                            {e.status === 'done' && <span aria-hidden>✓</span>}
                            {e.seriesId && <Repeat className="size-3" aria-hidden />}
                            {e.attendees.length > 1 && <Users className="size-3" aria-hidden />}
                          </span>
                          <span className="block truncate text-[13px] font-semibold">{who(e)}</span>
                          <span className="block truncate text-muted-foreground">{e.lessonTitle ?? e.title}</span>
                        </button>
                      );
                    }),
                  )}
                </div>
              );
            })}
            {drag?.moved &&
              (() => {
                const e = events.find((x) => x.id === drag.id)!;
                return (
                  <div
                    className="pointer-events-none absolute z-30 rounded-xl border-2 border-dashed border-primary bg-primary/20 px-2.5 py-1.5 text-xs font-semibold"
                    style={{
                      top: (drag.minutes / 60) * HOUR_PX + 2,
                      height: Math.max((e.durationMin / 60) * HOUR_PX - 4, 26),
                      left: `calc(${(drag.day / days.length) * 100}% + 4px)`,
                      width: `calc(${100 / days.length}% - 8px)`,
                    }}
                    aria-hidden
                  >
                    {localHm(startOf(drag.day, drag.minutes))}
                  </div>
                );
              })()}
          </div>
        </div>
      </div>
      <MoveConfirm proposal={proposal} onClose={() => setProposal(null)} />
    </div>
  );
}

/** Before a drag-and-drop move: old and new time, who is affected. The same server checks as the form. */
function MoveConfirm({ proposal, onClose }: { proposal: { event: CalendarEvent; start: Date } | null; onClose: () => void }) {
  const { t } = useCabinet();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const update = useTeacherWrite('put_teacher_events_id');
  const p = proposal;
  return (
    <Dialog open={Boolean(p)} onOpenChange={(o) => !o && !update.isPending && onClose()}>
      <DialogContent title={t('cal.moveTitle')} className="max-w-md">
        {p && (
          <div className="space-y-4 text-sm" data-testid="move-confirm">
            <p className="font-medium">
              {who(p.event)} · {p.event.lessonTitle ?? p.event.title}
            </p>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-xl bg-muted p-3">
              <dt className="text-muted-foreground">{t('cal.was')}</dt>
              <dd className="line-through">{fmt.dateTime(p.event.startsAt)}</dd>
              <dt className="text-muted-foreground">{t('cal.will')}</dt>
              <dd className="font-semibold">{fmt.dateTime(p.start.toISOString())}</dd>
            </dl>
            {p.event.seriesId && <p className="text-muted-foreground">{t('cal.moveOnlyThis')}</p>}
            <p className="text-muted-foreground">{t('cal.moveNotify', { n: p.event.attendees.length })}</p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={onClose} disabled={update.isPending}>
                {t('common.cancel')}
              </Button>
              <Button
                size="sm"
                disabled={update.isPending}
                data-testid="move-confirm-save"
                onClick={() =>
                  update.mutate(
                    { path: { id: p.event.id }, body: { startsAt: p.start.toISOString(), durationMin: p.event.durationMin, scope: 'one' } },
                    // On an error the lesson simply stays where it was: nothing moved before the server agreed.
                    { onSuccess: () => (toast(t('event.moved')), onClose()), onError: (x) => (toast(errorText(x), 'error'), onClose()) },
                  )
                }
              >
                {t('cal.moveSave')}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function EventPanel({ event: e, level, onClose }: { event: CalendarEvent; level?: Level; onClose: () => void }) {
  const { t } = useCabinet();
  const fmt = useFormat();
  const first = e.attendees[0];
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const esc = (x: KeyboardEvent) => {
      if (x.key === 'Escape' && !document.querySelector('[role="dialog"]')) onClose();
    };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onClose]);
  useEffect(() => panelRef.current?.focus({ preventScroll: true }), [e.id]);
  const lessonQ = new URLSearchParams({ ...(first ? { studentId: first.studentId } : {}), title: e.lessonTitle ?? e.title, ...(e.lessonId ? { lessonId: e.lessonId } : {}) });
  return (
    <div ref={panelRef} tabIndex={-1} className="outline-none">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-lg font-semibold">{t('cal.lesson')}</h2>
        <button type="button" onClick={onClose} className="grid size-8 place-items-center rounded-lg hover:bg-muted" aria-label={t('common.close')} data-testid="event-panel-close">
          <X className="size-4" />
        </button>
      </div>
      <div className="mb-4 flex items-center gap-3">
        <Avatar name={who(e)} className="size-11" />
        <div className="min-w-0">
          <p className="truncate font-semibold">{e.groupName ?? e.attendees.map((a) => a.name).join(', ')}</p>
          <p className="text-sm text-muted-foreground">{[level, e.groupName ? t('cal.groupLesson') : t('cal.individual')].filter(Boolean).join(' · ')}</p>
        </div>
      </div>
      <div className={cn('mb-5 rounded-2xl p-4', level ? LEVEL_TONE[level].chip : NO_LEVEL.chip, 'border-l-0')}>
        <p className="text-sm text-muted-foreground">
          {fmt.day(new Date(e.startsAt))} · {fmt.time(e.startsAt)} · {t('event.minutes', { n: e.durationMin })}
        </p>
        <p className="mt-1 text-lg font-semibold">{e.lessonTitle ?? e.title}</p>
        <div className="mt-2">
          <EventStatusBadge event={e} />
        </div>
      </div>
      <div className="mb-5 grid grid-cols-2 gap-2">
        <Link href={`${BASE}/cards${first ? `?student=${first.studentId}` : ''}`} className="flex items-center gap-2 rounded-xl border border-border px-3 py-2.5 text-sm font-medium hover:bg-muted">
          <Layers className="size-4 text-primary" /> {t('cal.assignWords')}
        </Link>
        <Link href={`${BASE}/assignments/new?${lessonQ.toString()}`} className="flex items-center gap-2 rounded-xl border border-border px-3 py-2.5 text-sm font-medium hover:bg-muted">
          <ClipboardList className="size-4 text-primary" /> {t('cal.addWork')}
        </Link>
      </div>
      <EventDetails key={`${e.id}:${e.status}:${e.startsAt}`} event={e} onDone={() => undefined} />
      <p className="mt-4 text-xs text-muted-foreground">{t('cal.dragHint')}</p>
    </div>
  );
}

function ListView({ events, onOpen, onNew }: { events: CalendarEvent[]; onOpen: (id: string) => void; onNew: () => void }) {
  const { t } = useCabinet();
  const fmt = useFormat();
  if (!events.length)
    return (
      <div className="p-5">
        <Empty
          icon={CalendarDays}
          title={t('cal.empty')}
          action={
            <Button size="sm" onClick={onNew}>
              <Plus className="size-4" /> {t('cal.new')}
            </Button>
          }
        />
      </div>
    );
  const byDay = new Map<string, CalendarEvent[]>();
  for (const e of events) {
    const k = localDay(new Date(e.startsAt));
    byDay.set(k, [...(byDay.get(k) ?? []), e]);
  }
  return (
    <div className="space-y-4 p-5" data-testid="cal-list">
      {[...byDay].map(([day, list]) => (
        <section key={day}>
          <h2 className="mb-1.5 text-sm font-semibold text-muted-foreground">{fmt.day(new Date(`${day}T12:00:00`))}</h2>
          <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
            {list.map((e) => (
              <li key={e.id}>
                <button type="button" onClick={() => onOpen(e.id)} className="flex w-full flex-wrap items-center gap-3 px-4 py-3 text-left text-sm hover:bg-muted/50" data-testid="event">
                  <span className="w-24 font-medium tabular-nums">
                    {fmt.time(e.startsAt)}–{fmt.time(e.endsAt)}
                  </span>
                  <span className="mr-auto font-medium">
                    {who(e)} · {e.lessonTitle ?? e.title}
                  </span>
                  <EventStatusBadge event={e} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
