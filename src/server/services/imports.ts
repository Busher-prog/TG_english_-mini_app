import type { Currency, ImportField, ImportInput, ImportPreview, ImportReport, ImportRow, PlanKind } from '@/client/types';
import { isValidTimeZone, localDate } from '@/domain/time';
import type { Sql } from '../db';
import { fail } from '../errors';
import { createCharge, createPackage, createPayer, setPlan } from './billing';
import { createGroup } from './groups';
import { createStudent, UUID } from './students';

/**
 * CSV import from Notion (TEACHER_SPEC §8 «Переход с Notion»). The preview maps columns, finds
 * duplicates and problem rows and changes nothing. Commit creates students, groups, tariffs,
 * opening debts (kind opening, apart from this period's income) and opening packages. Each row has a
 * key (name + group): a repeated import of the same file adds nothing twice. No messages are sent:
 * payers start unlinked and automatic reminders stay off until the teacher turns them on.
 */

const MAX_BYTES = 1_000_000;
const MAX_ROWS = 1000;
const FIELDS: ImportField[] = ['name', 'group', 'currency', 'plan', 'price', 'packageSize', 'paidLessons', 'usedLessons', 'debt', 'dueOn', 'payer'];

/** Header words per field, checked in this order (the more specific first). */
const GUESS: [ImportField, RegExp][] = [
  ['paidLessons', /(оплач|сплач|paid).*(заня|урок|lesson)|(заня|урок|lesson).*(оплач|сплач|paid)|^paid$/i],
  ['usedLessons', /использ|використ|проведен|проведено|used|attended/i],
  ['packageSize', /(размер|розмір|занят|size).*пакет|пакет.*(размер|розмір|занят|size)|package.*size|^пакет$|^package$/i],
  ['payer', /плательщ|платник|родител|батьк|мама|папа|payer|parent/i],
  ['debt', /долг|борг|задолж|заборг|debt|owed|к оплате|до сплати|balance due|остаток/i],
  ['dueOn', /срок|термін|дата оплат|due/i],
  ['currency', /валют|currency/i],
  ['plan', /тариф|модел|plan|tariff|тип оплат|billing/i],
  ['price', /цен|ціна|вартіст|стоимост|price|rate/i],
  ['group', /групп|група|group/i],
  ['name', /имя|ім.я|ученик|учень|фио|піб|name|student/i],
];

export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const count = (ch: string) => firstLine.split(ch).length - 1;
  const delim = [',', ';', '\t'].sort((a, b) => count(b) - count(a))[0]!;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === delim) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

export function guessMapping(headers: string[]): Partial<Record<ImportField, number>> {
  const m: Partial<Record<ImportField, number>> = {};
  const used = new Set<number>();
  for (const [field, re] of GUESS) {
    const i = headers.findIndex((h, j) => !used.has(j) && re.test(h.trim()));
    if (i >= 0) {
      m[field] = i;
      used.add(i);
    }
  }
  return m;
}

const norm = (s: string) => s.trim().toLocaleLowerCase('ru').replace(/ё/g, 'е').replace(/\s+/g, ' ');

export function parseCurrency(v: string): Currency | null {
  const s = norm(v);
  if (!s) return null;
  if (/^(eur|€|евро|євро|euro)$/.test(s)) return 'EUR';
  if (/^(uah|₴|грн|гривн[аы]?|гривня|гривні|hryvnia)\.?$/.test(s)) return 'UAH';
  if (/^(usd|\$|доллар|долар|dollar)s?$/.test(s)) return 'USD';
  return null;
}

export function parsePlan(v: string): PlanKind | null {
  const s = norm(v);
  if (!s) return null;
  if (/пакет|package|абонемент на \d+/.test(s)) return 'package';
  if (/месяц|місяц|month|абонемент|monthly/.test(s)) return 'month';
  if (/заняти|урок|lesson|разов|за раз/.test(s)) return 'lesson';
  return null;
}

