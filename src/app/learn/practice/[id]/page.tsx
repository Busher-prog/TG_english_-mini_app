'use client';

import { useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Check, Clock, Flame, Home, Loader2, RotateCcw, Sparkles, Target, X } from 'lucide-react';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, isApiError, newId, speak } from '@/client';
import { keys, useHome, usePractice, useRefreshLearning } from '@/client/hooks';
import type { Item, Practice, Result, Start } from '@/client/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { useApp } from '@/components/student/app-provider';
import { AudioButton } from '@/components/student/audio-button';
import { ErrorState, ListSkeleton } from '@/components/student/states';
import { useToast } from '@/components/student/toast';
import { useLaunchPractice } from '@/components/student/use-launch';
import { minutesSeconds } from '@/lib/format';
import { haptic } from '@/lib/telegram';
import { cn } from '@/lib/utils';

type Mode = Start['mode'];
type Rating = 'again' | 'hard' | 'good' | 'easy';
type AnswerBody = { rating?: Rating; optionId?: string; text?: string };

export default function SessionPage() {
  return (
    <Suspense fallback={<ListSkeleton rows={2} height="h-64" />}>
      <Session />
    </Suspense>
  );
}

function Session() {
  const { id } = useParams<{ id: string }>();
  const mode = (useSearchParams().get('mode') ?? 'cards') as Mode;
  const router = useRouter();
  const qc = useQueryClient();
  const toast = useToast();
  const { t } = useApp();
  const refresh = useRefreshLearning();
  const loaded = usePractice(id);
  // Local copy advanced by each answer's Result; falls back to the loaded practice.
  const [local, setPractice] = useState<Practice | null>(null);
  const practice = local ?? loaded.data ?? null;
  const [submitting, setSubmitting] = useState(false);
  const [stale, setStale] = useState(false);
  const [exitOpen, setExitOpen] = useState(false);
  const shownAt = useRef(0);
  const keyFor = useRef(new Map<number, string>());

  const position = practice?.next?.position;
  useEffect(() => {
    shownAt.current = Date.now();
  }, [position]);

  /** POST /practice/{id}/answers with a stable Idempotency-Key per position (safe to retry). */
  const answer = useCallback(
    async (body: AnswerBody): Promise<Result | null> => {
      if (!practice?.next) return null;
      const pos = practice.next.position;
      if (!keyFor.current.has(pos)) keyFor.current.set(pos, newId());
      setSubmitting(true);
      try {
        const seconds = Math.min(120, Math.round((Date.now() - shownAt.current) / 1000));
        return await api().call('post_practice_id_answers', {
          path: { id: practice.id },
          body: { position: pos, seconds, ...body },
          idempotencyKey: keyFor.current.get(pos),
        });
      } catch (e) {
        if (isApiError(e, 'STALE_ITEM') || isApiError(e, 'FINISHED')) setStale(true);
        else toast(e instanceof Error ? e.message : t('common.error'), 'error');
        return null;
      } finally {
        setSubmitting(false);
      }
    },
    [practice, toast, t],
  );

  const advance = useCallback(
    (result: Result) => {
      setPractice(result.practice);
      qc.setQueryData(keys.practice(result.practice.id), result.practice);
      if (result.practice.finished) {
        haptic.success();
        refresh();
      }
    },
    [qc, refresh],
  );

  if (loaded.isPending && !practice) return <ListSkeleton rows={2} height="h-64" />;
  if (loaded.isError && !practice) return <ErrorState error={loaded.error} onRetry={() => void loaded.refetch()} />;
  if (!practice) return null;

  if (practice.finished) return <Results practice={practice} mode={mode} />;

  const left = practice.total - practice.completed;
  const item = practice.next;

  return (
    <div className="flex min-h-[calc(100dvh-2rem)] flex-col">
      <div className="mb-6 flex items-center gap-3">
        <button
          type="button"
          aria-label={t('session.exit')}
          onClick={() => setExitOpen(true)}
          className="grid size-10 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground hover:text-foreground"
        >
          <X className="size-5" />
        </button>
        <Progress value={(practice.completed / Math.max(1, practice.total)) * 100} className="h-2.5" aria-label="Session progress" />
        <span className="shrink-0 text-sm font-semibold text-muted-foreground tabular-nums" data-testid="left">
          {t('session.left', { n: left })}
        </span>
      </div>

      {stale ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
          <RotateCcw className="size-10 text-warning" />
          <p className="max-w-64 font-medium">{t('session.stale')}</p>
          <Button
            onClick={() => {
              setStale(false);
              void loaded.refetch().then(() => setPractice(null));
            }}
          >
            {t('session.reload')}
          </Button>
        </div>
      ) : item ? (
        <AnimatePresence mode="wait">
          <motion.div
            // Match keeps one screen per group of five so matched pairs stay visible.
            key={mode === 'match' ? `g${Math.floor(item.position / 5)}` : `${item.position}`}
            initial={{ opacity: 0, x: 40 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -40 }}
            transition={{ duration: 0.22, ease: 'easeOut' }}
            className="flex flex-1 flex-col"
          >
            {mode === 'cards' && item.word ? (
              <CardItem item={item} busy={submitting} onRate={async (rating) => {
                haptic.tap();
                const r = await answer({ rating });
                if (r) advance(r);
              }} />
            ) : mode === 'writing' ? (
              <WritingItem item={item} busy={submitting} submit={(text) => answer({ text })} onNext={advance} />
            ) : mode === 'match' ? (
              <MatchItem item={item} busy={submitting} submit={(optionId) => answer({ optionId })} onNext={advance} total={practice.total} />
            ) : (
              <ChoiceItem item={item} busy={submitting} submit={(optionId) => answer({ optionId })} onNext={advance} />
            )}
          </motion.div>
        </AnimatePresence>
      ) : null}

      <Sheet open={exitOpen} onOpenChange={setExitOpen}>
        <SheetContent title={t('session.exitTitle')} description={t('session.exitText')}>
          <div className="grid gap-3 pb-2">
            <Button
              size="lg"
              onClick={() => {
                refresh();
                router.push('/learn/home');
              }}
            >
              {t('session.exitConfirm')}
            </Button>
            <Button size="lg" variant="secondary" onClick={() => setExitOpen(false)}>
              {t('session.keepGoing')}
            </Button>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}

