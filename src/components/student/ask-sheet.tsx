'use client';

import { MessageCircleQuestion } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { payload } from '@/client';
import { useAsk } from '@/client/hooks';
import type { Context, Question } from '@/client/types';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/input';
import { Sheet, SheetContent, SheetTrigger } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';
import { useApp, useStudentMode } from './app-provider';
import { FilePicker, type PickedFile } from './attachments';
import { useToast } from './toast';

export const CATEGORIES = ['vocabulary', 'grammar', 'homework', 'lesson', 'other'] as const;
export type Category = (typeof CATEGORIES)[number];

/** Question form. Used on the Ask Teacher page and inside word / lesson / homework screens. */
export function AskForm({ context, contextLabel, defaultCategory = 'other', onDone }: { context?: Context; contextLabel?: string; defaultCategory?: Category; onDone?: (threadId: string) => void }) {
  const { t } = useApp();
  const toast = useToast();
  const ask = useAsk();
  const mode = useStudentMode();
  const [category, setCategory] = useState<Category>(defaultCategory);
  const [text, setText] = useState('');
  const [files, setFiles] = useState<PickedFile[]>([]);
  const canSend = (text.trim() || files.length) && !ask.isPending;

  function submit() {
    const question: Question = { category, payload: payload(text, files.map((f) => f.id)), ...(context ? { context } : {}) };
    ask.mutate(question, {
      onSuccess: (thread) => {
        toast(t('hw.sent'));
        setText('');
        setFiles([]);
        onDone?.(thread.id);
      },
      onError: (e) => toast(e.message, 'error'),
    });
  }

  return (
    <div className="space-y-4">
      {contextLabel && <p className="rounded-2xl bg-primary-soft px-4 py-2.5 text-sm font-medium text-primary">{t('ask.about', { name: contextLabel })}</p>}
      <div>
        <p className="mb-2 text-sm font-medium text-muted-foreground">{t('ask.category')}</p>
        <div className="flex flex-wrap gap-2">
          {CATEGORIES.map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={category === c}
              onClick={() => setCategory(c)}
              className={cn('h-9 rounded-full px-4 text-sm font-medium transition-colors', category === c ? 'bg-primary text-white' : 'bg-muted text-muted-foreground')}
            >
              {t(`ask.cat.${c}`)}
            </button>
          ))}
        </div>
      </div>
      <Textarea value={text} onChange={(e) => setText(e.target.value)} placeholder={t('ask.placeholder')} aria-label={t('ask.placeholder')} />
      <FilePicker files={files} onChange={setFiles} />
      {mode === 'mock' && <p className="text-xs text-muted-foreground">{t('ask.voiceHint')}</p>}
      <Button className="w-full" size="lg" disabled={!canSend} onClick={submit}>
        {ask.isPending ? t('common.sending') : t('common.send')}
      </Button>
    </div>
  );
}

/** "Ask Teacher" button that opens the form with the context attached automatically. */
export function AskTeacherButton({ context, contextLabel, category, label, className }: { context: Context; contextLabel: string; category: Category; label: string; className?: string }) {
  const { t } = useApp();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="outline" className={cn('w-full', className)}>
          <MessageCircleQuestion />
          {label}
        </Button>
      </SheetTrigger>
      <SheetContent title={t('ask.title')} description={t('ask.subtitle')}>
        <AskForm
          context={context}
          contextLabel={contextLabel}
          defaultCategory={category}
          onDone={(id) => {
            setOpen(false);
            router.push(`/learn/questions/${id}`);
          }}
        />
      </SheetContent>
    </Sheet>
  );
}
