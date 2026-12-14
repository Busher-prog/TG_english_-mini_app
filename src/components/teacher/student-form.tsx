'use client';

import { useState } from 'react';
import type { Profile } from '@/client/types';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Field, Select, TextArea, TextInput } from './common';

const ZONES = ['Europe/Kyiv', 'Europe/Warsaw', 'Europe/Berlin', 'Europe/London', 'Europe/Prague', 'Europe/Vilnius', 'Europe/Chisinau', 'Asia/Tbilisi', 'America/New_York', 'America/Toronto'];

export const EMPTY_PROFILE: Profile = { firstName: '', level: 'A2', native: 'uk', ui: 'uk', timezone: 'Europe/Kyiv', dailyLimit: 10, active: true };

/** SPEC §3.1 fields. Notes are saved separately (they never leave the teacher side). */
export function StudentForm({
  initial,
  initialNotes,
  withNotes,
  submitLabel,
  busy,
  onSubmit,
}: {
  initial: Profile;
  initialNotes?: string;
  withNotes?: boolean;
  submitLabel: string;
  busy?: boolean;
  onSubmit: (profile: Profile, notes: string) => void;
}) {
  const [p, setP] = useState<Profile>(initial);
  const [age, setAge] = useState(initial.age?.toString() ?? '');
  const [notes, setNotes] = useState(initialNotes ?? '');
  const set = <K extends keyof Profile>(k: K, v: Profile[K]) => setP((x) => ({ ...x, [k]: v }));
  const zones = ZONES.includes(p.timezone) ? ZONES : [p.timezone, ...ZONES];

  return (
    <form
      className="grid max-w-3xl gap-5 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        const n = Number(age);
        const { age: _drop, ...rest } = p;
        void _drop;
        onSubmit({ ...rest, firstName: p.firstName.trim(), ...(p.lastName?.trim() ? { lastName: p.lastName.trim() } : {}), ...(age.trim() && Number.isFinite(n) ? { age: n } : {}) }, notes);
      }}
    >
      <Field label="First name" htmlFor="sf-first">
        <TextInput id="sf-first" required maxLength={60} value={p.firstName} onChange={(e) => set('firstName', e.target.value)} autoComplete="off" />
      </Field>
      <Field label="Last name" htmlFor="sf-last">
        <TextInput id="sf-last" maxLength={60} value={p.lastName ?? ''} onChange={(e) => set('lastName', e.target.value)} autoComplete="off" />
      </Field>
      <Field label="Age" htmlFor="sf-age">
        <TextInput id="sf-age" type="number" min={4} max={99} value={age} onChange={(e) => setAge(e.target.value)} />
      </Field>
      <Field label="English level" htmlFor="sf-level">
        <Select id="sf-level" value={p.level} onChange={(e) => set('level', e.target.value as Profile['level'])}>
          {(['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const).map((l) => (
            <option key={l}>{l}</option>
          ))}
        </Select>
      </Field>
      <Field label="Native language" hint="Word translations use this language" htmlFor="sf-native">
        <Select id="sf-native" value={p.native} onChange={(e) => set('native', e.target.value as Profile['native'])}>
          <option value="uk">Ukrainian</option>
          <option value="ru">Russian</option>
        </Select>
      </Field>
      <Field label="Interface language" htmlFor="sf-ui">
        <Select id="sf-ui" value={p.ui} onChange={(e) => set('ui', e.target.value as Profile['ui'])}>
          <option value="uk">Ukrainian</option>
          <option value="ru">Russian</option>
          <option value="en">English</option>
        </Select>
      </Field>
      <Field label="Time zone" htmlFor="sf-tz">
        <Select id="sf-tz" value={p.timezone} onChange={(e) => set('timezone', e.target.value)}>
          {zones.map((z) => (
            <option key={z}>{z}</option>
          ))}
        </Select>
      </Field>
      <Field label="New words per day" hint="Daily limit of new cards" htmlFor="sf-limit">
        <TextInput id="sf-limit" type="number" min={1} max={100} required value={p.dailyLimit} onChange={(e) => set('dailyLimit', Number(e.target.value))} />
      </Field>
      {withNotes && (
        <Field label="Teacher notes" hint="Private. The student never sees them." className="sm:col-span-2" htmlFor="sf-notes">
          <TextArea id="sf-notes" value={notes} maxLength={5000} onChange={(e) => setNotes(e.target.value)} placeholder="Interests, weak points, plans…" />
        </Field>
      )}
      <div className="flex items-center justify-between gap-4 rounded-xl border border-border px-4 py-3 sm:col-span-2">
        <div>
          <p className="text-sm font-medium">Active</p>
          <p className="text-xs text-muted-foreground">A paused student cannot open the app and gets no reminders.</p>
        </div>
        <Switch checked={p.active} onCheckedChange={(v) => set('active', v)} aria-label="Active" />
      </div>
      <div className="sm:col-span-2">
        <Button type="submit" disabled={busy || !p.firstName.trim()} data-testid="student-submit">
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