/** "1 200,50", "€60", "60.5" → minor units; null when it is not an amount. */
export function parseMoney(v: string): number | null {
  const s = v.replace(/[\s\u00a0€$₴]|грн|eur|uah|usd/gi, '');
  if (!s) return null;
  const m = /^(-?)(\d{1,9})(?:[.,](\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const minor = Number(m[2]) * 100 + Number((m[3] ?? '0').padEnd(2, '0'));
  return m[1] ? -minor : minor;
}

export function parseDay(v: string): string | null {
  const s = v.trim();
  let y: number, mo: number, d: number;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else if ((m = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(s))) [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else return null;
  const iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const t = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === iso ? iso : null;
}

const int = (v: string) => (v.trim() === '' ? null : /^\d{1,4}$/.test(v.trim()) ? Number(v.trim()) : NaN);

interface Parsed {
  name: string;
  group: string;
  currency: Currency | null;
  plan: PlanKind | null;
  price: number | null;
  packageSize: number | null;
  paid: number | null;
  used: number | null;
  debt: number | null;
  dueOn: string | null;
  payer: string;
}

/** One row's values and problems. Errors make the row unusable; the rest are warnings. */
function check(values: Record<string, string>): { p: Parsed; errors: string[]; warnings: string[] } {
  const v = (f: ImportField) => (values[f] ?? '').trim();
  const errors: string[] = [];
  const warnings: string[] = [];
  const name = v('name');
  if (!name) errors.push('Нет имени');
  else if (name.length > 121) errors.push('Имя длиннее 120 символов');
  const currency = parseCurrency(v('currency'));
  if (v('currency') && !currency) errors.push(`Неизвестная валюта «${v('currency')}» (EUR, UAH, USD)`);
  const plan = parsePlan(v('plan'));
  if (v('plan') && !plan) errors.push(`Не понятен тариф «${v('plan')}» (за занятие, пакет, месяц)`);
  const price = v('price') ? parseMoney(v('price')) : null;
  if (v('price') && (price === null || price < 0)) errors.push(`Цена «${v('price')}» не похожа на сумму`);
  const debt = v('debt') ? parseMoney(v('debt')) : null;
  if (v('debt') && debt === null) errors.push(`Долг «${v('debt')}» не похож на сумму`);
  if (debt !== null && debt < 0) warnings.push('Отрицательный долг (аванс) не переносится — внесите его платежом вручную');
  const dueOn = v('dueOn') ? parseDay(v('dueOn')) : null;
  if (v('dueOn') && !dueOn) errors.push(`Срок «${v('dueOn')}» — нужна дата ДД.ММ.ГГГГ или ГГГГ-ММ-ДД`);
  const packageSize = int(v('packageSize'));
  const paid = int(v('paidLessons'));
  const used = int(v('usedLessons'));
  for (const [x, label] of [
    [packageSize, 'Размер пакета'],
    [paid, 'Оплачено занятий'],
    [used, 'Использовано занятий'],
  ] as const) {
    if (Number.isNaN(x)) errors.push(`${label}: нужно целое число`);
  }
  if (paid !== null && used !== null && !Number.isNaN(paid) && !Number.isNaN(used) && used > paid) errors.push('Использовано больше, чем оплачено');
  if ((plan || price !== null || (debt ?? 0) > 0) && !currency) errors.push('Нужна валюта для тарифа или долга');
  if (plan && price === null) warnings.push('Тариф без цены не будет задан');
  return { p: { name, group: v('group'), currency, plan, price, packageSize, paid, used, debt, dueOn, payer: v('payer') }, errors, warnings };
}

const keyOf = (name: string, group: string) => `n:${norm(name)}|g:${norm(group)}`;

function checkMapping(m: unknown, columns: number): Partial<Record<ImportField, number>> {
  if (typeof m !== 'object' || m === null) throw fail(422, 'VALIDATION', 'mapping is an object');
  const out: Partial<Record<ImportField, number>> = {};
  for (const [k, i] of Object.entries(m)) {
    if (!FIELDS.includes(k as ImportField)) throw fail(422, 'VALIDATION', `Unknown field ${k}`);
    if (i === null || i === undefined || (i as number) < 0) continue;
    if (!Number.isInteger(i) || (i as number) >= columns) throw fail(422, 'VALIDATION', `Column for ${k} is out of range`);
    out[k as ImportField] = i as number;
  }
  return out;
}

interface Stored extends ImportRow {
  key: string;
  parsed: Parsed;
}

const publicRow = (r: Stored): ImportRow => ({ line: r.line, values: r.values, action: r.action, ...(r.studentId ? { studentId: r.studentId } : {}), problems: r.problems });

export async function previewImport(sql: Sql, teacherId: string, body: Partial<ImportInput> | undefined, now: Date): Promise<ImportPreview> {
  const csv = body?.csv;
  if (typeof csv !== 'string' || !csv.trim()) throw fail(422, 'VALIDATION', 'The file is empty');
  if (Buffer.byteLength(csv) > MAX_BYTES) throw fail(422, 'TOO_LARGE', 'The file is larger than 1 MB');
  const table = parseCsv(csv);
  const headers = (table[0] ?? []).map((h) => h.trim());
  const data = table.slice(1);
  if (!headers.length || !data.length) throw fail(422, 'VALIDATION', 'The file needs a header row and at least one row');
  if (data.length > MAX_ROWS) throw fail(422, 'TOO_LARGE', `Up to ${MAX_ROWS} rows at a time`);
  const mapping = body?.mapping ? checkMapping(body.mapping, headers.length) : guessMapping(headers);
  if (mapping.name === undefined) throw fail(422, 'NO_NAME_COLUMN', 'Choose the column with the student’s name');

  const { rows: keys } = await sql.query<{ key: string; student_id: string | null }>('SELECT key, student_id FROM learning.import_keys WHERE teacher_id = $1', [teacherId]);
  const done = new Map(keys.map((k) => [k.key, k.student_id]));
  const { rows: existing } = await sql.query<{ id: string; name: string }>(
    `SELECT id, trim(concat_ws(' ', profile->>'firstName', profile->>'lastName')) AS name FROM learning.students WHERE teacher_id = $1`,
    [teacherId],
  );
  const byName = new Map<string, string>();
  for (const s of existing) if (!byName.has(norm(s.name))) byName.set(norm(s.name), s.id);
  const seen = new Set<string>();
  const rows: Stored[] = data.map((cells, i) => {
    const values: Record<string, string> = {};
    for (const f of FIELDS) if (mapping[f] !== undefined) values[f] = (cells[mapping[f]!] ?? '').trim();
    const { p, errors, warnings } = check(values);
    const key = keyOf(p.name, p.group);
    let action: ImportRow['action'];
    let studentId: string | undefined;
    if (errors.length) action = 'error';
    else if (done.has(key)) {
      action = 'skip';
      studentId = done.get(key) ?? undefined;
    } else if (seen.has(key)) action = 'duplicate';
    else if (byName.has(norm(p.name))) {
      action = 'attach';
      studentId = byName.get(norm(p.name));
    } else action = 'new';
    if (!errors.length) seen.add(key);
    return { line: i + 2, values, action, ...(studentId ? { studentId } : {}), problems: [...errors, ...warnings], key, parsed: p };
  });
  const { rows: made } = await sql.query<{ id: string }>(
    `INSERT INTO learning.imports(teacher_id, filename, headers, mapping, rows, created_at, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [teacherId, typeof body?.filename === 'string' ? body.filename.slice(0, 200) : null, JSON.stringify(headers), mapping, JSON.stringify(rows), now, teacherId],
  );
  // Previews that were never committed are not kept for long.
  await sql.query(`DELETE FROM learning.imports WHERE teacher_id = $1 AND state = 'preview' AND created_at < $2`, [teacherId, new Date(now.getTime() - 7 * 86_400_000)]);
  const counts: Record<string, number> = { new: 0, attach: 0, skip: 0, duplicate: 0, error: 0 };
  for (const r of rows) counts[r.action] = (counts[r.action] ?? 0) + 1;
  return { id: made[0]!.id, headers, mapping, rows: rows.map(publicRow), counts };
}

export async function commitImport(sql: Sql, teacherId: string, id: unknown, body: { timezone?: unknown } | undefined, now: Date): Promise<ImportReport> {
  if (typeof id !== 'string' || !UUID.test(id)) throw fail(404, 'NOT_FOUND', 'Import not found');
  const { rows: found } = await sql.query<{ id: string; rows: Stored[]; state: string; report: ImportReport | null }>(
    'SELECT id, rows, state, report FROM learning.imports WHERE id = $1 AND teacher_id = $2 FOR UPDATE',
    [id, teacherId],
  );
  const imp = found[0];
  if (!imp) throw fail(404, 'NOT_FOUND', 'Import not found');
  if (imp.state === 'committed' && imp.report) return imp.report;
  const timezone = typeof body?.timezone === 'string' && isValidTimeZone(body.timezone) ? body.timezone : 'Europe/Kyiv';
  const today = localDate(now, timezone);
  const report: ImportReport = { id: imp.id, created: 0, attached: 0, skipped: 0, errors: 0, charges: 0, packages: 0, plans: 0 };
  const groups = new Map<string, string>();
  const { rows: gs } = await sql.query<{ id: string; name: string }>('SELECT id, name FROM learning.groups WHERE teacher_id = $1', [teacherId]);
  for (const g of gs) groups.set(norm(g.name), g.id);
  const parents = new Map<string, string>();
  const { rows: ps } = await sql.query<{ id: string; name: string }>(`SELECT id, name FROM learning.payers WHERE teacher_id = $1 AND kind = 'parent'`, [teacherId]);
  for (const p of ps) parents.set(norm(p.name), p.id);

  for (const row of imp.rows) {
    if (row.action !== 'new' && row.action !== 'attach') {
      if (row.action === 'error') report.errors++;
      else report.skipped++;
      continue;
    }
    await sql.query('SAVEPOINT import_row');
    try {
      // The key first: if another import took it meanwhile, this row adds nothing.
      const { rowCount } = await sql.query('INSERT INTO learning.import_keys(teacher_id, key, import_id, created_at) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING', [teacherId, row.key, imp.id, now]);
      if (!rowCount) {
        await sql.query('RELEASE SAVEPOINT import_row');
        report.skipped++;
        continue;
      }
      const p = row.parsed;
      let studentId = row.action === 'attach' ? row.studentId : undefined;
      if (studentId) {
        const ok = await sql.query('SELECT 1 FROM learning.students WHERE id = $1 AND teacher_id = $2', [studentId, teacherId]);
        if (!ok.rowCount) studentId = undefined;
      }
      if (!studentId) {
        const [firstName, ...rest] = p.name.split(/\s+/);
        const lastName = rest.join(' ');
        const s = await createStudent(
          sql,
          teacherId,
          { firstName: firstName!.slice(0, 60), ...(lastName ? { lastName: lastName.slice(0, 60) } : {}), level: 'A2', native: 'uk', ui: 'uk', timezone, dailyLimit: 10, active: true },
          now,
        );
        studentId = s.id;
        report.created++;
      } else report.attached++;
      await sql.query('UPDATE learning.import_keys SET student_id = $3 WHERE teacher_id = $1 AND key = $2', [teacherId, row.key, studentId]);
      if (p.group) {
        let gid = groups.get(norm(p.group));
        if (!gid) {
          gid = (await createGroup(sql, teacherId, { name: p.group.slice(0, 80), studentIds: [] }, now)).id;
          groups.set(norm(p.group), gid);
        }
        await sql.query(
          'INSERT INTO learning.group_members(teacher_id, group_id, student_id, added_at) VALUES ($1, $2, $3, $4) ON CONFLICT (group_id, student_id) DO NOTHING',
          [teacherId, gid, studentId, now],
        );
      }
      if (p.currency && p.plan && p.price !== null) {
        const has = await sql.query('SELECT 1 FROM learning.billing_plans WHERE student_id = $1 AND replaced_at IS NULL', [studentId]);
        if (!has.rowCount) {
          let payerId: string;
          if (p.payer) {
            payerId = parents.get(norm(p.payer)) ?? (await createPayer(sql, teacherId, { kind: 'parent', name: p.payer.slice(0, 120), timezone }, now)).id;
            parents.set(norm(p.payer), payerId);
          } else payerId = (await createPayer(sql, teacherId, { kind: 'student', name: p.name.slice(0, 120), studentId }, now)).id;
          await setPlan(
            sql,
            teacherId,
            studentId,
            {
              payerId,
              kind: p.plan,
              currency: p.currency,
              priceMinor: p.price,
              dueDays: 3,
              missed: 'ask',
              startsOn: today,
              ...(p.plan === 'package' ? { packageSize: p.packageSize || p.paid || 8 } : {}),
              ...(p.plan === 'month' ? { monthDay: 1 } : {}),
            },
            now,
          );
          report.plans++;
        }
      }
      if (p.currency && p.debt !== null && p.debt > 0) {
        await createCharge(sql, teacherId, { studentId, kind: 'opening', currency: p.currency, amountMinor: p.debt, title: 'Notion', dueOn: p.dueOn ?? today }, now);
        report.charges++;
      }
      if (p.paid && p.paid > (p.used ?? 0)) {
        await createPackage(sql, teacherId, { studentId, size: Math.min(p.paid, 200), priceMinor: 0, currency: p.currency ?? 'EUR', opening: true, usedBefore: Math.min(p.used ?? 0, p.paid, 200) }, now);
        report.packages++;
      }
      await sql.query('RELEASE SAVEPOINT import_row');
    } catch (e) {
      await sql.query('ROLLBACK TO SAVEPOINT import_row');
      report.errors++;
      row.problems = [...row.problems, (e as { message?: string }).message ?? 'Ошибка'];
      row.action = 'error';
    }
  }
  await sql.query(`UPDATE learning.imports SET state = 'committed', committed_at = $2, report = $3, rows = $4 WHERE id = $1`, [imp.id, now, report, JSON.stringify(imp.rows)]);
  return report;
}
