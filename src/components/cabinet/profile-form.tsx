'use client';

import { useState } from 'react';
import type { Profile } from '@/client/types';
import { Field, Select, TextInput } from '@/components/teacher/common';
import { Button } from '@/components/ui/button';
import { useCabinet } from './i18n';

const ZONES = ['Europe/Kyiv', 'Europe/Warsaw', 'Europe/Berlin', 'Europe/London', 'Europe/Prague', 'Europe/Vilnius', 'Europe/Chisinau', 'Europe/Riga', 'Europe/Tallinn', 'Asia/Tbilisi', 'America/New_York', 'America/Toronto'];

function browserZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Kyiv';
  } catch {
    return 'Europe/Kyiv';
  }
}

export function emptyProfile(): Profile {
  return { firstName: '', level: 'A2', native: 'uk', ui: 'uk', timezone: browserZone(), dailyLimit: 10, active: true };
}

/** Spec §4.2: name, level, translation language and time zone are required. Pause lives elsewhere. */
export function ProfileForm({ initial, submitLabel, busy, onSubmit, onDirty }: { initial: Profile; submitLabel: string; busy?: boolean; onSubmit: (p: Profile) => void; onDirty?: (dirty: boolean) => void }) {
  const { t } = useCabinet();
  const [p, setP] = useState<Profile>(initial);
  const [age, setAge] = useState(initial.age?.toString() ?? '');
  const set = <K extends keyof Profile>(k: K, v: Profile[K]) => {
    setP((x) => ({ ...x, [k]: v }));
    onDirty?.(true);
  };
  const zones = ZONES.includes(p.timezone) ? ZONES : [p.timezone, ...ZONES];

  return (
    <form
      className="grid gap-5 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        const n = Number(age);
        const { age: _a, lastName: _l, birthDate: _b, ...rest } = p;
        void _a;
        void _l;
        void _b;
        onSubmit({
          ...rest,
          firstName: p.firstName.trim(),
          ...(p.lastName?.trim() ? { lastName: p.lastName.trim() } : {}),
          ...(age.trim() && Number.isInteger(n) ? { age: n } : {}),
          ...(p.birthDate ? { birthDate: p.birthDate } : {}),
        });
      }}
    >
      <Field label={`${t('form.firstName')} *`} htmlFor="pf-first">
        <TextInput id="pf-first" required maxLength={60} value={p.firstName} onChange={(e) => set('firstName', e.target.value)} autoComplete="off" />
      </Field>
      <Field label={t('form.lastName')} htmlFor="pf-last">
        <TextInput id="pf-last" maxLength={60} value={p.lastName ?? ''} onChange={(e) => set('lastName', e.target.value)} autoComplete="off" />
      </Field>
      <Field label={`${t('form.level')} *`} htmlFor="pf-level">
        <Select id="pf-level" value={p.level} onChange={(e) => set('level', e.target.value as Profile['level'])}>
          {(['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as const).map((l) => (
            <option key={l}>{l}</option>
          ))}
        </Select>
      </Field>
      <Field label={`${t('form.native')} *`} htmlFor="pf-native">
        <Select id="pf-native" value={p.native} onChange={(e) => set('native', e.target.value as Profile['native'])}>
          <option value="uk">{t('lang.uk')}</option>
          <option value="ru">{t('lang.ru')}</option>
        </Select>
      </Field>
      <Field label={`${t('form.timezone')} *`} htmlFor="pf-tz">
        <Select id="pf-tz" value={p.timezone} onChange={(e) => set('timezone', e.target.value)}>
          {zones.map((z) => (
            <option key={z}>{z}</option>
          ))}
        </Select>
      </Field>
      <Field label={t('form.ui')} htmlFor="pf-ui">
        <Select id="pf-ui" value={p.ui} onChange={(e) => set('ui', e.target.value as Profile['ui'])}>
          <option value="uk">{t('lang.uk')}</option>
          <option value="ru">{t('lang.ru')}</option>
          <option value="en">{t('lang.en')}</option>
        </Select>
      </Field>
      <Field label={t('form.age')} htmlFor="pf-age">
        <TextInput
          id="pf-age"
          type="number"
          min={4}
          max={99}
          value={age}
          onChange={(e) => {
            setAge(e.target.value);
            onDirty?.(true);
          }}
        />
      </Field>
      <Field label={t('form.birthDate')} hint={t('form.birthDateHint')} htmlFor="pf-birth">
        <TextInput id="pf-birth" type="date" max={new Date().toISOString().slice(0, 10)} value={p.birthDate ?? ''} onChange={(e) => set('birthDate', e.target.value || undefined)} data-testid="profile-birth" />
      </Field>
      <Field label={t('form.dailyLimit')} htmlFor="pf-limit">
        <TextInput id="pf-limit" type="number" min={1} max={100} required value={p.dailyLimit} onChange={(e) => set('dailyLimit', Number(e.target.value))} />
      </Field>
      <div className="sm:col-span-2">
        <Button type="submit" size="sm" disabled={busy || !p.firstName.trim()} data-testid="profile-submit">
          {busy ? t('common.saving') : submitLabel}
        </Button>
      </div>
    </form>
  );
}
