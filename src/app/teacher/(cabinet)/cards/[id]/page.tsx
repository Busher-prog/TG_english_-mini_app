'use client';

import { useParams } from 'next/navigation';
import { useDeck } from '@/client/teacher-hooks';
import { useCabinet } from '@/components/cabinet/i18n';
import { DeckEditor } from '@/components/cabinet/deck-editor';
import { BASE } from '@/components/cabinet/shell';
import { CabinetFailed } from '@/components/cabinet/ui';
import { Loading, PageTitle } from '@/components/teacher/common';

export default function DeckPage() {
  const { id } = useParams<{ id: string }>();
  const { t } = useCabinet();
  const deck = useDeck(id);
  if (deck.isPending) return <Loading rows={4} height="h-20" />;
  if (deck.isError) return <CabinetFailed error={deck.error} onRetry={() => void deck.refetch()} />;
  return (
    <>
      <PageTitle back={{ href: `${BASE}/cards`, label: t('nav.cards') }} title={deck.data.title} subtitle={[deck.data.topic, deck.data.level].filter(Boolean).join(' · ')} />
      {/* Remount when the saved version changes elsewhere (sync, another tab) so the form starts from it. */}
      <DeckEditor key={`${deck.data.id}:${deck.data.revision}`} deck={deck.data} />
    </>
  );
}
