'use client';

import { Archive, ArchiveRestore, Check, Copy, Link2, MessageSquare, Pause, Play, Send } from 'lucide-react';
import Link from 'next/link';
import { useParams, usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useBrief, useGroups, useNotes, useStudent, useTeacherThreads, useTeacherWrite } from '@/client/teacher-hooks';
import type { Invite, Student } from '@/client/types';
import { BriefTab } from '@/components/cabinet/brief';
import { ContactsPanel, ReportPanel } from '@/components/cabinet/contacts';
import { CardsTab } from '@/components/cabinet/cards-tab';
import { StudentBillingTab } from '@/components/cabinet/student-billing';
import { StudentAssignmentsTab, StudentLessonsTab } from '@/components/cabinet/student-tabs';
import { useCabinet, type CabinetKey } from '@/components/cabinet/i18n';
import { ProfileForm } from '@/components/cabinet/profile-form';
import { BASE } from '@/components/cabinet/shell';
import { CabinetFailed, StatusBadge, useErrorText, useFormat } from '@/components/cabinet/ui';
import { Avatar, Empty, Field, Loading, PageTitle, Panel, TextArea, TextInput, fullName } from '@/components/teacher/common';
import { useToast } from '@/components/student/toast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

type Tab = 'overview' | 'brief' | 'words' | 'lessons' | 'assignments' | 'payments' | 'messages' | 'notes';
const TABS: { id: Tab; stage?: string; soon?: CabinetKey }[] = [
  { id: 'overview' },
  { id: 'brief' },
  { id: 'words' },
  { id: 'lessons' },
  { id: 'assignments' },
  { id: 'payments' },
  { id: 'messages' },
  { id: 'notes' },
];

