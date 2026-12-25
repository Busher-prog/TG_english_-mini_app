'use client';

import type { Assignment } from '@/client/types';
import { Badge } from '@/components/ui/badge';
import { useApp } from './app-provider';

export type HomeworkBucket = 'todo' | 'submitted' | 'checked' | 'overdue';

/** docs/SPEC.md §9.1 categories; "returned" lives in To do, overdue wins over both. */
export function bucketOf(a: Assignment): HomeworkBucket {
  if (a.overdue) return 'overdue';
  if (a.state === 'returned') return 'todo';
  return a.state;
}

export function HomeworkStatus({ assignment }: { assignment: Assignment }) {
  const { t } = useApp();
  if (assignment.overdue) return <Badge variant="danger">{t('hw.overdue')}</Badge>;
  switch (assignment.state) {
    case 'returned':
      return <Badge variant="warning">{t('hw.returned')}</Badge>;
    case 'submitted':
      return <Badge variant="info">{t('hw.submitted')}</Badge>;
    case 'checked':
      return <Badge variant="success">{t('hw.checked')}</Badge>;
    default:
      if (assignment.status === 'in_progress') return <Badge variant="info">{t('hw.inProgress')}</Badge>;
      return <Badge variant="muted">{t('hw.todo')}</Badge>;
  }
}
