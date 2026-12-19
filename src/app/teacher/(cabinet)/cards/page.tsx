'use client';

import { Layers } from 'lucide-react';
import { useCabinet } from '@/components/cabinet/i18n';
import { SoonPage } from '@/components/cabinet/ui';

export default function Page() {
  const { t } = useCabinet();
  return <SoonPage title={t('nav.cards')} text={t('soon.cards')} stage="T3" icon={Layers} demoHref="/admin/words" />;
}
