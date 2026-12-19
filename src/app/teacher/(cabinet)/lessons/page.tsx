'use client';

import { BookOpen } from 'lucide-react';
import { useCabinet } from '@/components/cabinet/i18n';
import { SoonPage } from '@/components/cabinet/ui';

export default function Page() {
  const { t } = useCabinet();
  return <SoonPage title={t('nav.lessons')} text={t('soon.lessons')} stage="T4" icon={BookOpen} demoHref="/admin/lessons" />;
}
