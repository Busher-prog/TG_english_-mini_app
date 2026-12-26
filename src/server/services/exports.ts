import type { CsvExport } from '@/client/types';
import type { Sql } from '../db';
import { fail } from '../errors';

/**
 * CSV exports (TEACHER_SPEC §8): students, progress and payments, each in its own file. Only the
 * teacher's own data; no notes, transcripts or answers' text. UTF-8 with BOM so Excel reads it.
 */

const cell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  // A leading =, +, - or @ would be a formula in a spreadsheet.
  const safe = /^[=+\-@]/.test(s) && !/^-?\d+([.,]\d+)?$/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
const csv = (rows: unknown[][]) => '\uFEFF' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
const money = (minor: number | string | null) => (minor === null ? '' : (Number(minor) / 100).toFixed(2));
const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : '');

export async function exportCsv(sql: Sql, teacherId: string, kind: string | undefined, now: Date): Promise<CsvExport> {
  const stamp = now.toISOString().slice(0, 10);
  if (kind === 'students') {
    const { rows } = await sql.query<{ first: string; last: string | null; level: string; active: boolean; archived_at: Date | null; linked: boolean; groups: string | null; created_at: Date }>(
      `SELECT s.profile->>'firstName' AS first, s.profile->>'lastName' AS last, s.profile->>'level' AS level, s.active, s.archived_at, s.telegram_id IS NOT NULL AS linked, s.created_at,
              (SELECT string_agg(g.name, '; ' ORDER BY g.name) FROM learning.group_members m JOIN learning.groups g ON g.id = m.group_id WHERE m.student_id = s.id) AS groups
         FROM learning.students s WHERE s.teacher_id = $1 ORDER BY lower(s.profile->>'firstName'), s.created_at`,
      [teacherId],
    );
    return {
      filename: `lumi-students-${stamp}.csv`,
      csv: csv([
        ['first_name', 'last_name', 'groups', 'level', 'status', 'telegram', 'created'],
        ...rows.map((r) => [r.first, r.last, r.groups, r.level, r.archived_at ? 'archived' : r.active ? 'active' : 'paused', r.linked ? 'yes' : 'no', day(r.created_at)]),
      ]),
    };
  }
  if (kind === 'progress') {
    const { rows } = await sql.query<{ first: string; last: string | null; words: number; learned: number; due: number; answers: number; tests: number; correct: number; last_practice: Date | null; works: number; works_done: number }>(
      `SELECT s.profile->>'firstName' AS first, s.profile->>'lastName' AS last,
              (SELECT count(*)::int FROM learning.words w WHERE w.student_id = s.id) AS words,
              (SELECT count(*)::int FROM learning.words w WHERE w.student_id = s.id AND w.stage >= 5) AS learned,
              (SELECT count(*)::int FROM learning.words w WHERE w.student_id = s.id AND w.stage > 0 AND w.due_at <= $2) AS due,
              (SELECT count(*)::int FROM learning.answers a WHERE a.student_id = s.id AND a.answered_at > $3) AS answers,
              (SELECT count(*)::int FROM learning.answers a WHERE a.student_id = s.id AND a.answered_at > $3 AND a.correct IS NOT NULL) AS tests,
              (SELECT count(*)::int FROM learning.answers a WHERE a.student_id = s.id AND a.answered_at > $3 AND a.correct) AS correct,
              (SELECT max(a.answered_at) FROM learning.answers a WHERE a.student_id = s.id) AS last_practice,
              (SELECT count(*)::int FROM learning.assignments x WHERE x.student_id = s.id) AS works,
              (SELECT count(*)::int FROM learning.assignments x WHERE x.student_id = s.id AND x.state = 'checked') AS works_done
         FROM learning.students s WHERE s.teacher_id = $1 AND s.archived_at IS NULL ORDER BY lower(s.profile->>'firstName'), s.created_at`,
      [teacherId, now, new Date(now.getTime() - 30 * 86_400_000)],
    );
    return {
      filename: `lumi-progress-${stamp}.csv`,
      csv: csv([
        ['first_name', 'last_name', 'words', 'learned', 'due_now', 'answers_30d', 'test_accuracy_30d', 'last_practice', 'assignments', 'assignments_accepted'],
        ...rows.map((r) => [r.first, r.last, r.words, r.learned, r.due, r.answers, r.tests ? `${Math.round((100 * r.correct) / r.tests)}%` : '', day(r.last_practice), r.works, r.works_done]),
      ]),
    };
  }
  if (kind === 'payments') {
    const { rows } = await sql.query<{ at: string; first: string; last: string | null; payer: string; op: string; what: string; currency: string; amount: string; due_on: string | null; paid: string | null; voided: Date | null; reason: string | null }>(
      `SELECT * FROM (
         SELECT to_char(c.created_at, 'YYYY-MM-DD') AS at, s.profile->>'firstName' AS first, s.profile->>'lastName' AS last, p.name AS payer, 'charge' AS op,
                c.kind || CASE WHEN c.title <> '' THEN ': ' || c.title ELSE '' END AS what, c.currency, c.amount_minor::text AS amount, to_char(c.due_on, 'YYYY-MM-DD') AS due_on,
                COALESCE((SELECT sum(a.amount_minor) FROM learning.payment_allocations a WHERE a.charge_id = c.id), 0)::text AS paid, c.voided_at AS voided, c.void_reason AS reason, c.created_at AS sort
           FROM learning.charges c JOIN learning.students s ON s.id = c.student_id JOIN learning.payers p ON p.id = c.payer_id WHERE c.teacher_id = $1
         UNION ALL
         SELECT to_char(y.paid_on, 'YYYY-MM-DD'), s.profile->>'firstName', s.profile->>'lastName', p.name, y.kind, y.method || CASE WHEN y.note <> '' THEN ': ' || y.note ELSE '' END,
                y.currency, y.amount_minor::text, NULL, NULL, y.voided_at, y.void_reason, y.created_at
           FROM learning.payments y JOIN learning.students s ON s.id = y.student_id JOIN learning.payers p ON p.id = y.payer_id WHERE y.teacher_id = $1) q
       ORDER BY at, sort`,
      [teacherId],
    );
    return {
      filename: `lumi-payments-${stamp}.csv`,
      csv: csv([
        ['date', 'first_name', 'last_name', 'payer', 'operation', 'details', 'currency', 'amount', 'due_on', 'paid', 'voided', 'void_reason'],
        ...rows.map((r) => [r.at, r.first, r.last, r.payer, r.op, r.what, r.currency, money(r.amount), r.due_on, r.paid === null ? '' : money(r.paid), day(r.voided), r.reason]),
      ]),
    };
  }
  throw fail(404, 'NOT_FOUND', 'Unknown export');
}
