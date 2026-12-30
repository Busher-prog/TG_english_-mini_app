'use client';

import { useState } from 'react';
import { usePlan, useOwnerConfig, useOwnerOverview, useOwnerRequests, useOwnerTeachers, useTeacherWrite } from '@/client/teacher-hooks';
import type { OwnerTeacher, PlanId, PlatformConfig } from '@/client/types';
import { useCabinet, type CabinetKey } from '@/components/cabinet/i18n';
import { useEur } from '@/components/cabinet/plan';
import { CabinetFailed, useErrorText, useFormat } from '@/components/cabinet/ui';
import { useToast } from '@/components/student/toast';
import { Field, Loading, PageTitle, Panel, Select, TextInput } from '@/components/teacher/common';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Switch } from '@/components/ui/switch';

const PLANS: PlanId[] = ['free', 'essential', 'pro', 'expert'];
const FEATURES = ['packages', 'exports', 'parentReports', 'advancedFinance', 'aiProgress', 'branding'] as const;
const eur2 = (n: number) => `€${n.toFixed(n < 1 ? 3 : 2)}`;

function Budget() {
  const { t } = useCabinet();
  const o = useOwnerOverview();
  if (o.isPending) return <Loading rows={2} />;
  if (o.isError) return <CabinetFailed error={o.error} onRetry={() => void o.refetch()} />;
  const d = o.data;
  const bar = (used: number, cap: number, label: string, id: string) => (
    <div data-testid={id}>
      <div className="mb-1 flex justify-between text-sm">
        <span>{label}</span>
        <span className="tabular-nums">
          {eur2(used)} / {eur2(cap)}
        </span>
      </div>
      <Progress value={cap ? (used / cap) * 100 : 100} indicatorClassName={used >= cap * 0.9 ? 'bg-warning' : undefined} />
    </div>
  );
  const stat = (key: CabinetKey, value: React.ReactNode) => (
    <div className="rounded-xl border border-border p-3">
      <p className="text-xs text-muted-foreground">{t(key)}</p>
      <p className="text-lg font-semibold tabular-nums">{value}</p>
    </div>
  );
  return (
    <div className="space-y-5">
      <div className="grid gap-4 md:grid-cols-2">
        {bar(d.budget.today, d.budget.dailyBudgetEur, t('owner.budgetToday'), 'owner-budget-day')}
        {bar(d.budget.month, d.budget.monthlyBudgetEur, t('owner.budgetMonth'), 'owner-budget-month')}
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {stat('owner.gens', `${d.ai.succeeded} / ${d.ai.total}`)}
        {stat('owner.failed', d.ai.failed)}
        {stat('owner.avgCost', d.ai.avgCostEur !== undefined ? eur2(d.ai.avgCostEur) : '—')}
        {stat('owner.avgTokens', d.ai.avgInputTokens !== undefined ? `${d.ai.avgInputTokens} → ${d.ai.avgOutputTokens ?? '—'}` : '—')}
        {stat('owner.teachers', d.product.teachers)}
        {stat('owner.students', d.product.students)}
        {stat('owner.parents', d.product.parents)}
        {stat('owner.cards', d.ai.cards)}
      </div>
      <p className="text-xs text-muted-foreground">
        {PLANS.map((p) => `${t(`plan.name.${p}` as CabinetKey)}: ${d.plans[p]}`).join(' · ')} · {t('owner.assignedMrr', { sum: `€${(d.assignedMrrCents / 100).toFixed(2)}` })}
      </p>
    </div>
  );
}

