'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { isApiError } from '@/client';
import { keys, useStartPractice } from '@/client/hooks';
import type { Start } from '@/client/types';
import { useApp } from './app-provider';
import { useToast } from './toast';

export type Direction = Start['direction'];
const DIRECTION_KEY = 'ela:direction';

/** Card direction is a device preference (Settings has no field for it in the contract). */
export function getDirection(): Direction {
  if (typeof window === 'undefined') return 'mixed';
  const v = localStorage.getItem(DIRECTION_KEY);
  return v === 'en' || v === 'native' || v === 'mixed' ? v : 'mixed';
}

export function setDirection(d: Direction) {
  localStorage.setItem(DIRECTION_KEY, d);
}

/** Starts a practice (POST /practice) and opens the session screen. */
export function useLaunchPractice() {
  const start = useStartPractice();
  const router = useRouter();
  const qc = useQueryClient();
  const toast = useToast();
  const { t } = useApp();

  function launch(body: Omit<Start, 'direction'> & { direction?: Direction }) {
    start.mutate(
      { ...body, direction: body.direction ?? getDirection() },
      {
        onSuccess: (practice) => {
          qc.setQueryData(keys.practice(practice.id), practice);
          // Practice does not carry its mode, so the session screen gets it in the URL.
          router.push(`/learn/practice/${practice.id}?mode=${body.mode}`);
        },
        onError: (e) => {
          if (isApiError(e, 'NO_ITEMS')) toast(t('practice.noItems'), 'error');
          else if (isApiError(e, 'NOT_ENOUGH_WORDS')) toast(t('practice.notEnough'), 'error');
          else toast(e.message, 'error');
        },
      },
    );
  }

  return { launch, pending: start.isPending, variables: start.variables };
}
