'use client';

import { MessageSquare } from 'lucide-react';
import { useCabinet } from '@/components/cabinet/i18n';
import { SoonPage } from '@/components/cabinet/ui';

export default function Page() {
  const { t } = useCabinet();
  return <SoonPage title={t('nav.messages')} text={t('soon.messages')} stage="T4" icon={MessageSquare} demoHref="/admin/messages" />;
}