export default function StudentPage() {
  const { id } = useParams<{ id: string }>();
  const { t } = useCabinet();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const student = useStudent(id);
  const groups = useGroups();
  const fmt = useFormat();
  const next = useBrief(id).data?.nextEvent;
  const tabParam = params.get('tab') as Tab | null;
  const tab: Tab = TABS.some((x) => x.id === tabParam) ? tabParam! : 'overview';

  if (student.isPending) return <Loading rows={4} height="h-24" />;
  if (student.isError) return <CabinetFailed error={student.error} onRetry={() => void student.refetch()} />;

  const s = student.data;
  const name = fullName(s.profile);
  const groupNames = (groups.data ?? []).filter((g) => s.groupIds.includes(g.id)).map((g) => g.name);
  const current = TABS.find((x) => x.id === tab)!;

  return (
    <>
      <PageTitle
        back={{ href: `${BASE}/students`, label: t('nav.students') }}
        title={
          <span className="flex items-center gap-3">
            <Avatar name={name} className="size-11 text-sm" />
            <span>{name}</span>
            <StatusBadge status={s.status} />
            {s.linkedAt && <span className="text-sm font-normal text-muted-foreground" data-testid="linked-at">{t('linked.since', { date: fmt.dateTime(s.linkedAt) })}</span>}
          </span>
        }
        subtitle={
          <>
            {[s.profile.level, ...groupNames].join(' · ')}
            {next && (
              <Link href={`${BASE}/calendar?view=day&date=${next.startsAt.slice(0, 10)}`} className="ml-2 text-primary hover:underline" data-testid="next-lesson">
                · {t('profile.nextLesson', { date: fmt.dateTime(next.startsAt) })}
              </Link>
            )}
          </>
        }
      />

      <div role="tablist" aria-label={t('profile.details')} className="no-scrollbar mb-6 flex gap-1 overflow-x-auto border-b border-border">
        {TABS.map((x) => (
          <button
            key={x.id}
            role="tab"
            aria-selected={tab === x.id}
            onClick={() => router.replace(x.id === 'overview' ? pathname : `${pathname}?tab=${x.id}`)}
            className={cn(
              '-mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-medium transition-colors',
              tab === x.id ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
          >
            {t(`profile.tab.${x.id}` as CabinetKey)}
            {x.stage && <span className="rounded-full bg-muted px-1.5 text-[10px] font-semibold text-muted-foreground">{x.stage}</span>}
          </button>
        ))}
      </div>

      {tab === 'overview' && <OverviewTab key={s.id} student={s} />}
      {tab === 'brief' && <BriefTab studentId={s.id} />}
      {tab === 'words' && <CardsTab studentId={s.id} />}
      {tab === 'lessons' && <StudentLessonsTab studentId={s.id} />}
      {tab === 'assignments' && <StudentAssignmentsTab studentId={s.id} name={name} />}
      {tab === 'payments' && <StudentBillingTab studentId={s.id} name={name} />}
      {tab === 'notes' && <NotesTab id={s.id} />}
      {tab === 'messages' && <MessagesTab id={s.id} />}
      {current.soon && (
        <div className="rounded-2xl border border-dashed border-border px-6 py-12 text-center">
          <Badge variant="muted">{t('soon.stage', { stage: current.stage ?? '' })}</Badge>
          <p className="mx-auto mt-3 max-w-md text-sm text-muted-foreground">{t(current.soon)}</p>
        </div>
      )}
    </>
  );
}

function OverviewTab({ student: s }: { student: Student }) {
  const { t } = useCabinet();
  const toast = useToast();
  const errorText = useErrorText();
  const update = useTeacherWrite('put_teacher_students_id');
  const [dirty, setDirty] = useState(false);
  const [formKey, setFormKey] = useState(0);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[1fr_340px]">
      <Panel title={t('profile.details')}>
        <ProfileForm
          key={formKey}
          initial={s.profile}
          submitLabel={t('common.save')}
          busy={update.isPending}
          onDirty={setDirty}
          onSubmit={(profile) =>
            update.mutate(
              { path: { id: s.id }, body: { ...profile, active: s.profile.active } },
              {
                onSuccess: () => {
                  setDirty(false);
                  setFormKey((k) => k + 1);
                  toast(t('profile.saved'));
                },
                onError: (e) => toast(errorText(e), 'error'),
              },
            )
          }
        />
      </Panel>
      <div className="space-y-6">
        <TelegramPanel student={s} />
        <ContactsPanel student={s} />
        <ReportPanel student={s} />
        <StatusPanel student={s} />
        <DangerPanel student={s} />
      </div>
    </div>
  );
}

function TelegramPanel({ student: s }: { student: Student }) {
  const { t } = useCabinet();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const invite = useTeacherWrite('post_teacher_students_id_invite');
  const [link, setLink] = useState<Invite | null>(null);
  const [copied, setCopied] = useState(false);
  const blocked = s.status === 'paused' || s.status === 'archived';

  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* the link stays visible to copy by hand */
    }
  };

  return (
    <Panel title={t('profile.telegram')}>
      {s.linked ? (
        <p className="flex items-center gap-2 text-sm font-medium text-success">
          <Check className="size-4" /> {t('profile.connected')}
        </p>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">{t('profile.notConnected')}</p>
          {s.inviteExpiresAt && !link && s.status === 'invited' && <p className="text-xs text-muted-foreground">{t('profile.inviteValid', { date: fmt.dateTime(s.inviteExpiresAt) })}</p>}
          {link && (
            <div className="space-y-2">
              <div className="flex gap-2">
                <TextInput readOnly value={link.url} aria-label={t('profile.invite')} onFocus={(e) => e.currentTarget.select()} data-testid="invite-url" className="font-mono text-xs" />
                <Button variant="outline" size="icon" onClick={copy} aria-label={t('common.copy')}>
                  {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">{t('profile.inviteValid', { date: fmt.dateTime(link.expiresAt) })}</p>
            </div>
          )}
          {blocked ? (
            <p className="text-xs text-warning">{t('profile.inviteNeedsActive')}</p>
          ) : (
            <Button
              size="sm"
              variant={link ? 'outline' : 'default'}
              disabled={invite.isPending}
              onClick={() =>
                invite.mutate(
                  { path: { id: s.id } },
                  {
                    onSuccess: (inv) => setLink(inv),
                    onError: (e) => toast(errorText(e), 'error'),
                  },
                )
              }
            >
              {link || s.status === 'invited' ? <Link2 className="size-4" /> : <Send className="size-4" />}
              {link || s.status === 'invited' ? t('profile.reinvite') : t('profile.invite')}
            </Button>
          )}
          <p className="text-xs text-muted-foreground">{t('profile.inviteHint')}</p>
        </div>
      )}
    </Panel>
  );
}

function StatusPanel({ student: s }: { student: Student }) {
  const { t } = useCabinet();
  const toast = useToast();
  const errorText = useErrorText();
  const change = useTeacherWrite('put_teacher_students_id_status');
  const run = (status: 'active' | 'paused' | 'archived') =>
    change.mutate(
      { path: { id: s.id }, body: { status } },
      {
        onSuccess: (next) => toast(t('profile.statusChanged', { status: t(`status.${next.status}` as CabinetKey) })),
        onError: (e) => toast(errorText(e), 'error'),
      },
    );
  const busy = change.isPending;

  return (
    <Panel title={t('col.status')}>
      <div className="space-y-3">
        {s.status === 'paused' && <p className="text-sm text-muted-foreground">{t('profile.pausedNote')}</p>}
        {s.status === 'archived' && <p className="text-sm text-muted-foreground">{t('profile.archivedNote')}</p>}
        <div className="flex flex-wrap gap-2">
          {s.status === 'archived' ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => run('active')}>
              <ArchiveRestore className="size-4" /> {t('profile.restore')}
            </Button>
          ) : (
            <>
              {s.status === 'paused' ? (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => run('active')}>
                  <Play className="size-4" /> {t('profile.resume')}
                </Button>
              ) : (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => run('paused')}>
                  <Pause className="size-4" /> {t('profile.pause')}
                </Button>
              )}
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => run('archived')}>
                <Archive className="size-4" /> {t('profile.archive')}
              </Button>
            </>
          )}
        </div>
      </div>
    </Panel>
  );
}

