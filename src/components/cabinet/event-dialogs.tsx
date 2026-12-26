'use client';

import { CalendarClock, Check, FileText, Repeat as RepeatIcon, Trash2, Users, Video, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useGroups, useTeacherWrite } from '@/client/teacher-hooks';
import type { Attendance, CalendarEvent, EventStatus } from '@/client/types';
import { useToast } from '@/components/student/toast';
import { Field, Select, StudentPicker, TextArea, TextInput } from '@/components/teacher/common';
import { useStudents } from '@/client/teacher-hooks';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { useCabinet, type CabinetKey } from './i18n';
import { BASE } from './shell';
import { useErrorText, useFormat } from './ui';

const DURATIONS = [30, 45, 60, 90, 120];
const DAYS = [1, 2, 3, 4, 5, 6, 7];
const pad = (n: number) => String(n).padStart(2, '0');
/** Local YYYY-MM-DD and HH:mm of an instant in the browser's time zone. */
export const localDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const localHm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const isoWeekday = (d: Date) => ((d.getDay() + 6) % 7) + 1;
const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export type DisplayStatus = EventStatus | 'moved';
export const displayStatus = (e: CalendarEvent): DisplayStatus => (e.status === 'scheduled' && e.movedFrom ? 'moved' : e.status);
export const STATUS_TONE: Record<DisplayStatus, string> = {
  scheduled: 'border-primary/30 bg-primary-soft text-primary',
  moved: 'border-info/30 bg-info-soft text-info',
  done: 'border-success/30 bg-success-soft text-success',
  cancelled: 'border-border bg-muted text-muted-foreground line-through',
  missed: 'border-danger/30 bg-danger-soft text-danger',
};

export function EventStatusBadge({ event }: { event: CalendarEvent }) {
  const { t } = useCabinet();
  const s = displayStatus(event);
  const variant = s === 'done' ? 'success' : s === 'missed' ? 'danger' : s === 'cancelled' ? 'muted' : s === 'moved' ? 'info' : 'default';
  return (
    <span className="inline-flex flex-wrap gap-1">
      <Badge variant={variant}>{t(`event.status.${s}` as CabinetKey)}</Badge>
      {event.needsConfirmation && <Badge variant="warning">{t('event.confirm')}</Badge>}
    </span>
  );
}