function ConfigForm({ initial }: { initial: PlatformConfig }) {
  const { t } = useCabinet();
  const toast = useToast();
  const errorText = useErrorText();
  const save = useTeacherWrite('put_owner_config');
  const [c, setC] = useState(initial);
  const ai = <K extends keyof PlatformConfig['ai']>(k: K, v: PlatformConfig['ai'][K]) => setC({ ...c, ai: { ...c.ai, [k]: v } });
  const plan = (id: PlanId, patch: Partial<PlatformConfig['plans'][PlanId]>) => setC({ ...c, plans: { ...c.plans, [id]: { ...c.plans[id], ...patch } } });
  const num = (v: string) => (v === '' ? 0 : Number(v));
  const aiNum = (k: 'inputEurPerMTok' | 'outputEurPerMTok' | 'maxTranscriptChars' | 'maxOutputTokens' | 'maxAttempts' | 'teacherPerHour' | 'systemPerMinute' | 'dailyBudgetEur' | 'monthlyBudgetEur', step = '1') => (
    <Field label={t(`owner.ai.${k}` as CabinetKey)} htmlFor={`ai-${k}`}>
      <TextInput id={`ai-${k}`} type="number" step={step} min={0} value={c.ai[k]} onChange={(e) => ai(k, num(e.target.value))} data-testid={`ai-${k}`} />
    </Field>
  );
  return (
    <form
      className="space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate({ body: c as never }, { onSuccess: () => toast(t('owner.saved')), onError: (x) => toast(errorText(x), 'error') });
      }}
    >
      <section className="space-y-3">
        <h3 className="font-semibold">{t('owner.aiSection')}</h3>
        <label className="flex items-center gap-3 text-sm">
          <Switch checked={c.ai.enabled} onCheckedChange={(v) => ai('enabled', v)} data-testid="ai-enabled" /> {t('owner.ai.enabled')}
        </label>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {aiNum('dailyBudgetEur', '0.01')}
          {aiNum('monthlyBudgetEur', '0.01')}
          <Field label={t('owner.ai.model')} htmlFor="ai-model">
            <TextInput id="ai-model" value={c.ai.model} onChange={(e) => ai('model', e.target.value)} />
          </Field>
          {aiNum('inputEurPerMTok', '0.01')}
          {aiNum('outputEurPerMTok', '0.01')}
          {aiNum('maxTranscriptChars')}
          {aiNum('maxOutputTokens')}
          {aiNum('maxAttempts')}
          {aiNum('teacherPerHour')}
          {aiNum('systemPerMinute')}
        </div>
      </section>
      <section className="space-y-3">
        <h3 className="font-semibold">{t('owner.plansSection')}</h3>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5 size-4 accent-primary" checked={c.signupOpen} onChange={(e) => setC({ ...c, signupOpen: e.target.checked })} data-testid="signup-open" />
          <span>
            <span className="font-medium">{t('owner.signupOpen')}</span>
            <span className="block text-xs text-muted-foreground">{t('owner.signupOpenHint')}</span>
          </span>
        </label>
        <Field label={t('owner.defaultPlan')} htmlFor="default-plan" hint={t('owner.defaultPlanHint')}>
          <Select id="default-plan" value={c.defaultPlan} onChange={(e) => setC({ ...c, defaultPlan: e.target.value as PlanId })} data-testid="default-plan">
            {PLANS.map((p) => (
              <option key={p} value={p}>
                {t(`plan.name.${p}` as CabinetKey)}
              </option>
            ))}
          </Select>
        </Field>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-2 pr-3" />
                {PLANS.map((p) => (
                  <th key={p} className="py-2 pr-3 font-medium">
                    {t(`plan.name.${p}` as CabinetKey)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {(
                [
                  ['owner.offered', (p: PlanId) => <Switch checked={c.plans[p].offered} onCheckedChange={(v) => plan(p, { offered: v })} aria-label={t('owner.offered')} />],
                  ['owner.price', (p: PlanId) => <TextInput type="number" min={0} step="0.01" className="h-9" value={c.plans[p].priceEurCents / 100} onChange={(e) => plan(p, { priceEurCents: Math.round(num(e.target.value) * 100) })} />],
                  [
                    'owner.studentsLimit',
                    (p: PlanId) => (
                      <TextInput type="number" min={1} className="h-9" placeholder="∞" value={c.plans[p].activeStudents ?? ''} onChange={(e) => plan(p, { activeStudents: e.target.value === '' ? null : num(e.target.value) })} data-testid={`limit-${p}-students`} />
                    ),
                  ],
                  ['owner.aiLimit', (p: PlanId) => <TextInput type="number" min={0} className="h-9" value={c.plans[p].aiLessons} onChange={(e) => plan(p, { aiLessons: num(e.target.value) })} data-testid={`limit-${p}-ai`} />],
                  ['owner.cardsLimit', (p: PlanId) => <TextInput type="number" min={1} max={30} className="h-9" value={c.plans[p].cardsPerLesson} onChange={(e) => plan(p, { cardsPerLesson: num(e.target.value) })} />],
                  ...FEATURES.map(
                    (f) =>
                      [
                        `plan.f.${f}`,
                        (p: PlanId) => <Switch checked={c.plans[p].features[f]} onCheckedChange={(v) => plan(p, { features: { ...c.plans[p].features, [f]: v } })} aria-label={t(`plan.f.${f}` as CabinetKey)} />,
                      ] as const,
                  ),
                ] as const
              ).map(([key, cell]) => (
                <tr key={key}>
                  <td className="py-2 pr-3 text-muted-foreground">{t(key as CabinetKey)}</td>
                  {PLANS.map((p) => (
                    <td key={p} className="py-2 pr-3">
                      {cell(p)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <Button type="submit" disabled={save.isPending} data-testid="owner-save">
        {t('common.save')}
      </Button>
    </form>
  );
}

function TeacherRow({ x }: { x: OwnerTeacher }) {
  const { t } = useCabinet();
  const toast = useToast();
  const errorText = useErrorText();
  const setPlan = useTeacherWrite('put_owner_teachers_id_plan');
  const grant = useTeacherWrite('post_owner_teachers_id_credits');
  const [lessons, setLessons] = useState('');
  const onError = (e: unknown) => toast(errorText(e), 'error');
  return (
    <tr className="align-top" data-testid="owner-teacher">
      <td className="py-3 pr-3">
        <p className="font-medium break-all">{x.email || x.id}</p>
        {x.requested.length > 0 && <Badge variant="warning">{t('owner.wants', { plan: x.requested.map((p) => t(`plan.name.${p}` as CabinetKey)).join(', ') })}</Badge>}
      </td>
      <td className="py-3 pr-3">
        <Select
          aria-label={t('owner.plan')}
          className="h-9 w-auto"
          value={x.plan}
          disabled={setPlan.isPending}
          onChange={(e) => setPlan.mutate({ path: { id: x.id }, body: { plan: e.target.value as PlanId } }, { onSuccess: () => toast(t('owner.saved')), onError })}
          data-testid="owner-teacher-plan"
        >
          {PLANS.map((p) => (
            <option key={p} value={p}>
              {t(`plan.name.${p}` as CabinetKey)}
            </option>
          ))}
        </Select>
        {!x.assigned && <p className="mt-1 text-xs text-muted-foreground">{t('owner.byDefault')}</p>}
      </td>
      <td className="py-3 pr-3 tabular-nums">{x.studentLimit === null ? x.students : `${x.students} / ${x.studentLimit}`}</td>
      <td className="py-3 pr-3 tabular-nums">
        {x.aiUsed} / {x.aiLimit}
        {x.purchased > 0 && <span className="block text-xs text-muted-foreground">+{x.purchased}</span>}
      </td>
      <td className="py-3 pr-3 tabular-nums">{eur2(x.costEur)}</td>
      <td className="py-3">
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            grant.mutate({ path: { id: x.id }, body: { lessons: Number(lessons), reason: t('owner.grantReason') } }, { onSuccess: () => (setLessons(''), toast(t('owner.saved'))), onError });
          }}
        >
          <TextInput type="number" min={1} max={10000} className="h-9 w-20" value={lessons} onChange={(e) => setLessons(e.target.value)} aria-label={t('owner.grant')} />
          <Button type="submit" size="sm" variant="outline" disabled={!lessons || grant.isPending}>
            {t('owner.grant')}
          </Button>
        </form>
      </td>
    </tr>
  );
}

function Teachers() {
  const { t } = useCabinet();
  const list = useOwnerTeachers();
  const [q, setQ] = useState('');
  const [all, setAll] = useState(false);
  if (list.isPending) return <Loading rows={3} />;
  if (list.isError) return <CabinetFailed error={list.error} onRetry={() => void list.refetch()} />;
  const found = list.data.filter((x) => !q || x.email.toLowerCase().includes(q.toLowerCase()));
  const rows = all ? found : found.slice(0, 50);
  return (
    <div className="overflow-x-auto">
      <TextInput type="search" className="mb-3 max-w-sm" placeholder={t('owner.find')} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t('owner.find')} />
      <table className="w-full min-w-[760px] text-sm">
        <thead className="text-left text-xs text-muted-foreground">
          <tr>
            <th className="py-2 pr-3 font-medium">{t('owner.teacher')}</th>
            <th className="py-2 pr-3 font-medium">{t('owner.plan')}</th>
            <th className="py-2 pr-3 font-medium">{t('owner.students')}</th>
            <th className="py-2 pr-3 font-medium">{t('plan.aiLessons')}</th>
            <th className="py-2 pr-3 font-medium">{t('owner.cost')}</th>
            <th className="py-2 font-medium">{t('owner.grant')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((x) => (
            <TeacherRow key={x.id} x={x} />
          ))}
        </tbody>
      </table>
      {rows.length < found.length && (
        <Button variant="ghost" size="sm" className="mt-2" onClick={() => setAll(true)}>
          {t('owner.showAll', { n: found.length })}
        </Button>
      )}
    </div>
  );
}

function Requests() {
  const { t } = useCabinet();
  const fmt = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const list = useOwnerRequests();
  const resolve = useTeacherWrite('post_owner_requests_id_resolve');
  if (list.isPending) return <Loading rows={2} />;
  if (list.isError) return <CabinetFailed error={list.error} onRetry={() => void list.refetch()} />;
  if (!list.data.length) return <p className="text-sm text-muted-foreground">{t('owner.noRequests')}</p>;
  return (
    <ul className="divide-y divide-border" data-testid="owner-requests">
      {list.data.map((r) => (
        <li key={r.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
          <span className="min-w-0 flex-1 break-all">
            {r.email} → <b>{t(`plan.name.${r.plan}` as CabinetKey)}</b>
            <span className="block text-xs text-muted-foreground">
              {fmt.dateTime(r.createdAt)} · {t(`owner.reason.${r.reason}` as CabinetKey)}
            </span>
          </span>
          {r.status === 'open' ? (
            <Button size="sm" variant="ghost" disabled={resolve.isPending} onClick={() => resolve.mutate({ path: { id: r.id }, body: { status: 'dismissed' } }, { onError: (e) => toast(errorText(e), 'error') })}>
              {t('owner.dismiss')}
            </Button>
          ) : (
            <Badge variant="muted">{t(`owner.status.${r.status}` as CabinetKey)}</Badge>
          )}
        </li>
      ))}
    </ul>
  );
}

/** The platform owner’s page: budget and AI spend, plans and limits, teachers, «хочу тариф» requests. */
export default function OwnerPage() {
  const { t } = useCabinet();
  const me = usePlan();
  const config = useOwnerConfig();
  const eur = useEur();
  if (me.isPending) return <Loading rows={4} />;
  if (!me.data?.owner) return <CabinetFailed error={null} />;
  return (
    <>
      <PageTitle title={t('owner.title')} subtitle={t('owner.subtitle')} />
      <div className="space-y-6">
        <Panel title={t('owner.overview')}>
          <Budget />
        </Panel>
        <Panel title={t('owner.requests')}>
          <Requests />
        </Panel>
        <Panel title={t('owner.teachersSection')}>
          <Teachers />
        </Panel>
        <Panel title={t('owner.settings')}>
          {config.isPending ? <Loading rows={4} /> : config.isError ? <CabinetFailed error={config.error} onRetry={() => void config.refetch()} /> : <ConfigForm key={JSON.stringify(config.data)} initial={config.data} />}
          <p className="mt-4 text-xs text-muted-foreground">{t('owner.packsNote', { packs: config.data?.packs.map((p) => `${p.lessons} → ${eur(p.priceEurCents)}`).join(', ') ?? '' })}</p>
        </Panel>
      </div>
    </>
  );
}