// --- Flashcards ----------------------------------------------------------------------------

const RATINGS: { rating: Rating; key: 'again' | 'hard' | 'good' | 'easy'; cls: string; dot: string }[] = [
  { rating: 'again', key: 'again', cls: 'bg-danger-soft text-danger', dot: 'bg-danger' },
  { rating: 'hard', key: 'hard', cls: 'bg-warning-soft text-warning', dot: 'bg-warning' },
  { rating: 'good', key: 'good', cls: 'bg-info-soft text-info', dot: 'bg-info' },
  { rating: 'easy', key: 'easy', cls: 'bg-success-soft text-success', dot: 'bg-success' },
];

function CardItem({ item, busy, onRate }: { item: Item; busy: boolean; onRate: (r: Rating) => void }) {
  const { t, settings } = useApp();
  const word = item.word!;
  const englishFront = item.prompt === word.term.en;
  const [flipped, setFlipped] = useState(false);
  const [exampleShown, setExampleShown] = useState(!settings?.hideExample);
  const example = word.term.examples[0];

  // Auto-play: English front plays at once; native front plays when the English side is revealed.
  useEffect(() => {
    if (settings?.autoplay && (englishFront || flipped)) speak(word.term.en);
  }, [settings?.autoplay, englishFront, flipped, word.term.en]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        setFlipped(true);
      }
      if (flipped && !busy && ['1', '2', '3', '4'].includes(e.key)) onRate(RATINGS[Number(e.key) - 1]!.rating);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [flipped, busy, onRate]);

  return (
    <div className="flex flex-1 flex-col">
      <div className="relative flex-1 [perspective:1400px]" style={{ minHeight: 380 }}>
        <motion.div
          className="preserve-3d absolute inset-0"
          animate={{ rotateY: flipped ? 180 : 0 }}
          transition={{ type: 'spring', stiffness: 260, damping: 26 }}
        >
          {/* Front */}
          <div
            role="button"
            tabIndex={0}
            aria-label={t('session.tap')}
            onClick={() => setFlipped(true)}
            className="backface-hidden absolute inset-0 flex flex-col items-center justify-center rounded-[28px] border border-border/70 bg-card p-7 text-center shadow-[0_24px_48px_-28px_rgba(24,24,27,0.25)]"
            data-testid="card-front"
          >
            {englishFront && <AudioButton wordId={word.id} text={word.term.en} size="lg" className="absolute top-5 right-5" />}
            <p className="text-[34px] leading-tight font-bold tracking-tight break-words">{item.prompt}</p>
            {englishFront && word.term.ipa && <p className="mt-2 text-lg text-muted-foreground">{word.term.ipa}</p>}
            {englishFront && example && (
              exampleShown ? (
                <p className="mt-6 max-w-72 text-[15px] text-muted-foreground italic">{example.en}</p>
              ) : (
                <button type="button" className="mt-6 text-sm font-medium text-primary" onClick={(e) => { e.stopPropagation(); setExampleShown(true); }}>
                  {t('session.showExample')}
                </button>
              )
            )}
            <p className="absolute bottom-6 text-sm font-medium text-muted-foreground">{t('session.tap')}</p>
          </div>
          {/* Back */}
          <div
            className="backface-hidden absolute inset-0 flex flex-col items-center justify-center rounded-[28px] border border-primary/20 bg-card p-7 text-center shadow-[0_24px_48px_-28px_rgba(99,91,255,0.45)] [transform:rotateY(180deg)]"
            data-testid="card-back"
          >
            <AudioButton wordId={word.id} text={word.term.en} size="lg" className="absolute top-5 right-5" />
            <p className="text-[28px] leading-tight font-bold tracking-tight">{word.term.en}</p>
            {word.term.ipa && <p className="mt-1 text-muted-foreground">{word.term.ipa}</p>}
            <p className="mt-4 text-2xl font-semibold text-primary">{word.term.translation}</p>
            {example && (
              <div className="mt-6 max-w-72 space-y-1">
                <p className="text-[15px] italic">{example.en}</p>
                {example.translation && <p className="text-sm text-muted-foreground">{example.translation}</p>}
              </div>
            )}
          </div>
        </motion.div>
      </div>

      <div className="mt-6 h-[76px]">
        <AnimatePresence>
          {flipped && (
            <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="grid grid-cols-4 gap-2">
              {RATINGS.map((r) => (
                <button
                  key={r.rating}
                  type="button"
                  disabled={busy}
                  data-testid={`rate-${r.rating}`}
                  onClick={() => onRate(r.rating)}
                  className={cn('flex h-[76px] flex-col items-center justify-center rounded-2xl font-semibold transition-transform active:scale-95 disabled:opacity-60', r.cls)}
                >
                  <span className="flex items-center gap-1.5 text-[15px]">
                    <span className={cn('size-2 rounded-full', r.dot)} />
                    {t(`session.${r.key}`)}
                  </span>
                  <span className="mt-0.5 text-[11px] font-medium opacity-80">{t(`session.${r.key}Hint`)}</span>
                </button>
              ))}
            </motion.div>
          )}
        </AnimatePresence>
        {!flipped && (
          <Button size="lg" variant="secondary" className="h-[76px] w-full text-base" onClick={() => setFlipped(true)}>
            {t('session.tap')}
          </Button>
        )}
      </div>
    </div>
  );
}

