'use client';

import { Volume2 } from 'lucide-react';
import { useState } from 'react';
import { playWordAudio } from '@/client';
import { cn } from '@/lib/utils';
import { useApp } from './app-provider';

export function AudioButton({ wordId, text, className, size = 'md' }: { wordId: string; text: string; className?: string; size?: 'md' | 'lg' }) {
  const { t } = useApp();
  const [playing, setPlaying] = useState(false);
  return (
    <button
      type="button"
      aria-label={`${t('words.listen')}: ${text}`}
      onClick={(e) => {
        e.stopPropagation();
        e.preventDefault();
        setPlaying(true);
        void playWordAudio(wordId, text).finally(() => setTimeout(() => setPlaying(false), 600));
      }}
      className={cn(
        'grid shrink-0 place-items-center rounded-full bg-primary-soft text-primary transition-transform active:scale-90',
        size === 'lg' ? 'size-12' : 'size-10',
        playing && 'animate-pulse',
        className,
      )}
    >
      <Volume2 className={size === 'lg' ? 'size-6' : 'size-5'} />
    </button>
  );
}
