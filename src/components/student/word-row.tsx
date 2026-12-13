'use client';

import Link from 'next/link';
import { Star } from 'lucide-react';
import { statusOf } from '@/domain/srs';
import type { Word } from '@/client/types';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { useApp } from './app-provider';
import { AudioButton } from './audio-button';

/** ▰▰▰▱▱ — five segments over 8 stages. */
export function StageMeter({ stage, className }: { stage: number; className?: string }) {
  const filled = Math.round((Math.min(stage, 8) / 8) * 5);
  const status = statusOf(stage);
  return (
    <div className={cn('flex gap-1', className)} aria-label={`Stage ${stage} of 8`}>
      {Array.from({ length: 5 }, (_, i) => (
        <span
          key={i}
          className={cn('h-1.5 w-4 rounded-full', i < filled ? (status === 'learned' ? 'bg-success' : 'bg-primary') : 'bg-muted')}
        />
      ))}
    </div>
  );
}

export function StatusBadge({ word }: { word: Pick<Word, 'stage' | 'difficult'> }) {
  const { t } = useApp();
  if (word.difficult) return <Badge variant="danger">{t('words.difficult')}</Badge>;
  const status = statusOf(word.stage);
  const variant = status === 'learned' ? 'success' : status === 'learning' ? 'default' : 'muted';
  return <Badge variant={variant}>{t(`words.status.${status}`)}</Badge>;
}

export function WordRow({ word }: { word: Word }) {
  return (
    <div className="relative flex items-center gap-3 rounded-3xl border border-border/70 bg-card p-4 transition-colors hover:bg-muted/40">
      <Link href={`/learn/words/${word.id}`} className="absolute inset-0 rounded-3xl" aria-label={word.term.en} />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="truncate text-[17px] font-semibold">{word.term.en}</span>
          {word.term.ipa && <span className="truncate text-sm text-muted-foreground">{word.term.ipa}</span>}
          {word.favorite && <Star className="size-3.5 shrink-0 fill-warning text-warning" />}
        </div>
        <p className="truncate text-[15px] text-muted-foreground">{word.term.translation}</p>
        <div className="mt-2 flex items-center gap-2">
          {word.term.pos && <span className="text-xs text-muted-foreground capitalize">{word.term.pos}</span>}
          <StatusBadge word={word} />
          <StageMeter stage={word.stage} className="ml-auto" />
        </div>
      </div>
      <AudioButton wordId={word.id} text={word.term.en} className="relative z-10" />
    </div>
  );
}
