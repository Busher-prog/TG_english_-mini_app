'use client';

import { AlertCircle, CalendarDays, ChevronLeft, ChevronRight, Plus, Repeat, Users } from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useEvents, useStudents } from '@/client/teacher-hooks';
import type { CalendarEvent } from '@/client/types';
import { EventDialog, EventStatusBadge, NewEventDialog, STATUS_TONE, displayStatus, localDay } from '@/components/cabinet/event-dialogs';
import { useCabinet } from '@/components/cabinet/i18n';
import { CabinetFailed, useFormat } from '@/components/cabinet/ui';
import { Empty, Loading, PageTitle, Select, fullName } from '@/components/teacher/common';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

type View = 'day' | 'week' | 'list';
const HOUR_PX = 48;
const FIRST_HOUR = 7;
const LAST_HOUR = 23;
const LIST_DAYS = 30;

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const startOfWeek = (d: Date) => addDays(startOfDay(d), -((d.getDay() + 6) % 7));
const parseDay = (s: string | null) => {
  const m = s && /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : startOfDay(new Date());
};

/** Lesson calendar (TEACHER_SPEC §8): day, week and list; lessons that are over wait for confirmation. */
export default function CalendarPage() {
  const { t } = useCabinet();
  const fmt = useFormat();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const view: View = params.get('view') === 'day' || params.get('view') === 'list' ? (params.get('view') as View) : 'week';
  const anchor = parseDay(params.get('date'));
  const studentId = params.get('student') ?? '';
  const [now] = useState(() => Date.now());
  const [creating, setCreating] = useState<Date | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const students = useStudents();

  const from = view === 'week' ? startOfWeek(anchor) : anchor;
  const days = view === 'week' ? 7 : view === 'day' ? 1 : LIST_DAYS;
  const to = addDays(from, days);
  const filter = studentId ? { studentId } : {};
  const events = useEvents({ from: from.toISOString(), to: to.toISOString(), ...filter });
  // Lessons of the last 30 days that are over and still planned: ask whether they took place.
  const past = useEvents({ from: new Date(now - 30 * 86_400_000).toISOString(), to: new Date(now).toISOString() });
  const toConfirm = (past.data ?? []).filter((e) => e.needsConfirmation);
  const open = [...(events.data ?? []), ...toConfirm].find((e) => e.id === openId) ?? null;

  const go = (next: Partial<{ view: View; date: Date; student: string }>) => {
    const q = new URLSearchParams(params.toString());
    if (next.view) q.set('view', next.view);
    if (next.date) q.set('date', localDay(next.date));
    if (next.student) q.set('student', next.student);
    else if (next.student === '') q.delete('student');
    router.replace(`${pathname}?${q.toString()}`, { scroll: false });
  };
  const step = (dir: number) => go({ date: addDays(anchor, dir * (view === 'week' ? 7 : view === 'day' ? 1 : LIST_DAYS)) });
  const newAt = (d: Date) => setCreating(d);
  const nextHour = () => {
    const d = new Date(now);
    d.setMinutes(0, 0, 0);
    d.setHours(d.getHours() + 1);
    return d;
  };

  const heading = view === 'week' ? `${fmt.day(from)} – ${fmt.day(addDays(to, -1))}` : view === 'day' ? fmt.day(anchor) : `${fmt.day(from)} – ${fmt.day(addDays(to, -1))}`;

  return (
    <>
      <PageTitle
        title={t('nav.calendar')}
        subtitle={t('cal.zone', { zone: Intl.DateTimeFormat().resolvedOptions().timeZone })}
        actions={
          <Button size="sm" onClick={() => newAt(nextHour())} data-testid="event-new">
            <Plus className="size-4" /> {t('cal.add')}
          </Button>
        }
      />

      {toConfirm.length > 0 && (
        <div className="mb-5 rounded-2xl border border-warning/40 bg-warning-soft p-4" data-testid="to-confirm">
          <p className="flex items-center gap-2 font-medium">
            <AlertCircle className="size-4 text-warning" /> {t('cal.toConfirm', { n: toConfirm.length })}
          </p>
          <p className="mt-1 text-sm text-muted-foreground">{t('cal.toConfirmHint')}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {toConfirm.slice(0, 8).map((e) => (
              <button key={e.id} type="button" onClick={() => setOpenId(e.id)} className="rounded-xl border border-border bg-card px-3 py-1.5 text-sm hover:border-primary">
                {fmt.dateTime(e.startsAt)} · {e.title}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-xl border border-border bg-card p-0.5" role="tablist">
          {(['day', 'week', 'list'] as View[]).map((v) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={view === v}
              onClick={() => go({ view: v })}
              className={cn('h-8 rounded-lg px-3 text-sm font-medium', view === v ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}
            >
              {t(`cal.${v}`)}
            </button>
          ))}
        </div>
        <Button size="sm" variant="outline" onClick={() => go({ date: startOfDay(new Date()) })}>
          {t('cal.today')}
        </Button>
        <Button size="icon" variant="ghost" onClick={() => step(-1)} aria-label={t('cal.prev')}>
          <ChevronLeft className="size-4" />
        </Button>
        <Button size="icon" variant="ghost" onClick={() => step(1)} aria-label={t('cal.next')}>
          <ChevronRight className="size-4" />
        </Button>
        <span className="text-sm font-medium" data-testid="cal-range">
          {heading}
        </span>
        <Select value={studentId} onChange={(e) => go({ student: e.target.value })} className="ml-auto w-auto" aria-label={t('cal.allStudents')}>
          <option value="">{t('cal.allStudents')}</option>
          {(students.data ?? [])
            .filter((s) => s.status !== 'archived')
            .map((s) => (
              <option key={s.id} value={s.id}>
                {fullName(s.profile)}
              </option>
            ))}
        </Select>
      </div>

      {events.isPending ? (
        <Loading rows={4} height="h-16" />
      ) : events.isError ? (
        <CabinetFailed error={events.error} onRetry={() => void events.refetch()} />
      ) : view === 'list' ? (
        <ListView events={events.data} onOpen={setOpenId} onNew={() => newAt(nextHour())} />
      ) : (
        <Grid days={Array.from({ length: days }, (_, i) => addDays(from, i))} events={events.data} now={now} onOpen={setOpenId} onNew={newAt} />
      )}

      <NewEventDialog start={creating} onClose={() => setCreating(null)} />
      <EventDialog event={open} onClose={() => setOpenId(null)} />
    </>
  );
}

function EventChip({ e, onOpen, className, style }: { e: CalendarEvent; onOpen: (id: string) => void; className?: string; style?: React.CSSProperties }) {
  const fmt = useFormat();
  return (
    <button
      type="button"
      onClick={(x) => (x.stopPropagation(), onOpen(e.id))}
      style={style}
      data-testid="event"
      className={cn(
        'overflow-hidden rounded-lg border px-2 py-1 text-left text-xs leading-tight shadow-sm',
        STATUS_TONE[displayStatus(e)],
        e.needsConfirmation && 'ring-2 ring-warning',
        className,
      )}
    >
      <span className="font-semibold">{fmt.time(e.startsAt)}</span> <span className="font-medium">{e.title}</span>
      <span className="ml-1 inline-flex gap-0.5 align-middle opacity-70">
        {e.seriesId && <Repeat className="size-3" />}
        {e.attendees.length > 1 && <Users className="size-3" />}
      </span>
    </button>
  );
}

function Grid({ days, events, now, onOpen, onNew }: { days: Date[]; events: CalendarEvent[]; now: number; onOpen: (id: string) => void; onNew: (d: Date) => void }) {
  const fmt = useFormat();
  const hours = Array.from({ length: LAST_HOUR - FIRST_HOUR }, (_, i) => FIRST_HOUR + i);
  const today = localDay(new Date(now));
  return (
    <div className="overflow-x-auto rounded-2xl border border-border bg-card" data-testid="cal-grid">
      <div className="grid" style={{ gridTemplateColumns: `3.25rem repeat(${days.length}, minmax(${days.length > 1 ? '7.5rem' : '12rem'}, 1fr))` }}>
        <div className="border-b border-border" />
        {days.map((d) => (
          <div key={d.getTime()} className={cn('border-b border-l border-border px-2 py-2 text-center text-sm font-medium', localDay(d) === today && 'text-primary')}>
            {fmt.day(d)}
          </div>
        ))}
        <div className="relative">
          {hours.map((h) => (
            <div key={h} style={{ height: HOUR_PX }} className="pr-1.5 text-right text-[11px] text-muted-foreground">
              {String(h).padStart(2, '0')}:00
            </div>
          ))}
        </div>
        {days.map((d) => {
          const dayEvents = events.filter((e) => localDay(new Date(e.startsAt)) === localDay(d));
          // Lessons that overlap share the column width.
          const lanes: CalendarEvent[][] = [];
          for (const e of dayEvents) {
            const lane = lanes.find((l) => new Date(l.at(-1)!.endsAt) <= new Date(e.startsAt));
            if (lane) lane.push(e);
            else lanes.push([e]);
          }
          return (
            <div key={d.getTime()} className="relative border-l border-border" style={{ height: hours.length * HOUR_PX }}>
              {hours.map((h) => (
                <button
                  key={h}
                  type="button"
                  aria-label={`${fmt.day(d)} ${h}:00`}
                  onClick={() => onNew(new Date(d.getFullYear(), d.getMonth(), d.getDate(), h))}
                  className="block w-full border-t border-border/60 hover:bg-primary-soft/40"
                  style={{ height: HOUR_PX }}
                />
              ))}
              {lanes.flatMap((lane, li) =>
                lane.map((e) => {
                  const s = new Date(e.startsAt);
                  const minutes = Math.max((s.getHours() - FIRST_HOUR) * 60 + s.getMinutes(), 0);
                  return (
                    <EventChip
                      key={e.id}
                      e={e}
                      onOpen={onOpen}
                      className="absolute"
                      style={{
                        top: (minutes / 60) * HOUR_PX,
                        height: Math.max((e.durationMin / 60) * HOUR_PX - 2, 22),
                        left: `calc(${(li / lanes.length) * 100}% + 2px)`,
                        width: `calc(${100 / lanes.length}% - 4px)`,
                      }}
                    />
                  );
                }),
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ListView({ events, onOpen, onNew }: { events: CalendarEvent[]; onOpen: (id: string) => void; onNew: () => void }) {
  const { t } = useCabinet();
  const fmt = useFormat();
  if (!events.length)
    return (
      <Empty
        icon={CalendarDays}
        title={t('cal.empty')}
        action={
          <Button size="sm" onClick={onNew}>
            <Plus className="size-4" /> {t('cal.add')}
          </Button>
        }
      />
    );
  const byDay = new Map<string, CalendarEvent[]>();
  for (const e of events) {
    const k = localDay(new Date(e.startsAt));
    byDay.set(k, [...(byDay.get(k) ?? []), e]);
  }
  return (
    <div className="space-y-4" data-testid="cal-list">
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
                    {e.title}
                    {e.attendees.length > 1 && <span className="ml-2 text-xs text-muted-foreground">{e.attendees.map((a) => a.name).join(', ')}</span>}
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
