'use client';

import { Wallet } from 'lucide-react';
import { useCabinet } from '@/components/cabinet/i18n';
import { SoonPage } from '@/components/cabinet/ui';

export default function Page() {
  const { t } = useCabinet();
  return <SoonPage title={t('nav.payments')} text={t('soon.payments')} stage="T6" icon={Wallet} />;
}