// --- Tests ---------------------------------------------------------------------------------

function Feedback({ result, onNext }: { result: Result; onNext: () => void }) {
  const { t } = useApp();
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      className={cn('mt-6 rounded-3xl p-5', result.correct ? 'bg-success-soft' : 'bg-danger-soft')}
      data-testid="feedback"
    >
      <p className={cn('flex items-center gap-2 text-lg font-bold', result.correct ? 'text-success' : 'text-danger')}>
        {result.correct ? <Check className="size-5" /> : <X className="size-5" />}
        {result.correct ? t('session.correct') : t('session.wrong')}
      </p>
      {!result.correct && result.solution && <p className="mt-1 font-medium">{t('session.answer', { text: result.solution })}</p>}
      <Button ref={ref} size="lg" className={cn('mt-4 w-full', result.correct ? 'bg-success shadow-none' : 'bg-danger shadow-none')} onClick={onNext}>
        {t('session.next')}
      </Button>
    </motion.div>
  );
}

function Prompt({ label, text }: { label: string; text: string }) {
  return (
    <div className="mb-6 rounded-[28px] border border-border/70 bg-card px-6 py-10 text-center">
      <p className="text-sm font-medium text-muted-foreground">{label}</p>
      <p className="mt-2 text-[30px] leading-tight font-bold tracking-tight break-words" data-testid="prompt">
        {text}
      </p>
    </div>
  );
}

