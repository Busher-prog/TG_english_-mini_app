'use client';

import { useQueryClient } from '@tanstack/react-query';
import { Check, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { isApiError } from '@/client/errors';
import { usePlan, useTeacherWrite } from '@/client/teacher-hooks';
import type { PlanId, TeacherPlan } from '@/client/types';
import { useToast } from '@/components/student/toast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';
import { useCabinet, type CabinetKey } from './i18n';
import { BASE } from './shell';
import { useErrorText, useFormat } from './ui';

export type Need = 'students' | 'ai' | 'feature';
const FEATURE_KEYS = ['packages', 'exports', 'parentReports', 'advancedFinance', 'aiProgress', 'branding'] as const;

export function useEur() {
  const { locale } = useCabinet();
  return (cents: number) => new Intl.NumberFormat(locale === 'en' ? 'en-IE' : locale === 'uk' ? 'uk-UA' : 'ru-RU', { style: 'currency', currency: 'EUR', minimumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100);
}

/** «X из Y»: used against a limit; no limit is written as such, not as a big number. */
export function Meter({ label, used, limit, testid }: { label: string; used: number; limit: number | null; testid?: string }) {
  const { t } = useCabinet();
  const full = limit !== null && used >= limit;
  return (
    <div data-testid={testid}>
      <div className="mb-1 flex items-baseline justify-between gap-2 text-sm">
        <span>{label}</span>
        <span className={cn('tabular-nums', full ? 'font-semibold text-warning' : 'text-muted-foreground')}>{limit === null ? t('plan.unlimitedOf', { n: used }) : t('plan.of', { n: used, m: limit })}</span>
      </div>
      {limit !== null && <Progress value={limit ? (used / limit) * 100 : 100} indicatorClassName={full ? 'bg-warning' : undefined} />}
    </div>
  );
}

function PlanCard({ plan, current, data, need }: { plan: TeacherPlan['plans'][number]; current: boolean; data: TeacherPlan; need?: Need }) {
  const { t } = useCabinet();
  const eur = useEur();
  const toast = useToast();
  const errorText = useErrorText();
  const request = useTeacherWrite('post_teacher_plan_requests');
  const requested = data.requested.includes(plan.id);
  return (
    <div className={cn('flex flex-col gap-3 rounded-2xl border p-4', current ? 'border-primary bg-primary-soft/40' : 'border-border')} data-testid={`plan-${plan.id}`}>
      <div className="flex items-baseline justify-between gap-2">
        <p className="font-semibold">{t(`plan.name.${plan.id}` as CabinetKey)}</p>
        <p className="text-sm">{plan.priceEurCents ? t('plan.perMonth', { price: eur(plan.priceEurCents) }) : t('plan.free')}</p>
      </div>
      <ul className="space-y-1 text-sm text-muted-foreground">
        <li>{plan.activeStudents === null ? t('plan.studentsUnlimited') : t('plan.studentsN', { n: plan.activeStudents })}</li>
        <li>{t('plan.aiN', { n: plan.aiLessons })}</li>
        {FEATURE_KEYS.filter((f) => plan.features[f]).map((f) => (
          <li key={f} className="flex items-center gap-1.5">
            <Check className="size-3.5 text-success" /> {t(`plan.f.${f}` as CabinetKey)}
          </li>
        ))}
      </ul>
      <div className="mt-auto">
        {current ? (
          <Badge variant="info">{t('plan.current')}</Badge>
        ) : requested ? (
          <p className="text-xs text-muted-foreground" data-testid="plan-requested">
            {t('plan.requested')}
          </p>
        ) : (
          <Button
            size="sm"
            variant="outline"
            disabled={request.isPending}
            data-testid={`plan-want-${plan.id}`}
            onClick={() => request.mutate({ body: { plan: plan.id as PlanId, reason: need ?? 'manual' } }, { onSuccess: () => toast(t('plan.requestSent')), onError: (e) => toast(errorText(e), 'error') })}
          >
            {t('plan.want')}
          </Button>
        )}
      </div>
    </div>
  );
}

/** Settings → «Тариф»: the plan, what is used, and the plans to ask for. */
export function PlanPanelBody({ need }: { need?: Need }) {
  const { t } = useCabinet();
  const fmt = useFormat();
  const plan = usePlan();
  if (plan.isPending) return <div className="h-40 animate-pulse rounded-2xl bg-muted" />;
  if (plan.isError) return <p className="text-sm text-danger">{t('common.error')}</p>;
  const d = plan.data;
  const order = d.plans.map((p) => p.id);
  const shown = need ? d.plans.filter((p) => order.indexOf(p.id) >= order.indexOf(d.plan)) : d.plans;
  return (
    <div className="space-y-5" data-testid="plan-panel">
      <div className="grid gap-4 sm:grid-cols-2">
        <Meter label={t('plan.students')} used={d.students.used} limit={d.students.limit} testid="plan-students" />
        <Meter label={t('plan.aiLessons')} used={d.ai.used} limit={d.ai.limit} testid="plan-ai" />
      </div>
      <p className="text-xs text-muted-foreground">
        {t('plan.renews', { date: fmt.date(d.ai.renewsOn) })}
        {d.ai.purchased > 0 && ` · ${t('plan.purchased', { n: d.ai.purchased })}`}
        {d.students.limit !== null && d.students.used > d.students.limit && <span className="block text-warning">{t('plan.overLimit')}</span>}
      </p>
      <div className="grid gap-3 md:grid-cols-3">
        {shown.map((p) => (
          <PlanCard key={p.id} plan={p} current={p.id === d.plan} data={d} need={need} />
        ))}
      </div>
      <p className="text-xs text-muted-foreground">{t('plan.howToSwitch')}</p>
    </div>
  );
}

const NUDGE: Record<string, Need> = { PLAN_LIMIT: 'students', AI_LIMIT: 'ai', FEATURE_LOCKED: 'feature' };

/**
 * One place for every «limit reached» answer: whatever action hit it, the teacher sees what the next
 * plan gives and can ask for it (or archive a student). Nothing is charged here.
 */
export function UpgradeHost() {
  const { t } = useCabinet();
  const qc = useQueryClient();
  const [need, setNeed] = useState<Need | null>(null);
  useEffect(
    () =>
      qc.getMutationCache().subscribe((e) => {
        const err = e.type === 'updated' && e.action.type === 'error' ? e.action.error : null;
        if (isApiError(err) && NUDGE[err.code]) setNeed(NUDGE[err.code]!);
      }),
    [qc],
  );
  return (
    <Dialog open={need !== null} onOpenChange={(o) => !o && setNeed(null)}>
      <DialogContent title={need ? t(`plan.nudge.${need}` as CabinetKey) : ''} className="max-w-3xl">
        {need && (
          <div className="space-y-4" data-testid="upgrade-dialog">
            <p className="text-sm text-muted-foreground">{t(`plan.nudge.${need}.text` as CabinetKey)}</p>
            {need === 'students' && (
              <Link href={`${BASE}/students`} onClick={() => setNeed(null)} className="text-sm text-primary hover:underline">
                {t('plan.archiveHint')}
              </Link>
            )}
            <PlanPanelBody need={need} />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Workspace widget body «Lumi AI»: plan, AI lessons used and left, cards made, renewal day. */
export function AiUsage() {
  const { t } = useCabinet();
  const fmt = useFormat();
  const plan = usePlan();
  if (plan.isPending) return <div className="h-32 animate-pulse rounded-2xl bg-muted" />;
  if (plan.isError) return <p className="text-sm text-muted-foreground">{t('common.error')}</p>;
  const d = plan.data;
  const left = Math.max(0, d.ai.limit - d.ai.used);
  return (
    <div className="flex flex-1 flex-col gap-4" data-testid="ai-usage">
      <div className="flex items-center justify-between">
        <Badge variant="info">{t(`plan.name.${d.plan}` as CabinetKey)}</Badge>
        {!d.ai.available && <span className="text-xs text-warning">{t('plan.aiOff')}</span>}
      </div>
      <Meter label={t('plan.aiLessons')} used={d.ai.used} limit={d.ai.limit} />
      <dl className="grid grid-cols-2 gap-3 text-sm">
        <div>
          <dt className="text-xs text-muted-foreground">{t('plan.left')}</dt>
          <dd className="text-xl font-semibold tabular-nums">{left + d.ai.purchased}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t('plan.cards')}</dt>
          <dd className="text-xl font-semibold tabular-nums">{d.ai.cards}</dd>
        </div>
      </dl>
      <p className="text-xs text-muted-foreground">
        {t('plan.renews', { date: fmt.date(d.ai.renewsOn) })}
        {d.ai.purchased > 0 && ` · ${t('plan.purchased', { n: d.ai.purchased })}`}
      </p>
      <Link href={`${BASE}/settings#plan`} className="mt-auto inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
        <Sparkles className="size-4" /> {left === 0 ? t('plan.getMore') : t('plan.open')}
      </Link>
    </div>
  );
}
