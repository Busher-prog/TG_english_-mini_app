'use client';

import Link from 'next/link';
import { motion } from 'motion/react';
import { ChevronRight, MessageCircleQuestion, Plus } from 'lucide-react';
import { useThreads } from '@/client/hooks';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useApp } from '@/components/student/app-provider';
import { CATEGORIES, type Category } from '@/components/student/ask-sheet';
import { PageHeader } from '@/components/student/page-header';
import { EmptyState, ErrorState, ListSkeleton } from '@/components/student/states';
import { relative } from '@/lib/format';

export default function QuestionsPage() {
  const { t } = useApp();
  const threads = useThreads();

  const newButton = (
    <Button asChild size="sm">
      <Link href="/learn/questions/new" data-testid="new-question">
        <Plus /> {t('ask.new')}
      </Link>
    </Button>
  );

  return (
    <div>
      <PageHeader title={t('ask.title')} subtitle={t('ask.subtitle')} back="/learn/home" action={newButton} />
      {threads.isPending ? (
        <ListSkeleton rows={3} />
      ) : threads.isError ? (
        <ErrorState error={threads.error} onRetry={() => void threads.refetch()} />
      ) : threads.data.length === 0 ? (
        <EmptyState icon={MessageCircleQuestion} title={t('ask.empty')} hint={t('ask.emptyHint')} action={newButton} />
      ) : (
        <ul className="space-y-3">
          {threads.data.map((th, i) => {
            const first = th.messages[0];
            const last = th.messages[th.messages.length - 1];
            const answered = last?.author === 'teacher';
            const cat = (CATEGORIES as readonly string[]).includes(th.category) ? (th.category as Category) : 'other';
            return (
              <motion.li key={th.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.04 }}>
                <Link href={`/learn/questions/${th.id}`} className="block" data-testid="thread-card">
                  <Card className="flex items-center gap-3 p-4 transition-colors hover:bg-muted/40">
                    <div className="min-w-0 flex-1">
                      <div className="mb-1 flex items-center gap-2">
                        <Badge variant="muted">{t(`ask.cat.${cat}`)}</Badge>
                        {answered ? <Badge variant="success">{t('ask.answered')}</Badge> : <Badge variant="info">{t('ask.waiting')}</Badge>}
                      </div>
                      <p className="truncate font-medium">{first?.payload.text || '📎'}</p>
                      {last && (
                        <p className="mt-0.5 truncate text-sm text-muted-foreground">
                          {last.author === 'teacher' ? `${t('ask.teacher')}: ` : ''}
                          {last.payload.text || '📎'} · {relative(last.sentAt, t)}
                        </p>
                      )}
                    </div>
                    <ChevronRight className="size-5 shrink-0 text-muted-foreground" />
                  </Card>
                </Link>
              </motion.li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
