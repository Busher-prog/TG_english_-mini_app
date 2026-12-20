'use client';

import { CalendarDays } from 'lucide-react';
import { useCabinet } from '@/components/cabinet/i18n';
import { SoonPage } from '@/components/cabinet/ui';

export default function Page() {
  const { t } = useCabinet();
  return <SoonPage title={t('nav.calendar')} text={t('soon.calendar')} stage="T5" icon={CalendarDays} />;
}