/** A new lesson, one-off or weekly, for students or a group. */
export function NewEventDialog({ start, onClose }: { start: Date | null; onClose: () => void }) {
  const { t } = useCabinet();
  return (
    <Dialog open={Boolean(start)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={t('event.new')} className="max-w-xl">
        {start && <NewEventForm key={start.getTime()} start={start} onDone={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function NewEventForm({ start, onDone }: { start: Date; onDone: () => void }) {
  const { t } = useCabinet();
  const toast = useToast();
  const errorText = useErrorText();
  const students = useStudents();
  const groups = useGroups();
  const create = useTeacherWrite('post_teacher_events');
  const [studentIds, setStudentIds] = useState<string[]>([]);
  const [groupId, setGroupId] = useState('');
  const [title, setTitle] = useState('');
  const [day, setDay] = useState(localDay(start));
  const [time, setTime] = useState(localHm(start));
  const [dur, setDur] = useState(60);
  const [repeat, setRepeat] = useState<'none' | 'weekly' | 'biweekly'>('none');
  const [weekdays, setWeekdays] = useState<number[]>([isoWeekday(start)]);
  const [end, setEnd] = useState<'never' | 'until' | 'count'>('never');
  const [until, setUntil] = useState('');
  const [count, setCount] = useState(10);
  const [note, setNote] = useState('');
  const [meeting, setMeeting] = useState('');

  const save = () => {
    if (!studentIds.length && !groupId) return toast(t('event.needStudents'), 'error');
    const startsAt = new Date(`${day}T${time}:00`);
    if (Number.isNaN(startsAt.getTime())) return toast(t('event.badTime'), 'error');
    create.mutate(
      {
        body: {
          startsAt: startsAt.toISOString(),
          durationMin: dur,
          studentIds,
          ...(groupId ? { groupId } : {}),
          ...(title.trim() ? { title: title.trim() } : {}),
          ...(note.trim() ? { note: note.trim() } : {}),
          ...(meeting.trim() ? { meetingUrl: meeting.trim() } : {}),
          ...(repeat !== 'none'
            ? {
                repeat: {
                  weekdays,
                  intervalWeeks: repeat === 'biweekly' ? 2 : 1,
                  timezone: timeZone(),
                  ...(end === 'until' && until ? { until } : {}),
                  ...(end === 'count' ? { count } : {}),
                },
              }
            : {}),
        },
      },
      {
        onSuccess: (list) => {
          toast(list.length > 1 ? t('event.createdMany', { n: list.length }) : t('event.created'));
          onDone();
        },
        onError: (e) => toast(errorText(e), 'error'),
      },
    );
  };

  return (
    <div className="space-y-4">
      {(groups.data?.length ?? 0) > 0 && (
        <Field label={t('event.group')} htmlFor="event-group">
          <Select id="event-group" value={groupId} onChange={(e) => setGroupId(e.target.value)} data-testid="event-group">
            <option value="">{t('event.noGroup')}</option>
            {groups.data!.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name} ({g.studentIds.length})
              </option>
            ))}
          </Select>
        </Field>
      )}
      <Field label={groupId ? t('event.alsoStudents') : t('deck.students')}>
        <StudentPicker students={(students.data ?? []).filter((s) => s.status !== 'archived')} value={studentIds} onChange={setStudentIds} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={t('event.date')} htmlFor="event-date">
          <TextInput id="event-date" type="date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} />
        </Field>
        <Field label={t('event.time')} htmlFor="event-time">
          <TextInput id="event-time" type="time" step={300} value={time} onChange={(e) => e.target.value && setTime(e.target.value)} data-testid="event-time" />
        </Field>
        <Field label={t('event.duration')} htmlFor="event-dur">
          <Select id="event-dur" value={dur} onChange={(e) => setDur(Number(e.target.value))}>
            {DURATIONS.map((d) => (
              <option key={d} value={d}>
                {t('event.minutes', { n: d })}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      <Field label={t('event.repeat')} htmlFor="event-repeat">
        <Select id="event-repeat" value={repeat} onChange={(e) => setRepeat(e.target.value as typeof repeat)} data-testid="event-repeat">
          <option value="none">{t('event.repeat.none')}</option>
          <option value="weekly">{t('event.repeat.weekly')}</option>
          <option value="biweekly">{t('event.repeat.biweekly')}</option>
        </Select>
      </Field>
      {repeat !== 'none' && (
        <div className="space-y-3 rounded-xl border border-border p-3">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('event.weekdays')}>
            {DAYS.map((d) => {
              const on = weekdays.includes(d);
              return (
                <button
                  key={d}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setWeekdays(on ? weekdays.filter((x) => x !== d) : [...weekdays, d].sort())}
                  className={cn('size-10 rounded-xl border text-sm font-medium', on ? 'border-primary bg-primary-soft text-primary' : 'border-border text-muted-foreground')}
                >
                  {t(`event.day.${d}` as CabinetKey)}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Select value={end} onChange={(e) => setEnd(e.target.value as typeof end)} className="w-auto" aria-label={t('event.ends')}>
              <option value="never">{t('event.ends.never')}</option>
              <option value="until">{t('event.ends.until')}</option>
              <option value="count">{t('event.ends.count')}</option>
            </Select>
            {end === 'until' && <TextInput type="date" value={until} min={day} onChange={(e) => setUntil(e.target.value)} className="w-auto" aria-label={t('event.ends.until')} />}
            {end === 'count' && (
              <TextInput type="number" min={1} max={200} value={count} onChange={(e) => setCount(Math.max(1, Math.min(200, Number(e.target.value) || 1)))} className="w-24" aria-label={t('event.ends.count')} />
            )}
          </div>
          {end === 'never' && <p className="text-xs text-muted-foreground">{t('event.neverHint')}</p>}
        </div>
      )}
      <Field label={t('event.title')} htmlFor="event-title" hint={t('event.titleHint')}>
        <TextInput id="event-title" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
      </Field>
      <Field label={t('event.meeting')} hint={t('event.meetingHint')} htmlFor="event-meeting">
        <TextInput id="event-meeting" type="url" inputMode="url" placeholder="https://" value={meeting} maxLength={500} onChange={(e) => setMeeting(e.target.value)} data-testid="event-meeting" />
      </Field>
      <Field label={t('event.note')} htmlFor="event-note">
        <TextArea id="event-note" value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} className="min-h-16" />
      </Field>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onDone}>
          {t('common.cancel')}
        </Button>
        <Button size="sm" onClick={save} disabled={create.isPending || (repeat !== 'none' && !weekdays.length)} data-testid="event-save">
          {t('common.save')}
        </Button>
      </div>
    </div>
  );
}

/** A lesson: details, attendance per participant, move, cancel, notes. */
export function EventDialog({ event, onClose }: { event: CalendarEvent | null; onClose: () => void }) {
  return (
    <Dialog open={Boolean(event)} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={event?.title ?? ''} className="max-w-xl">
        {event && <EventDetails key={`${event.id}:${event.status}:${event.startsAt}`} event={event} onDone={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

export function EventDetails({ event: e, onDone }: { event: CalendarEvent; onDone: () => void }) {
  const { t } = useCabinet();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const router = useRouter();
  const mark = useTeacherWrite('put_teacher_events_id_attendance');
  const update = useTeacherWrite('put_teacher_events_id');
  const remove = useTeacherWrite('delete_teacher_events_id');
  const createLesson = useTeacherWrite('post_teacher_lessons');
  const [marks, setMarks] = useState<Record<string, Attendance>>(() => Object.fromEntries(e.attendees.filter((a) => a.attendance).map((a) => [a.studentId, a.attendance!])));
  const [moving, setMoving] = useState(false);
  // A missed lesson with the «ask» rule: the teacher decides per student whether it is paid.
  const [charges, setCharges] = useState<Record<string, boolean>>({});
  const [now] = useState(() => Date.now());
  const started = new Date(e.startsAt).getTime() <= now;
  const start = new Date(e.startsAt);

  const setStatus = (status: EventStatus) =>
    mark.mutate(
      {
        path: { id: e.id },
        body: {
          status,
          attendees:
            status === 'done' || status === 'missed'
              ? e.attendees.map((a) => {
                  const attendance = marks[a.studentId] ?? (status === 'done' ? 'present' : 'absent');
                  return { studentId: a.studentId, attendance, ...(attendance === 'absent' && charges[a.studentId] !== undefined ? { charge: charges[a.studentId]! } : {}) };
                })
              : [],
        },
      },
      { onSuccess: () => (toast(t(`event.saved.${status}` as CabinetKey)), onDone()), onError: (x) => toast(errorText(x), 'error') },
    );

  const notes = () => {
    if (e.lessonId) return router.push(`${BASE}/lessons/${e.lessonId}`);
    createLesson.mutate(
      { body: { studentIds: e.attendees.map((a) => a.studentId), content: { title: e.title, date: localDay(start), blocks: [], terms: [], fileIds: [] } } },
      {
        onSuccess: (l) =>
          update.mutate(
            { path: { id: e.id }, body: { startsAt: e.startsAt, durationMin: e.durationMin, lessonId: l.id } },
            { onSuccess: () => router.push(`${BASE}/lessons/${l.id}`), onError: (x) => toast(errorText(x), 'error') },
          ),
        onError: (x) => toast(errorText(x), 'error'),
      },
    );
  };

  return (
    <div className="space-y-5">
      <div className="space-y-1.5 text-sm">
        <p className="flex items-center gap-2">
          <CalendarClock className="size-4 text-muted-foreground" />
          {fmt.dateTime(e.startsAt)} – {localHm(new Date(e.endsAt))} · {t('event.minutes', { n: e.durationMin })}
        </p>
        {e.movedFrom && <p className="pl-6 text-xs text-muted-foreground">{t('event.movedFrom', { date: fmt.dateTime(e.movedFrom) })}</p>}
        {e.repeat && (
          <p className="flex items-center gap-2 text-muted-foreground">
            <RepeatIcon className="size-4" />
            {t(e.repeat.intervalWeeks > 1 ? 'event.repeat.biweekly' : 'event.repeat.weekly')}: {e.repeat.weekdays.map((d) => t(`event.day.${d}` as CabinetKey)).join(', ')}
            {e.repeat.until ? ` · ${t('event.untilDate', { date: fmt.date(e.repeat.until) })}` : ''}
          </p>
        )}
        {e.groupName && (
          <p className="flex items-center gap-2 text-muted-foreground">
            <Users className="size-4" /> {e.groupName}
          </p>
        )}
        <EventStatusBadge event={e} />
        {e.note && <p className="rounded-lg bg-muted px-3 py-2 whitespace-pre-wrap">{e.note}</p>}
        <MeetingLink key={e.meetingUrl ?? ''} event={e} />
      </div>

      <div>
        <p className="mb-2 text-sm font-medium">{t('event.attendance')}</p>
        <ul className="divide-y divide-border rounded-xl border border-border" data-testid="event-attendees">
          {e.attendees.map((a) => (
            <li key={a.studentId} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
              <span className="mr-auto">
                <Link href={`${BASE}/students/${a.studentId}?tab=brief`} className="font-medium hover:underline">
                  {a.name}
                </Link>
                {a.billing && (
                  <span className={cn('ml-2 text-xs', a.billing === 'no_package' || a.billing === 'decide' ? 'text-danger' : 'text-muted-foreground')} data-testid={`billing-${a.name}`}>
                    {t(`event.billing.${a.billing}` as CabinetKey)}
                  </span>
                )}
                {(marks[a.studentId] ?? (e.status === 'missed' ? 'absent' : undefined)) === 'absent' && (
                  <label className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                    <input
                      type="checkbox"
                      className="size-3.5 accent-primary"
                      checked={charges[a.studentId] ?? a.billing === 'charge'}
                      onChange={(x) => setCharges({ ...charges, [a.studentId]: x.target.checked })}
                      data-testid={`charge-${a.name}`}
                    />
                    {t('event.chargeMissed')}
                  </label>
                )}
              </span>
              {(['present', 'absent', 'excused'] as Attendance[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  disabled={!started}
                  aria-pressed={marks[a.studentId] === m}
                  data-testid={`mark-${a.name}-${m}`}
                  onClick={() => setMarks({ ...marks, [a.studentId]: m })}
                  className={cn(
                    'h-8 rounded-lg border px-2.5 text-xs font-medium disabled:opacity-40',
                    marks[a.studentId] === m ? 'border-primary bg-primary-soft text-primary' : 'border-border text-muted-foreground hover:text-foreground',
                  )}
                >
                  {t(`event.mark.${m}` as CabinetKey)}
                </button>
              ))}
            </li>
          ))}
        </ul>
        {!started && <p className="mt-1.5 text-xs text-muted-foreground">{t('event.notStarted')}</p>}
      </div>

      <div className="flex flex-wrap gap-2">
        {started && e.status !== 'done' && (
          <Button size="sm" onClick={() => setStatus('done')} disabled={mark.isPending} data-testid="event-done">
            <Check className="size-4" /> {t('event.markDone')}
          </Button>
        )}
        {started && e.status === 'done' && (
          <Button size="sm" variant="outline" onClick={() => setStatus('done')} disabled={mark.isPending} data-testid="event-done">
            {t('event.saveMarks')}
          </Button>
        )}
        {started && e.status !== 'missed' && (
          <Button size="sm" variant="outline" onClick={() => setStatus('missed')} disabled={mark.isPending} data-testid="event-missed">
            {t('event.markMissed')}
          </Button>
        )}
        {e.status !== 'cancelled' && e.status !== 'done' && (
          <Button size="sm" variant="outline" onClick={() => setStatus('cancelled')} disabled={mark.isPending} data-testid="event-cancel">
            <X className="size-4" /> {t('event.markCancelled')}
          </Button>
        )}
        {e.status !== 'scheduled' && (
          <Button size="sm" variant="ghost" onClick={() => setStatus('scheduled')} disabled={mark.isPending} data-testid="event-reset">
            {t('event.backToPlanned')}
          </Button>
        )}
        {e.status === 'scheduled' && (
          <Button size="sm" variant="outline" onClick={() => setMoving((v) => !v)} data-testid="event-move">
            {t('event.move')}
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={notes} disabled={createLesson.isPending}>
          <FileText className="size-4" /> {e.lessonId ? t('event.openNotes') : t('event.writeNotes')}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">{t('event.moneyHint')}</p>

      {moving && <MoveForm event={e} onDone={onDone} />}

      {e.status === 'scheduled' && (
        <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-3">
          <Button
            size="sm"
            variant="ghost"
            className="text-danger"
            disabled={remove.isPending}
            onClick={() => {
              const scope = e.seriesId && window.confirm(t('event.deleteFollowingAsk')) ? 'following' : 'one';
              if (scope === 'one' && !window.confirm(t('event.deleteConfirm'))) return;
              remove.mutate({ path: { id: e.id }, query: { scope } }, { onSuccess: (r) => (toast(t('event.deleted', { n: r.removed })), onDone()), onError: (x) => toast(errorText(x), 'error') });
            }}
          >
            <Trash2 className="size-4" /> {t('common.delete')}
          </Button>
        </div>
      )}
    </div>
  );
}

/** The online lesson link: shown as a link, changed in place. Only https addresses are kept. */
function MeetingLink({ event: e }: { event: CalendarEvent }) {
  const { t } = useCabinet();
  const toast = useToast();
  const errorText = useErrorText();
  const update = useTeacherWrite('put_teacher_events_id');
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(e.meetingUrl ?? '');
  const save = () =>
    update.mutate(
      { path: { id: e.id }, body: { startsAt: e.startsAt, durationMin: e.durationMin, meetingUrl: value.trim() } },
      { onSuccess: () => setEditing(false), onError: (x) => toast(errorText(x), 'error') },
    );
  if (editing)
    return (
      <form
        className="flex gap-2"
        onSubmit={(x) => {
          x.preventDefault();
          save();
        }}
      >
        <TextInput type="url" inputMode="url" placeholder="https://" value={value} maxLength={500} onChange={(x) => setValue(x.target.value)} aria-label={t('event.meeting')} data-testid="event-meeting-edit" autoFocus />
        <Button type="submit" size="sm" disabled={update.isPending}>
          {t('common.save')}
        </Button>
      </form>
    );
  return (
    <p className="flex flex-wrap items-center gap-2 text-sm" data-testid="event-meeting-link">
      <Video className="size-4 text-muted-foreground" />
      {e.meetingUrl ? (
        <a href={e.meetingUrl} target="_blank" rel="noopener noreferrer" className="max-w-[260px] truncate text-primary hover:underline">
          {e.meetingUrl.replace(/^https:\/\//, '')}
        </a>
      ) : (
        <span className="text-muted-foreground">{t('event.noMeeting')}</span>
      )}
      <button type="button" className="text-xs text-muted-foreground hover:text-foreground hover:underline" onClick={() => setEditing(true)}>
        {t(e.meetingUrl ? 'common.edit' : 'event.addMeeting')}
      </button>
    </p>
  );
}

function MoveForm({ event: e, onDone }: { event: CalendarEvent; onDone: () => void }) {
  const { t } = useCabinet();
  const toast = useToast();
  const errorText = useErrorText();
  const update = useTeacherWrite('put_teacher_events_id');
  const start = new Date(e.startsAt);
  const [day, setDay] = useState(localDay(start));
  const [time, setTime] = useState(localHm(start));
  const [dur, setDur] = useState(e.durationMin);
  const [following, setFollowing] = useState(false);
  const save = () => {
    const startsAt = new Date(`${day}T${time}:00`);
    if (following && day !== localDay(start)) return toast(t('event.followingSameDay'), 'error');
    update.mutate(
      { path: { id: e.id }, body: { startsAt: startsAt.toISOString(), durationMin: dur, scope: following ? 'following' : 'one' } },
      { onSuccess: () => (toast(t('event.moved')), onDone()), onError: (x) => toast(errorText(x), 'error') },
    );
  };
  return (
    <div className="space-y-3 rounded-xl border border-border p-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <TextInput type="date" value={day} onChange={(x) => x.target.value && setDay(x.target.value)} aria-label={t('event.date')} data-testid="move-date" />
        <TextInput type="time" step={300} value={time} onChange={(x) => x.target.value && setTime(x.target.value)} aria-label={t('event.time')} data-testid="move-time" />
        <Select value={dur} onChange={(x) => setDur(Number(x.target.value))} aria-label={t('event.duration')}>
          {[...new Set([...DURATIONS, e.durationMin])].sort((a, b) => a - b).map((d) => (
            <option key={d} value={d}>
              {t('event.minutes', { n: d })}
            </option>
          ))}
        </Select>
      </div>
      {e.seriesId && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={following} onChange={(x) => setFollowing(x.target.checked)} className="size-4 accent-primary" />
          {t('event.following')}
        </label>
      )}
      <div className="flex justify-end">
        <Button size="sm" onClick={save} disabled={update.isPending} data-testid="move-save">
          {t('common.save')}
        </Button>
      </div>
    </div>
  );
}
