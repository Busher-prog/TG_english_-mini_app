'use client';

import { useEffect, useRef } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, newId } from '.';
import type { Payload, QueryParams, Question, ResponseBody, Settings, Start } from './types';

/** Query keys in one place so invalidation stays consistent. */
export const keys = {
  me: ['me'] as const,
  home: ['home'] as const,
  words: (q: QueryParams<'get_words'>) => ['words', q] as const,
  allWords: ['words'] as const,
  word: (id: string) => ['word', id] as const,
  lessons: (q: QueryParams<'get_lessons'>) => ['lessons', q] as const,
  allLessons: ['lessons'] as const,
  lesson: (id: string) => ['lesson', id] as const,
  assignments: ['assignments'] as const,
  threads: ['threads'] as const,
  progress: (days: number) => ['progress', days] as const,
  practice: (id: string) => ['practice', id] as const,
  decks: ['decks'] as const,
  deck: (id: string) => ['decks', id] as const,
};

export function useMe() {
  return useQuery({ queryKey: keys.me, queryFn: () => api().call('get_me'), staleTime: 60_000 });
}

export function useHome() {
  return useQuery({ queryKey: keys.home, queryFn: () => api().call('get_home') });
}

export function useWords(query: QueryParams<'get_words'>) {
  return useQuery({
    queryKey: keys.words(query),
    queryFn: () => api().call('get_words', { query }),
    placeholderData: keepPreviousData,
  });
}

export function useWord(id: string) {
  return useQuery({ queryKey: keys.word(id), queryFn: () => api().call('get_words_id', { path: { id } }) });
}

export function useLessons(query: QueryParams<'get_lessons'> = {}) {
  return useQuery({
    queryKey: keys.lessons(query),
    queryFn: () => api().call('get_lessons', { query }),
    placeholderData: keepPreviousData,
  });
}

export function useLesson(id: string) {
  return useQuery({ queryKey: keys.lesson(id), queryFn: () => api().call('get_lessons_id', { path: { id } }) });
}

export function useAssignments() {
  return useQuery({ queryKey: keys.assignments, queryFn: () => api().call('get_assignments', { query: { limit: 100 } }) });
}

/** Under keys.assignments so a submission refreshes it too. */
export function useAssignment(id: string) {
  return useQuery({ queryKey: [...keys.assignments, id], queryFn: () => api().call('get_assignments_id', { path: { id } }) });
}

/** "Opened" means the student looked at the assignment in the app, not that a message arrived. */
export function useOpenAssignment(id: string) {
  const qc = useQueryClient();
  const done = useRef(false);
  useEffect(() => {
    if (done.current || !id) return;
    done.current = true;
    api()
      .call('post_assignments_id_open', { path: { id } })
      .then(() => qc.invalidateQueries({ queryKey: keys.assignments }))
      .catch(() => undefined);
  }, [id, qc]);
}

export function useThreads() {
  return useQuery({ queryKey: keys.threads, queryFn: () => api().call('get_threads', { query: { limit: 100 } }) });
}

export function useProgress(days: number) {
  return useQuery({
    queryKey: keys.progress(days),
    queryFn: () => api().call('get_progress', { query: { days } }),
    placeholderData: keepPreviousData,
  });
}

export function usePractice(id: string) {
  return useQuery({ queryKey: keys.practice(id), queryFn: () => api().call('get_practice_id', { path: { id } }), staleTime: Infinity, gcTime: 0 });
}

// --- Mutations ---------------------------------------------------------------------------

export function useSaveSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (settings: Settings) => api().call('put_me_settings', { body: settings, idempotencyKey: newId() }),
    onSuccess: (settings) => {
      qc.setQueryData(keys.me, (me: ResponseBody<'get_me'> | undefined) =>
        me ? { ...me, settings, profile: { ...me.profile, ui: settings.ui } } : me,
      );
      void qc.invalidateQueries({ queryKey: keys.home });
    },
  });
}

export function useToggleFavorite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, favorite }: { id: string; favorite: boolean }) =>
      api().call('put_words_id_favorite', { path: { id }, body: { favorite }, idempotencyKey: newId() }),
    onSuccess: (word) => {
      qc.setQueryData(keys.word(word.id), word);
      void qc.invalidateQueries({ queryKey: keys.allWords });
    },
  });
}

export function useStartPractice() {
  return useMutation({ mutationFn: (start: Start) => api().call('post_practice', { body: start, idempotencyKey: newId() }) });
}

export function useSubmitHomework() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: Payload }) =>
      api().call('post_assignments_id_submissions', { path: { id }, body: payload, idempotencyKey: newId() }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.assignments });
      void qc.invalidateQueries({ queryKey: keys.home });
    },
  });
}

export function useAsk() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (question: Question) => api().call('post_threads', { body: question, idempotencyKey: newId() }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: keys.threads }),
  });
}

export function useReply() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: Payload }) =>
      api().call('post_threads_id_messages', { path: { id }, body: payload, idempotencyKey: newId() }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: keys.threads }),
  });
}

/** After practice the home counters, words and stats change. */
export function useRefreshLearning() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: keys.home });
    void qc.invalidateQueries({ queryKey: keys.allWords });
    void qc.invalidateQueries({ queryKey: ['word'] });
    void qc.invalidateQueries({ queryKey: ['progress'] });
    void qc.invalidateQueries({ queryKey: keys.decks });
  };
}

/** Sets the teacher sent (stage T3). The demo has none. */
export function useDecks() {
  return useQuery({ queryKey: keys.decks, queryFn: () => api().call('get_decks') });
}

export function useDeck(id: string) {
  return useQuery({ queryKey: keys.deck(id), queryFn: () => api().call('get_decks_id', { path: { id } }) });
}
