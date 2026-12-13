'use client';

import { useRouter } from 'next/navigation';
import { Card } from '@/components/ui/card';
import { useApp } from '@/components/student/app-provider';
import { AskForm } from '@/components/student/ask-sheet';
import { PageHeader } from '@/components/student/page-header';

export default function NewQuestionPage() {
  const { t } = useApp();
  const router = useRouter();
  return (
    <div>
      <PageHeader title={t('ask.new')} subtitle={t('ask.subtitle')} back="/learn/questions" />
      <Card className="p-5">
        <AskForm onDone={(id) => router.replace(`/learn/questions/${id}`)} />
      </Card>
    </div>
  );
}
