'use client';

import { useRouter } from 'next/navigation';
import { Loader2, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { isApiError } from '@/client';
import { useAddWord, useSuggestTerm } from '@/client/hooks';
import type { Term } from '@/client/types';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input, Label } from '@/components/ui/input';
import { useApp } from '@/components/student/app-provider';
import { PageHeader } from '@/components/student/page-header';
import { useToast } from '@/components/student/toast';

interface Form {
  en: string;
  translation: string;
  ipa: string;
  pos: string;
  topic: string;
  example: string;
  exampleTranslation: string;
}

const EMPTY: Form = { en: '', translation: '', ipa: '', pos: '', topic: '', example: '', exampleTranslation: '' };

export default function AddWordPage() {
  const { t } = useApp();
  const router = useRouter();
  const toast = useToast();
  const suggest = useSuggestTerm();
  const add = useAddWord();
  const [form, setForm] = useState<Form>(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);

  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setForm((f) => ({ ...f, [k]: e.target.value }));
    setError(null);
  };

  function onSuggest() {
    setHint(null);
    suggest.mutate(form.en.trim(), {
      onSuccess: (term) =>
        setForm((f) => ({
          ...f,
          translation: term.translation || f.translation,
          ipa: term.ipa ?? f.ipa,
          pos: term.pos ?? f.pos,
          topic: term.topic || f.topic,
          example: term.examples[0]?.en ?? f.example,
          exampleTranslation: term.examples[0]?.translation ?? f.exampleTranslation,
        })),
      onError: () => setHint(t('add.suggestFailed')),
    });
  }

  function onSave(e: React.FormEvent) {
    e.preventDefault();
    const term: Term = {
      en: form.en.trim(),
      translation: form.translation.trim(),
      examples: form.example.trim() ? [{ en: form.example.trim(), translation: form.exampleTranslation.trim() }] : [],
      ...(form.ipa.trim() ? { ipa: form.ipa.trim() } : {}),
      ...(form.pos.trim() ? { pos: form.pos.trim() } : {}),
      ...(form.topic.trim() ? { topic: form.topic.trim() } : {}),
    };
    add.mutate(term, {
      onSuccess: (word) => {
        toast(t('add.saved'));
        router.replace(`/learn/words/${word.id}`);
      },
      onError: (err) => setError(isApiError(err, 'DUPLICATE') ? t('add.duplicate') : err.message),
    });
  }

  return (
    <div>
      <PageHeader title={t('add.title')} back="/learn/words" />
      <form onSubmit={onSave} className="space-y-4">
        <Card className="space-y-3 p-5">
          <Label htmlFor="en">{t('add.en')}</Label>
          <div className="flex gap-2">
            <Input id="en" value={form.en} onChange={set('en')} autoComplete="off" autoCapitalize="none" placeholder="e.g. brave" />
            <Button type="button" variant="soft" className="shrink-0" disabled={!form.en.trim() || suggest.isPending} onClick={onSuggest}>
              {suggest.isPending ? <Loader2 className="animate-spin" /> : <Sparkles />}
              {suggest.isPending ? t('add.suggesting') : t('add.suggest')}
            </Button>
          </div>
          {hint && <p className="text-sm text-warning">{hint}</p>}
        </Card>

        <Card className="space-y-4 p-5">
          <Field id="translation" label={t('add.translation')} value={form.translation} onChange={set('translation')} required />
          <div className="grid grid-cols-2 gap-3">
            <Field id="ipa" label={t('add.ipa')} value={form.ipa} onChange={set('ipa')} optional={t('common.optional')} />
            <Field id="pos" label={t('add.pos')} value={form.pos} onChange={set('pos')} optional={t('common.optional')} />
          </div>
          <Field id="topic" label={t('add.topic')} value={form.topic} onChange={set('topic')} optional={t('common.optional')} />
          <Field id="example" label={t('add.example')} value={form.example} onChange={set('example')} optional={t('common.optional')} />
          <Field id="exampleTranslation" label={t('add.exampleTranslation')} value={form.exampleTranslation} onChange={set('exampleTranslation')} optional={t('common.optional')} />
        </Card>

        {error && (
          <p role="alert" className="rounded-2xl bg-danger-soft px-4 py-3 text-sm font-medium text-danger">
            {error}
          </p>
        )}
        <Button type="submit" size="lg" className="w-full" disabled={!form.en.trim() || !form.translation.trim() || add.isPending}>
          {add.isPending ? t('common.saving') : t('add.save')}
        </Button>
      </form>
    </div>
  );
}

function Field({ id, label, optional, ...props }: { id: string; label: string; optional?: string } & React.ComponentProps<'input'>) {
  return (
    <div>
      <Label htmlFor={id}>
        {label}
        {optional && <span className="font-normal opacity-70"> · {optional}</span>}
      </Label>
      <Input id={id} autoComplete="off" {...props} />
    </div>
  );
}
