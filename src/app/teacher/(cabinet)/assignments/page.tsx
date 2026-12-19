'use client';

import { ClipboardCheck } from 'lucide-react';
import { useCabinet } from '@/components/cabinet/i18n';
import { SoonPage } from '@/components/cabinet/ui';

export default function Page() {
  const { t } = useCabinet();
  return <SoonPage title={t('nav.assignments')} text={t('soon.assignments')} stage="T4" icon={ClipboardCheck} demoHref="/admin/homework" />;
}