function DangerPanel({ student: s }: { student: Student }) {
  const { t } = useCabinet();
  const router = useRouter();
  const toast = useToast();
  const errorText = useErrorText();
  const erase = useTeacherWrite('post_teacher_students_id_erase');
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const name = fullName(s.profile);

  return (
    <Panel title={t('profile.danger')}>
      <p className="mb-3 text-sm text-muted-foreground">{t('profile.dangerHint')}</p>
      <Button
        size="sm"
        variant="outline"
        className="border-danger/40 text-danger"
        onClick={() => {
          setTyped('');
          setOpen(true);
        }}
      >
        {t('profile.erase')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title={t('profile.erase')} description={t('profile.dangerHint')}>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              erase.mutate(
                { path: { id: s.id }, body: { confirmId: s.id } },
                {
                  onSuccess: () => {
                    toast(t('profile.erased'));
                    router.replace(`${BASE}/students`);
                  },
                  onError: (err) => toast(errorText(err), 'error'),
                },
              );
            }}
          >
            <Field label={t('profile.eraseConfirm', { name })} htmlFor="erase-name">
              <TextInput id="erase-name" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" variant="danger" size="sm" disabled={typed.trim() !== name || erase.isPending}>
                {t('common.delete')}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </Panel>
  );
}

function NotesTab({ id }: { id: string }) {
  const notes = useNotes(id);
  if (notes.isPending) return <Loading rows={1} height="h-40" />;
  if (notes.isError) return <CabinetFailed error={notes.error} onRetry={() => void notes.refetch()} />;
  return <NotesForm key={id} id={id} initial={notes.data.text} />;
}

function NotesForm({ id, initial }: { id: string; initial: string }) {
  const { t } = useCabinet();
  const toast = useToast();
  const errorText = useErrorText();
  const save = useTeacherWrite('put_teacher_students_id_notes');
  const [text, setText] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const dirty = text !== saved;

  return (
    <Panel className="max-w-3xl">
      <p className="mb-3 text-sm text-muted-foreground">{t('profile.notesHint')}</p>
      <TextArea value={text} maxLength={5000} onChange={(e) => setText(e.target.value)} className="min-h-48" aria-label={t('profile.tab.notes')} />
      <div className="mt-3 flex items-center gap-3">
        <Button
          size="sm"
          disabled={!dirty || save.isPending}
          onClick={() =>
            save.mutate(
              { path: { id }, body: { text } },
              {
                onSuccess: (n) => {
                  setSaved(n.text);
                  toast(t('common.saved'));
                },
                onError: (e) => toast(errorText(e), 'error'),
              },
            )
          }
        >
          {save.isPending ? t('common.saving') : t('common.save')}
        </Button>
        <span className="text-xs text-muted-foreground tabular-nums">{text.length} / 5000</span>
      </div>
    </Panel>
  );
}

/** This student's questions; answering happens in the shared Messages list. */
function MessagesTab({ id }: { id: string }) {
  const { t } = useCabinet();
  const fmt = useFormat();
  const threads = useTeacherThreads(id);
  if (threads.isPending) return <Loading rows={3} height="h-14" />;
  if (threads.isError) return <CabinetFailed error={threads.error} onRetry={() => void threads.refetch()} />;
  if (threads.data.length === 0) return <Empty icon={MessageSquare} title={t('msg.empty')} hint={t('msg.emptyHint')} />;
  return (
    <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card" data-testid="student-threads">
      {threads.data.map((x) => {
        const last = x.messages[x.messages.length - 1];
        const open = last?.author === 'student';
        return (
          <li key={x.id}>
            <Link href={`${BASE}/messages?thread=${x.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-muted">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">{x.messages[0]?.payload.text ?? '📎'}</span>
                <span className="block text-xs text-muted-foreground">
                  {t(`cat.${x.category}` as CabinetKey)} · {last ? fmt.dateTime(last.sentAt) : ''}
                </span>
              </span>
              <Badge variant={open ? 'danger' : 'success'}>{open ? t('msg.waitingBadge') : t('msg.answered')}</Badge>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
