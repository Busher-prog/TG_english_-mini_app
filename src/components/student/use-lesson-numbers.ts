'use client';

import { useMemo } from 'react';
import { useLessons } from '@/client/hooks';

/** "Lesson 18": lessons are numbered from the oldest one. */
export function useLessonNumbers(): Map<string, number> {
  const all = useLessons({ limit: 100 });
  return useMemo(() => {
    const list = all.data ?? [];
    return new Map(list.map((l, i) => [l.id, list.length - i]));
  }, [all.data]);
}
