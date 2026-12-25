'use client';

import { useCabinet } from '@/components/cabinet/i18n';
import { DeckEditor } from '@/components/cabinet/deck-editor';
import { BASE } from '@/components/cabinet/shell';
import { PageTitle } from '@/components/teacher/common';

export default function NewDeckPage() {
  const { t } = useCabinet();
  return (
    <>
      <PageTitle back={{ href: `${BASE}/cards`, label: t('nav.cards') }} title={t('deck.new')} />
      <DeckEditor />
    </>
  );
}