function ChoiceItem({ item, busy, submit, onNext }: { item: Item; busy: boolean; submit: (optionId: string) => Promise<Result | null>; onNext: (r: Result) => void }) {
  const { t } = useApp();
  const [picked, setPicked] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);

  async function choose(id: string) {
    if (result || busy) return;
    setPicked(id);
    const r = await submit(id);
    if (!r) return setPicked(null);
    if (r.correct) haptic.success();
    else haptic.error();
    setResult(r);
  }

  return (
    <div className="flex flex-1 flex-col">
      <Prompt label={t('session.chooseTranslation')} text={item.prompt} />
      <div className="grid gap-3">
        {item.options?.map((o) => {
          const isPicked = picked === o.id;
          const isSolution = result && o.text === result.solution;
          return (
            <button
              key={o.id}
              type="button"
              data-testid="option"
              disabled={Boolean(result) || busy}
              onClick={() => void choose(o.id)}
              className={cn(
                'flex min-h-14 items-center justify-between rounded-2xl border-2 bg-card px-5 py-3 text-left text-[17px] font-medium transition-colors',
                !result && 'border-border hover:border-primary/40',
                result && isSolution && 'border-success bg-success-soft text-success',
                result && isPicked && !result.correct && 'border-danger bg-danger-soft text-danger',
                result && !isSolution && !isPicked && 'border-border opacity-60',
              )}
            >
              {o.text}
              {busy && isPicked && <Loader2 className="size-4 animate-spin" />}
              {result && isSolution && <Check className="size-5" />}
            </button>
          );
        })}
      </div>
      {result && <Feedback result={result} onNext={() => onNext(result)} />}
    </div>
  );
}

