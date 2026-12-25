'use client';

import { AlertTriangle, Check, Send } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useAssignPreview, useGroups, useStudents, useTeacherWrite } from '@/client/teacher-hooks';
import type { AssignInput, Deck, DeckAssignment } from '@/client/types';
import { Field, Panel, StudentPicker, TextInput, td, th } from '@/components/teacher/common';
import { useToast } from '@/components/student/toast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { useCabinet, type CabinetKey } from './i18n';
import { BASE } from './shell';
import { StatusBadge, useErrorText, useFormat } from './ui';

type Mode = AssignInput['mode'];
const MODES: Mode[] = ['dictionary', 'practice', 'test'];
const DAY_MS = 24 * 3_600_000;

/** Steps 2–5 of TEACHER_SPEC §5: recipients, what to do, per-student preview, one notification each. */
export function AssignDialog({ deck, open, onOpenChange }: { deck: Deck; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useCabinet();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={t('deck.sendTitle', { name: deck.title })} className="max-w-2xl">
        {open && <AssignForm deck={deck} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function AssignForm({ deck, onDone }: { deck: Deck; onDone: () => void }) {
  const { t } = useCabinet();
  const toast = useToast();
  const errorText = useErrorText();
  const students = useStudents();
  const groups = useGroups();
  const assign = useTeacherWrite('post_teacher_decks_id_assign');
  const [studentIds, setStudentIds] = useState<string[]>([]);
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const [mode, setMode] = useState<Mode>('practice');
  const [due, setDue] = useState('');
  const [openedAt] = useState(() => Date.now());
  const preview = useAssignPreview(deck.id, studentIds, groupIds);
  const picked = studentIds.length + groupIds.length > 0;
  const rows = picked ? (preview.data?.students ?? []) : [];
  const mismatch = rows.some((r) => r.languageMismatch);
  // The due date is the end of that day in the teacher's time zone.
  const dueAt = due ? new Date(`${due}T23:59:00`) : null;
  const daysLeft = dueAt ? Math.max(1, Math.ceil((dueAt.getTime() - openedAt) / DAY_MS)) : null;

  const send = () => {
    assign.mutate(
      { path: { id: deck.id }, body: { studentIds, groupIds, mode, ...(dueAt ? { dueAt: dueAt.toISOString() } : {}) } },
      {
        onSuccess: () => {
          toast(t('deck.sent'));
          onDone();
        },
        onError: (e) => toast(errorText(e), 'error'),
      },
    );
  };

  return (
    <div className="space-y-5">
      {(groups.data?.length ?? 0) > 0 && (
        <Field label={t('deck.groups')}>
          <div className="flex flex-wrap gap-2">
            {groups.data!.map((g) => {
              const on = groupIds.includes(g.id);
              return (
                <button
                  key={g.id}
                  type="button"
                  aria-pressed={on}
                  data-testid={`pick-group-${g.name}`}
                  onClick={() => setGroupIds(on ? groupIds.filter((x) => x !== g.id) : [...groupIds, g.id])}
                  className={cn(
                    'inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium transition-colors',
                    on ? 'border-primary bg-primary-soft text-primary' : 'border-border bg-card text-muted-foreground hover:text-foreground',
                  )}
                >
                  {on && <Check className="size-3.5" />}
                  {g.name}
                  <span className="text-xs opacity-70">{g.studentIds.length}</span>
                </button>
              );
            })}
          </div>
        </Field>
      )}
      <Field label={t('deck.students')}>
        <StudentPicker students={(students.data ?? []).filter((s) => s.status !== 'archived')} value={studentIds} onChange={setStudentIds} />
      </Field>

      <Field label={t('deck.mode')}>
        <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label={t('deck.mode')}>
          {MODES.map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={mode === m}
              data-testid={`mode-${m}`}
              onClick={() => setMode(m)}
              className={cn(
                'rounded-xl border p-3 text-left transition-colors',
                mode === m ? 'border-primary bg-primary-soft/60' : 'border-border hover:bg-muted/50',
              )}
            >
              <span className="block text-sm font-semibold">{t(`deck.mode.${m}` as CabinetKey)}</span>
              <span className="mt-1 block text-xs text-muted-foreground">{t(`deck.modeHint.${m}` as CabinetKey)}</span>
            </button>
          ))}
        </div>
      </Field>

      {mode !== 'dictionary' && (
        <Field label={t('deck.due')} htmlFor="deck-due" className="max-w-xs">
          <TextInput id="deck-due" type="date" value={due} min={new Date(openedAt).toISOString().slice(0, 10)} onChange={(e) => setDue(e.target.value)} />
        </Field>
      )}

      <div>
        <p className="mb-2 text-sm font-medium">{t('deck.preview')}</p>
        {!picked ? (
          <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">{t('deck.previewEmpty')}</p>
        ) : (
          <div className="max-h-72 overflow-auto rounded-xl border border-border">
            <table className="w-full text-sm" data-testid="assign-preview">
              <thead className="sticky top-0 bg-card">
                <tr className="border-b border-border">
                  <th className={th}>{t('deck.col.student')}</th>
                  <th className={cn(th, 'text-right')}>{t('deck.col.new')}</th>
                  <th className={cn(th, 'text-right')}>{t('deck.col.known')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((r) => {
                  const overLimit = daysLeft !== null && r.new > r.dailyLimit * daysLeft;
                  return (
                    <tr key={r.studentId} className={cn(r.languageMismatch && 'bg-danger-soft/40')}>
                      <td className={td}>
                        <span className="flex flex-wrap items-center gap-2">
                          {r.name} <StatusBadge status={r.status} />
                        </span>
                        {r.languageMismatch && <span className="mt-1 block text-xs text-danger">{t('deck.langMismatch')}</span>}
                        {!r.languageMismatch && (r.status === 'not_invited' || r.status === 'invited') && <span className="mt-1 block text-xs text-muted-foreground">{t('deck.notConnected')}</span>}
                        {overLimit && (
                          <span className="mt-1 flex items-start gap-1 text-xs text-warning">
                            <AlertTriangle className="mt-0.5 size-3 shrink-0" /> {t('deck.limitWarn', { limit: r.dailyLimit })}
                          </span>
                        )}
                      </td>
                      <td className={cn(td, 'text-right font-semibold tabular-nums')}>{r.new}</td>
                      <td className={cn(td, 'text-right text-muted-foreground tabular-nums')}>{r.known}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <p className="text-xs text-muted-foreground">{t('deck.notifyHint')}</p>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onDone}>
          {t('common.cancel')}
        </Button>
        <Button size="sm" disabled={!rows.length || mismatch || assign.isPending || preview.isFetching} onClick={send} data-testid="assign-send">
          <Send className="size-4" /> {t('deck.sendN', { n: rows.length })}
        </Button>
      </div>
    </div>
  );
}

/** Every sending of the set with per-student progress; a sending can be revoked. */
export function Sendings({ deck }: { deck: Deck }) {
  const { t } = useCabinet();
  return (
    <Panel title={t('deck.sendings')}>
      {deck.assignments.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('deck.sendingsEmpty')}</p>
      ) : (
        <div className="space-y-4" data-testid="deck-sendings">
          {deck.assignments.map((a) => (
            <Sending key={a.id} a={a} />
          ))}
        </div>
      )}
    </Panel>
  );
}

function Sending({ a }: { a: DeckAssignment }) {
  const { t } = useCabinet();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const revoke = useTeacherWrite('delete_teacher_deck_assignments_id');
  return (
    <div className={cn('rounded-xl border border-border', a.revokedAt && 'opacity-60')}>
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2.5 text-sm">
        <span className="font-medium">{fmt.dateTime(a.createdAt)}</span>
        <Badge variant="info">{t(`deck.mode.${a.mode}` as CabinetKey)}</Badge>
        <span className="text-muted-foreground">{t('deck.version', { n: a.revision })}</span>
        {a.dueAt && <span className="text-muted-foreground">{t('deck.until', { date: fmt.date(a.dueAt) })}</span>}
        {a.revokedAt ? (
          <Badge variant="muted" className="ml-auto">
            {t('deck.revoked')}
          </Badge>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto text-danger"
            disabled={revoke.isPending}
            onClick={() => {
              if (!window.confirm(t('deck.revokeConfirm'))) return;
              revoke.mutate({ path: { id: a.id } }, { onSuccess: () => toast(t('deck.revokedToast')), onError: (e) => toast(errorText(e), 'error') });
            }}
          >
            {t('deck.revoke')}
          </Button>
        )}
      </div>
      <table className="w-full text-sm">
        <thead>
          <tr>
            <th className={th}>{t('deck.col.student')}</th>
            <th className={cn(th, 'text-right')}>{t('deck.col.new')}</th>
            <th className={cn(th, 'text-right')}>{t('deck.col.progress')}</th>
            <th className={cn(th, 'text-right')}>{t('deck.col.learned')}</th>
            {a.mode === 'test' && <th className={cn(th, 'text-right')}>{t('deck.col.test')}</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {a.students.map((s) => (
            <tr key={s.studentId}>
              <td className={td}>
                <Link href={`${BASE}/students/${s.studentId}?tab=words`} className="hover:underline">
                  {s.name}
                </Link>
              </td>
              <td className={cn(td, 'text-right tabular-nums')}>{s.new}</td>
              <td className={cn(td, 'text-right tabular-nums')}>
                {s.practiced} / {a.items}
              </td>
              <td className={cn(td, 'text-right tabular-nums')}>{s.learned}</td>
              {a.mode === 'test' && <td className={cn(td, 'text-right tabular-nums')}>{s.bestScore !== undefined ? `${s.bestScore}%` : '—'}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
