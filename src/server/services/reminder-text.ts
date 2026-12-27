import type { Currency } from '@/client/types';
import type { Sql } from '../db';
import { botLocale, texts } from '../telegram/texts';

/**
 * Reminder rules and texts (TEACHER_SPEC §8 «Автонапоминания»), shared by manual «Напомнить», the
 * automatic scenario and the preview, so the teacher sees exactly what the payer will receive.
 */

export type Locale = 'ru' | 'uk' | 'en';

export interface Rules {
  enabled: boolean;
  /** Days relative to a charge's due date, ascending: -2, 0, +3. */
  offsets: number[];
  sendAt: string;
  quietFrom: string;
  quietTo: string;
  packageNotices: boolean;
  templates: Partial<Record<Locale, string>>;
  excluded: string[];
}

export const DEFAULT_RULES: Rules = { enabled: false, offsets: [-2, 0, 3], sendAt: '10:00', quietFrom: '21:00', quietTo: '09:00', packageNotices: true, templates: {}, excluded: [] };

export async function loadRules(sql: Sql, teacherId: string): Promise<Rules> {
  const { rows } = await sql.query<{ enabled: boolean; offsets: number[]; send_at: string; quiet_from: string; quiet_to: string; package_notices: boolean; templates: Rules['templates'] }>(
    'SELECT enabled, offsets, send_at, quiet_from, quiet_to, package_notices, templates FROM learning.reminder_rules WHERE teacher_id = $1',
    [teacherId],
  );
  const { rows: ex } = await sql.query<{ student_id: string }>('SELECT student_id FROM learning.reminder_exclusions WHERE teacher_id = $1 ORDER BY created_at, student_id', [teacherId]);
  const r = rows[0];
  const excluded = ex.map((x) => x.student_id);
  if (!r) return { ...DEFAULT_RULES, excluded };
  return { enabled: r.enabled, offsets: r.offsets, sendAt: r.send_at, quietFrom: r.quiet_from, quietTo: r.quiet_to, packageNotices: r.package_notices, templates: r.templates ?? {}, excluded };
}

export interface DueCharge {
  id: string;
  student_id: string;
  due: string;
  due_on: string;
  period: string | null;
  kind: string;
  profile: { firstName: string; lastName?: string };
}

export function formatMoney(minor: number, currency: Currency): string {
  return `${(minor / 100).toFixed(minor % 100 === 0 ? 0 : 2)} ${currency}`;
}

const dmy = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;

/** {{name}}, {{balance}}, {{currency}}, {{dueDate}}, {{period}} in the teacher's own template. */
export const PLACEHOLDERS = ['name', 'balance', 'currency', 'dueDate', 'period'] as const;

/**
 * What is due, per child: children are named separately and currencies are never added up. With the
 * teacher's template the amount is the payer's total in this one currency.
 */
/** perChild: under a custom text, one line per child when the payer pays for several (amounts stay apart). */
export function paymentText(locale: Locale, due: DueCharge[], currency: Currency, template?: string, perChild = false): string {
  const t = texts(botLocale(locale));
  const byChild = new Map<string, { name: string; sum: number; dueOn: string }>();
  for (const c of due) {
    const x = byChild.get(c.student_id) ?? { name: c.profile.firstName, sum: 0, dueOn: c.due_on };
    x.sum += Number(c.due);
    if (c.due_on < x.dueOn) x.dueOn = c.due_on;
    byChild.set(c.student_id, x);
  }
  if (template?.trim()) {
    const total = due.reduce((n, c) => n + Number(c.due), 0);
    const first = due.reduce((m, c) => (c.due_on < m ? c.due_on : m), due[0]?.due_on ?? '');
    const months = [...new Set(due.map((c) => (c.period ?? c.due_on.slice(0, 7)).slice(0, 7)))].sort().map((p) => `${p.slice(5, 7)}.${p.slice(0, 4)}`);
    const vars: Record<(typeof PLACEHOLDERS)[number], string> = {
      name: [...byChild.values()].map((x) => x.name).join(', '),
      balance: formatMoney(total, currency).replace(` ${currency}`, ''),
      currency,
      dueDate: first ? dmy(first) : '',
      period: months.join(', '),
    };
    const body = template.replace(/\{\{\s*(\w+)\s*\}\}/g, (all, k: string) => (k in vars ? vars[k as keyof typeof vars] : all));
    const lines = perChild && byChild.size > 1 ? `\n\n${[...byChild.values()].map((x) => t.payLine(x.name, formatMoney(x.sum, currency), dmy(x.dueOn))).join('\n')}` : '';
    return (body + lines).slice(0, 3500);
  }
  const lines = [...byChild.values()].map((x) => t.payLine(x.name, formatMoney(x.sum, currency), x.dueOn));
  return `${t.payGreeting}\n${lines.join('\n')}\n${t.payAsk}`;
}

/** Package notice: one lesson left, or the package is used up (with the renewal if it is waiting for payment). */
export function packageText(locale: Locale, name: string, left: number, renewal?: { amountMinor: number; currency: Currency }): string {
  const t = texts(botLocale(locale));
  const head = left > 0 ? t.packageLast(name) : t.packageEmpty(name);
  return renewal ? `${head}\n${t.packageRenewal(formatMoney(renewal.amountMinor, renewal.currency))}` : head;
}
