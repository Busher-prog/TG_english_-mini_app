'use client';

import { FileImage, Layers, ListChecks, Mic, PenLine } from 'lucide-react';
import type { AssignmentStatus, WorkKind } from '@/client/types';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { useCabinet, type CabinetKey } from './i18n';

export const WORK_KINDS: WorkKind[] = ['cards', 'test', 'text', 'audio', 'file'];
const ICON = { cards: Layers, test: ListChecks, text: PenLine, audio: Mic, file: FileImage } as const;

export function WorkKindIcon({ kind, className }: { kind: WorkKind; className?: string }) {
  const Icon = ICON[kind];
  return <Icon className={cn('size-4 shrink-0 text-muted-foreground', className)} aria-hidden />;
}

const VARIANT: Record<AssignmentStatus, 'muted' | 'info' | 'warning' | 'success' | 'danger'> = {
  assigned: 'muted',
  opened: 'info',
  in_progress: 'info',
  submitted: 'warning',
  returned: 'danger',
  accepted: 'success',
};

export function WorkStatusBadge({ status, overdue }: { status: AssignmentStatus; overdue?: boolean }) {
  const { t } = useCabinet();
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge variant={VARIANT[status]}>{t(`work.status.${status}` as CabinetKey)}</Badge>
      {overdue && <Badge variant="danger">{t('work.overdue')}</Badge>}
    </span>
  );
}