function WritingItem({ item, busy, submit, onNext }: { item: Item; busy: boolean; submit: (text: string) => Promise<Result | null>; onNext: (r: Result) => void }) {
  const { t } = useApp();
  const [text, setText] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  // Native prompt → type English. A Latin-only prompt means the English side is shown.
  const typeEnglish = !/^[\x20-\x7e’']+$/.test(item.prompt);

  async function check(e: React.FormEvent) {
    e.preventDefault();
    if (!text.trim() || result) return;
    const r = await submit(text);
    if (!r) return;
    if (r.correct) haptic.success();
    else haptic.error();
    setResult(r);
  }

  return (
    <form onSubmit={check} className="flex flex-1 flex-col">
      <Prompt label={typeEnglish ? t('session.typeEnglish') : t('session.typeNative')} text={item.prompt} />
      <Input
        value={text}
        onChange={(e) => setText(e.target.value)}
        disabled={Boolean(result)}
        autoFocus
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        aria-label={typeEnglish ? t('session.typeEnglish') : t('session.typeNative')}
        className={cn('h-14 text-center text-xl font-medium', result && (result.correct ? 'border-success text-success' : 'border-danger text-danger'))}
        data-testid="writing-input"
      />
      {!result && (
        <Button type="submit" size="lg" className="mt-4 w-full" disabled={!text.trim() || busy}>
          {busy && <Loader2 className="animate-spin" />}
          {t('session.check')}
        </Button>
      )}
      {result && <Feedback result={result} onNext={() => onNext(result)} />}
    </form>
  );
}

function MatchItem({ item, busy, submit, onNext, total }: { item: Item; busy: boolean; submit: (optionId: string) => Promise<Result | null>; onNext: (r: Result) => void; total: number }) {
  const { t } = useApp();
  const [pairs, setMatched] = useState<{ group: number; prompt: string; answer: string; correct: boolean }[]>([]);
  const [flash, setFlash] = useState<{ id: string; correct: boolean; solution?: string } | null>(null);
  // The server groups match items in fives; only the current group's pairs are shown.
  const group = Math.floor(item.position / 5);
  const matched = pairs.filter((p) => p.group === group);

  async function choose(id: string) {
    if (busy || flash) return;
    const r = await submit(id);
    if (!r) return;
    if (r.correct) haptic.success();
    else haptic.error();
    setFlash({ id, correct: Boolean(r.correct), solution: r.solution });
    setTimeout(() => {
      setMatched((m) => [...m, { group, prompt: item.prompt, answer: r.solution ?? '', correct: Boolean(r.correct) }]);
      setFlash(null);
      onNext(r);
    }, r.correct ? 450 : 1100);
  }

  return (
    <div className="flex flex-1 flex-col">
      <p className="mb-3 text-center text-sm font-medium text-muted-foreground">
        {t('session.matchHint')} · {Math.floor(item.position / 5) + 1}/{Math.ceil(total / 5)}
      </p>
      <Prompt label="" text={item.prompt} />
      <div className="grid grid-cols-2 gap-3">
        {item.options?.map((o) => (
          <button
            key={o.id}
            type="button"
            data-testid="option"
            disabled={busy || Boolean(flash)}
            onClick={() => void choose(o.id)}
            className={cn(
              'min-h-16 rounded-2xl border-2 bg-card px-3 py-3 text-[15px] font-medium transition-colors',
              !flash && 'border-border hover:border-primary/40',
              flash?.id === o.id && (flash.correct ? 'border-success bg-success-soft text-success' : 'border-danger bg-danger-soft text-danger'),
              flash && !flash.correct && o.text === flash.solution && 'border-success text-success',
            )}
          >
            {o.text}
          </button>
        ))}
      </div>
      {matched.length > 0 && (
        <div className="mt-6">
          <p className="mb-2 text-xs font-semibold text-muted-foreground uppercase">{t('session.matched')}</p>
          <ul className="space-y-2">
            {matched.map((m, i) => (
              <li key={i} className={cn('flex items-center justify-between rounded-xl px-4 py-2 text-sm', m.correct ? 'bg-success-soft' : 'bg-danger-soft')}>
                <span className="font-medium">{m.prompt}</span>
                <span className={m.correct ? 'text-success' : 'text-danger'}>{m.answer}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

// --- Results -------------------------------------------------------------------------------

function Results({ practice, mode }: { practice: Practice; mode: Mode }) {
  const { t, firstName } = useApp();
  const router = useRouter();
  const home = useHome();
  const { launch, pending } = useLaunchPractice();
  const time = minutesSeconds(practice.activeSeconds);
  const cards = mode === 'cards';
  const good = cards ? practice.remembered : practice.correct;
  const great = good >= practice.completed * 0.8;

  const stats = useMemo(
    () => [
      { icon: Target, label: cards ? t('result.reviewed', { n: practice.completed }) : t('result.answered', { n: practice.completed }), tone: 'text-primary bg-primary-soft' },
      { icon: Check, label: cards ? t('result.remembered', { n: practice.remembered }) : t('result.correct', { n: practice.correct }), tone: 'text-success bg-success-soft' },
      { icon: RotateCcw, label: t('result.needPractice', { n: practice.errors }), tone: 'text-warning bg-warning-soft' },
      { icon: Clock, label: t('result.time', time), tone: 'text-info bg-info-soft' },
    ],
    [cards, practice, t, time],
  );

  return (
    <motion.div initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} className="flex min-h-[calc(100dvh-3rem)] flex-col justify-center" data-testid="results">
      <div className="mb-6 text-center">
        <motion.div initial={{ scale: 0.4, rotate: -20 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: 'spring', stiffness: 260, damping: 14 }} className="mx-auto mb-4 grid size-20 place-items-center rounded-[28px] bg-primary text-white shadow-[0_20px_40px_-16px_var(--primary)]">
          <Sparkles className="size-10" />
        </motion.div>
        <h1 className="text-[28px] font-bold tracking-tight">{great ? t('result.great', { name: firstName }) : t('result.good', { name: firstName })}</h1>
      </div>
      <ul className="space-y-2.5">
        {stats.map(({ icon: Icon, label, tone }) => (
          <li key={label} className="flex items-center gap-3 rounded-2xl border border-border/70 bg-card p-3.5">
            <span className={cn('grid size-10 place-items-center rounded-xl', tone)}>
              <Icon className="size-5" />
            </span>
            <span className="font-medium">{label}</span>
          </li>
        ))}
        {home.data && (
          <li className="flex items-center gap-3 rounded-2xl bg-warning-soft p-3.5 font-semibold text-warning" data-testid="result-streak">
            <span className="grid size-10 place-items-center rounded-xl bg-warning/15">
              <Flame className="size-5 fill-warning/30" />
            </span>
            🔥 {t('result.streak', { n: home.data.stats.streak })}
          </li>
        )}
      </ul>
      <div className="mt-8 grid gap-3">
        {practice.errors > 0 && (
          <Button size="lg" disabled={pending} onClick={() => launch({ mode: 'cards', scope: 'mistakes', previousId: practice.id })}>
            <RotateCcw /> {t('result.mistakes')}
          </Button>
        )}
        <Button size="lg" variant={practice.errors > 0 ? 'secondary' : 'default'} disabled={pending} onClick={() => launch({ mode: 'cards', scope: 'daily' })}>
          {t('result.continue')}
        </Button>
        <Button size="lg" variant="ghost" onClick={() => router.push('/learn/home')}>
          <Home /> {t('result.home')}
        </Button>
      </div>
    </motion.div>
  );
}
