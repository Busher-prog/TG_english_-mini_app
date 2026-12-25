import type { AssignedStudent, AssignInput, AssignPreview, Deck, DeckAssignment, DeckInput, DeckItem, DeckSummary, PreviewRow, Recipients, StudentDeck, SyncResult, Term } from '@/client/types';
import { normalize } from '@/domain/normalization';
import { studentStatus } from '@/domain/student-status';
import type { Sql } from '../db';
import { fail } from '../errors';
import { enqueue } from '../outbox';
import { UUID } from './students';

/**
 * The card library (TEACHER_SPEC §5). A set lives in the teacher's library and can be sent many
 * times. Each sending keeps the exact version the students got and copies the cards into their
 * personal dictionaries; later edits of the library do not touch those copies until the teacher
 * asks (sync). Words the student already has (same spelling and meaning) keep their progress.
 */

const TITLE_MAX = 120;
const FIELD_MAX = 100;
const TEXT_MAX = 300;
const ITEMS_MAX = 300;
const LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
const MODES = ['dictionary', 'practice', 'test'] as const;
/** A test counts as passed from this share of right answers in one full attempt (TEACHER_SPEC §7). */
export const PASS_PERCENT = 80;

const str = (v: unknown, max: number, what: string): string | undefined => {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string') throw fail(422, 'VALIDATION', `${what} must be text`);
  const t = v.trim();
  if (t.length > max) throw fail(422, 'VALIDATION', `${what} is too long`);
  return t || undefined;
};

/** Validates one card and drops empty optional fields. */
export function checkTerm(raw: unknown, n = 1): Term {
  if (!raw || typeof raw !== 'object') throw fail(422, 'VALIDATION', `Card ${n}: English and translation are required`);
  const t = raw as Record<string, unknown>;
  const en = str(t.en, FIELD_MAX * 2, `Card ${n}: English`);
  const translation = str(t.translation, FIELD_MAX * 2, `Card ${n}: translation`);
  if (!en || !translation) throw fail(422, 'VALIDATION', `Card ${n}: English and translation are required`);
  const examples = Array.isArray(t.examples) ? t.examples : [];
  if (examples.length > 5) throw fail(422, 'VALIDATION', `Card ${n}: at most 5 examples`);
  const accepted = Array.isArray(t.accepted) ? t.accepted : [];
  if (accepted.length > 10) throw fail(422, 'VALIDATION', `Card ${n}: at most 10 accepted answers`);
  const term: Term = { en, translation, examples: [] };
  for (const k of ['sense', 'ipa', 'pos', 'topic'] as const) {
    const v = str(t[k], FIELD_MAX, `Card ${n}: ${k}`);
    if (v) term[k] = v;
  }
  for (const e of examples) {
    const x = (e ?? {}) as Record<string, unknown>;
    const een = str(x.en, TEXT_MAX, `Card ${n}: example`);
    const etr = str(x.translation, TEXT_MAX, `Card ${n}: example translation`);
    if (een) term.examples.push({ en: een, translation: etr ?? '' });
  }
  const acc = accepted.map((a) => str(a, FIELD_MAX * 2, `Card ${n}: accepted answer`)).filter((a): a is string => Boolean(a));
  if (acc.length) term.accepted = acc;
  return term;
}

/** Spelling and meaning that identify a card in a student's dictionary (TECH_SPEC: UNIQUE(student_id, normalized, sense)). */
export const keyOf = (t: Term) => ({ normalized: normalize(t.en), sense: normalize(t.sense ?? '') });

interface CheckedDeck {
  title: string;
  topic?: string;
  level?: string;
  native: 'uk' | 'ru';
  items: { id?: string; term: Term }[];
}

function checkDeck(body: Partial<DeckInput> | undefined): CheckedDeck {
  if (!body || typeof body !== 'object') throw fail(400, 'BAD_JSON', 'Body is required');
  const title = str(body.title, TITLE_MAX, 'Title');
  if (!title) throw fail(422, 'VALIDATION', 'Title is required');
  const topic = str(body.topic, FIELD_MAX, 'Topic');
  const level = str(body.level, 2, 'Level');
  if (level && !LEVELS.includes(level)) throw fail(422, 'VALIDATION', 'Unknown level');
  if (body.native !== 'uk' && body.native !== 'ru') throw fail(422, 'VALIDATION', 'Translation language must be uk or ru');
  if (!Array.isArray(body.items)) throw fail(422, 'VALIDATION', 'items is required');
  if (body.items.length > ITEMS_MAX) throw fail(422, 'VALIDATION', `At most ${ITEMS_MAX} cards in a set`);
  const seen = new Set<string>();
  const items = body.items.map((it, i) => {
    const term = checkTerm((it as DeckItem | undefined)?.term, i + 1);
    const k = keyOf(term);
    const key = `${k.normalized}\u0000${k.sense}`;
    if (seen.has(key)) throw fail(422, 'DUPLICATE_CARD', `Card ${i + 1}: “${term.en}” is already in this set. Add a meaning (sense) to keep both.`);
    seen.add(key);
    const id = (it as DeckItem).id;
    return { ...(typeof id === 'string' && UUID.test(id) ? { id } : {}), term };
  });
  return { title, ...(topic ? { topic } : {}), ...(level ? { level } : {}), native: body.native, items };
}

interface DeckRow {
  id: string;
  title: string;
  topic: string | null;
  level: string | null;
  native: 'uk' | 'ru';
  revision: number;
  updated_at: Date;
}

async function deckRow(sql: Sql, teacherId: string, id: unknown, lock = false): Promise<DeckRow> {
  if (typeof id !== 'string' || !UUID.test(id)) throw fail(404, 'NOT_FOUND', 'Set not found');
  const { rows } = await sql.query<DeckRow>(
    `SELECT id, title, topic, level, native, revision, updated_at FROM learning.decks
      WHERE teacher_id = $1 AND id = $2 AND archived_at IS NULL${lock ? ' FOR UPDATE' : ''}`,
    [teacherId, id],
  );
  if (!rows[0]) throw fail(404, 'NOT_FOUND', 'Set not found');
  return rows[0];
}

async function activeItems(sql: Sql, deckId: string): Promise<{ id: string; term: Term; sense: string }[]> {
  const { rows } = await sql.query<{ id: string; term: Term; sense: string }>(
    'SELECT id, term, sense FROM learning.deck_items WHERE deck_id = $1 AND removed_at IS NULL ORDER BY position, id',
    [deckId],
  );
  return rows;
}

export async function listDecks(sql: Sql, teacherId: string, q?: string): Promise<DeckSummary[]> {
  const { rows } = await sql.query<DeckRow & { item_count: number; student_count: number }>(
    `SELECT d.id, d.title, d.topic, d.level, d.native, d.revision, d.updated_at,
            (SELECT count(*) FROM learning.deck_items i WHERE i.deck_id = d.id AND i.removed_at IS NULL)::int AS item_count,
            (SELECT count(DISTINCT r.student_id) FROM learning.deck_assignments a JOIN learning.deck_recipients r ON r.assignment_id = a.id
              WHERE a.deck_id = d.id AND a.revoked_at IS NULL)::int AS student_count
       FROM learning.decks d
      WHERE d.teacher_id = $1 AND d.archived_at IS NULL AND ($2 = '' OR d.title ILIKE '%' || $2 || '%' OR d.topic ILIKE '%' || $2 || '%')
      ORDER BY d.updated_at DESC, d.id DESC`,
    [teacherId, (q ?? '').trim().slice(0, 100)],
  );
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    ...(r.topic ? { topic: r.topic } : {}),
    ...(r.level ? { level: r.level } : {}),
    native: r.native,
    revision: r.revision,
    itemCount: r.item_count,
    studentCount: r.student_count,
    updatedAt: r.updated_at.toISOString(),
  }));
}

async function insertItems(sql: Sql, deckId: string, items: { term: Term; position: number }[]): Promise<void> {
  for (const it of items) {
    const k = keyOf(it.term);
    await sql.query('INSERT INTO learning.deck_items(deck_id, position, term, normalized, sense) VALUES ($1, $2, $3, $4, $5)', [deckId, it.position, it.term, k.normalized, k.sense]);
  }
}

export async function createDeck(sql: Sql, teacherId: string, body: Partial<DeckInput> | undefined, now: Date): Promise<Deck> {
  const d = checkDeck(body);
  const { rows } = await sql.query<{ id: string }>(
    'INSERT INTO learning.decks(teacher_id, title, topic, level, native, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $6) RETURNING id',
    [teacherId, d.title, d.topic ?? null, d.level ?? null, d.native, now],
  );
  const id = rows[0]!.id;
  await insertItems(sql, id, d.items.map((it, position) => ({ term: it.term, position })));
  return getDeck(sql, teacherId, id);
}

/**
 * Saves the library copy. A card that keeps its id and meaning is the same card (a corrected typo
 * can later reach students with sync); a card whose meaning changed becomes a new card.
 */
export async function updateDeck(sql: Sql, teacherId: string, id: unknown, body: Partial<DeckInput> | undefined, now: Date): Promise<Deck> {
  const deck = await deckRow(sql, teacherId, id, true);
  const d = checkDeck(body);
  const existing = new Map((await activeItems(sql, deck.id)).map((x) => [x.id, x]));
  let changed = deck.title !== d.title || (deck.topic ?? undefined) !== d.topic || (deck.level ?? undefined) !== d.level || deck.native !== d.native;
  const kept = new Set<string>();
  for (const [position, it] of d.items.entries()) {
    const old = it.id ? existing.get(it.id) : undefined;
    const k = keyOf(it.term);
    if (old && old.sense === k.sense) {
      kept.add(old.id);
      if (JSON.stringify(old.term) !== JSON.stringify(it.term)) changed = true;
      await sql.query('UPDATE learning.deck_items SET term = $2, normalized = $3, position = $4 WHERE id = $1', [old.id, it.term, k.normalized, position]);
    } else {
      changed = true;
      await insertItems(sql, deck.id, [{ term: it.term, position }]);
    }
  }
  const removed = [...existing.keys()].filter((x) => !kept.has(x));
  if (removed.length) {
    changed = true;
    await sql.query('UPDATE learning.deck_items SET removed_at = $2 WHERE id = ANY($1::uuid[])', [removed, now]);
  }
  if (changed) {
    await sql.query(
      'UPDATE learning.decks SET title = $2, topic = $3, level = $4, native = $5, revision = revision + 1, updated_at = $6 WHERE id = $1',
      [deck.id, d.title, d.topic ?? null, d.level ?? null, d.native, now],
    );
  }
  return getDeck(sql, teacherId, deck.id);
}

export async function deleteDeck(sql: Sql, teacherId: string, id: unknown, now: Date): Promise<{ ok: true }> {
  const deck = await deckRow(sql, teacherId, id, true);
  await sql.query('UPDATE learning.decks SET archived_at = $2 WHERE id = $1', [deck.id, now]);
  return { ok: true };
}

interface SendingRow {
  id: string;
  deck_id: string;
  title: string;
  revision: number;
  items: { itemId: string; term: Term }[];
  mode: (typeof MODES)[number];
  due_at: Date | null;
  group_ids: string[];
  created_at: Date;
  revoked_at: Date | null;
  pass_percent: number;
  opens_at: Date | null;
  opened: boolean;
}

interface ProgressRow {
  assignment_id: string;
  student_id: string;
  profile: { firstName: string; lastName?: string };
  new_count: number;
  known_count: number;
  total: number;
  practiced: number;
  learned: number;
  best: number | null;
  word_ids: string[] | null;
}

/** Progress of every student in the given sendings: distinct cards answered since sending, mastered cards, best full test. */
export async function progress(sql: Sql, assignmentIds: string[], studentId?: string): Promise<ProgressRow[]> {
  if (!assignmentIds.length) return [];
  const { rows } = await sql.query<ProgressRow>(
    `SELECT r.assignment_id, r.student_id, s.profile, r.new_count, r.known_count,
            (SELECT count(*) FROM learning.deck_words dw WHERE dw.assignment_id = r.assignment_id AND dw.student_id = r.student_id)::int AS total,
            (SELECT count(DISTINCT dw.word_id) FROM learning.deck_words dw
              WHERE dw.assignment_id = r.assignment_id AND dw.student_id = r.student_id
                AND EXISTS (SELECT 1 FROM learning.answers x WHERE x.word_id = dw.word_id AND x.answered_at >= a.created_at))::int AS practiced,
            (SELECT count(*) FROM learning.deck_words dw JOIN learning.words w ON w.id = dw.word_id
              WHERE dw.assignment_id = r.assignment_id AND dw.student_id = r.student_id AND w.stage >= 6)::int AS learned,
            (SELECT max(round(100.0 * p.correct / nullif(p.correct + p.errors, 0)))::int FROM learning.practice p
              WHERE p.student_id = r.student_id AND p.finished_at IS NOT NULL AND p.mode <> 'cards' AND p.start->>'deckId' = r.assignment_id::text) AS best,
            (SELECT array_agg(dw.word_id) FROM learning.deck_words dw WHERE dw.assignment_id = r.assignment_id AND dw.student_id = r.student_id) AS word_ids
       FROM learning.deck_recipients r
       JOIN learning.deck_assignments a ON a.id = r.assignment_id
       JOIN learning.students s ON s.id = r.student_id
      WHERE r.assignment_id = ANY($1::uuid[]) AND ($2::uuid IS NULL OR r.student_id = $2)
      ORDER BY s.profile->>'firstName', r.student_id`,
    [assignmentIds, studentId ?? null],
  );
  return rows;
}

export const nameOf = (p: { firstName: string; lastName?: string }) => [p.firstName, p.lastName].filter(Boolean).join(' ');

function toAssigned(p: ProgressRow): AssignedStudent {
  return {
    studentId: p.student_id,
    name: nameOf(p.profile),
    new: p.new_count,
    known: p.known_count,
    practiced: p.practiced,
    learned: p.learned,
    ...(p.best !== null ? { bestScore: p.best } : {}),
  };
}

function toAssignment(a: SendingRow, students: ProgressRow[]): DeckAssignment {
  return {
    id: a.id,
    deckId: a.deck_id,
    title: a.title,
    revision: a.revision,
    mode: a.mode,
    ...(a.due_at ? { dueAt: a.due_at.toISOString() } : {}),
    ...(a.opened ? {} : { opensAt: a.opens_at!.toISOString() }),
    groupIds: a.group_ids,
    items: a.items.length,
    students: students.filter((s) => s.assignment_id === a.id).map(toAssigned),
    createdAt: a.created_at.toISOString(),
    ...(a.revoked_at ? { revokedAt: a.revoked_at.toISOString() } : {}),
  };
}

const SENDING = `SELECT a.id, a.deck_id, d.title, a.revision, a.items, a.mode, a.due_at, a.group_ids, a.created_at, a.revoked_at,
                          a.pass_percent, a.opens_at, a.opened
                   FROM learning.deck_assignments a JOIN learning.decks d ON d.id = a.deck_id`;

export async function getDeck(sql: Sql, teacherId: string, id: unknown): Promise<Deck> {
  const deck = await deckRow(sql, teacherId, id);
  const items = await activeItems(sql, deck.id);
  const { rows: sendings } = await sql.query<SendingRow>(`${SENDING} WHERE a.deck_id = $1 ORDER BY a.created_at DESC, a.id DESC`, [deck.id]);
  const prog = await progress(sql, sendings.map((a) => a.id));
  const outdated = new Set(
    prog.filter((p) => sendings.some((a) => a.id === p.assignment_id && !a.revoked_at && a.revision < deck.revision)).map((p) => p.student_id),
  );
  return {
    id: deck.id,
    title: deck.title,
    ...(deck.topic ? { topic: deck.topic } : {}),
    ...(deck.level ? { level: deck.level } : {}),
    native: deck.native,
    revision: deck.revision,
    items: items.map((x) => ({ id: x.id, term: x.term })),
    assignments: sendings.map((a) => toAssignment(a, prog)),
    outdated: outdated.size,
    updatedAt: deck.updated_at.toISOString(),
  };
}

interface RecipientRow {
  id: string;
  profile: { firstName: string; lastName?: string; native: 'uk' | 'ru' };
  daily_limit: number;
  active: boolean;
  telegram_id: string | null;
  archived_at: Date | null;
  invite_expires_at: Date | null;
}

/** Students picked directly plus the current members of the picked groups. Archived profiles are left out. */
export async function recipients(sql: Sql, teacherId: string, body: Partial<Recipients> | undefined, now: Date): Promise<{ students: RecipientRow[]; groupIds: string[] }> {
  const studentIds = Array.isArray(body?.studentIds) ? body.studentIds : [];
  const groupIds = Array.isArray(body?.groupIds) ? body.groupIds : [];
  if (studentIds.length + groupIds.length > 500) throw fail(422, 'VALIDATION', 'Too many recipients');
  if ([...studentIds, ...groupIds].some((x) => typeof x !== 'string' || !UUID.test(x))) throw fail(422, 'VALIDATION', 'Invalid id');
  const groups = await sql.query<{ id: string }>('SELECT id FROM learning.groups WHERE teacher_id = $1 AND id = ANY($2::uuid[])', [teacherId, groupIds]);
  if (groups.rows.length !== new Set(groupIds).size) throw fail(404, 'NOT_FOUND', 'Group not found');
  const { rows } = await sql.query<RecipientRow & { picked: boolean }>(
    `SELECT s.id, s.profile, s.daily_limit, s.active, s.telegram_id, s.archived_at, s.id = ANY($2::uuid[]) AS picked,
            (SELECT max(i.expires_at) FROM learning.invitations i WHERE i.student_id = s.id AND i.used_at IS NULL AND i.expires_at > $4) AS invite_expires_at
       FROM learning.students s
      WHERE s.teacher_id = $1
        AND (s.id = ANY($2::uuid[]) OR EXISTS (SELECT 1 FROM learning.group_members m WHERE m.student_id = s.id AND m.group_id = ANY($3::uuid[])))
      ORDER BY s.profile->>'firstName', s.id`,
    [teacherId, studentIds, groupIds, now],
  );
  if (rows.filter((r) => r.picked).length !== new Set(studentIds).size) throw fail(404, 'NOT_FOUND', 'Student not found');
  return { students: rows.filter((r) => !r.archived_at), groupIds: [...new Set(groupIds)] };
}

async function knownCounts(sql: Sql, studentIds: string[], items: { term: Term }[]): Promise<Map<string, number>> {
  const keys = items.map((x) => keyOf(x.term));
  const { rows } = await sql.query<{ student_id: string; n: number }>(
    `SELECT w.student_id, count(*)::int AS n FROM learning.words w
       JOIN unnest($2::text[], $3::text[]) AS k(normalized, sense) ON k.normalized = w.normalized AND k.sense = w.sense
      WHERE w.student_id = ANY($1::uuid[]) GROUP BY w.student_id`,
    [studentIds, keys.map((k) => k.normalized), keys.map((k) => k.sense)],
  );
  return new Map(rows.map((r) => [r.student_id, r.n]));
}

function previewRows(deck: DeckRow, students: RecipientRow[], items: unknown[], known: Map<string, number>, now: Date): PreviewRow[] {
  return students.map((s) => {
    const k = known.get(s.id) ?? 0;
    return {
      studentId: s.id,
      name: nameOf(s.profile),
      status: studentStatus({ archived: false, active: s.active, linked: s.telegram_id !== null, inviteExpiresAt: s.invite_expires_at?.toISOString(), now }),
      new: items.length - k,
      known: k,
      dailyLimit: s.daily_limit,
      languageMismatch: s.profile.native !== deck.native,
    };
  });
}

export async function previewAssign(sql: Sql, teacherId: string, id: unknown, body: Partial<Recipients> | undefined, now: Date): Promise<AssignPreview> {
  const deck = await deckRow(sql, teacherId, id);
  const items = await activeItems(sql, deck.id);
  const { students } = await recipients(sql, teacherId, body, now);
  const known = await knownCounts(sql, students.map((s) => s.id), items);
  return { students: previewRows(deck, students, items, known, now), items: items.length };
}

/** Finds or creates the student's copy of a card. An existing copy keeps its text and progress. */
export async function ensureWord(sql: Sql, studentId: string, term: Term, now: Date): Promise<{ id: string; created: boolean }> {
  const k = keyOf(term);
  const ins = await sql.query<{ id: string }>(
    `INSERT INTO learning.words(student_id, normalized, sense, content, source, created_at) VALUES ($1, $2, $3, $4, 'teacher', $5)
     ON CONFLICT (student_id, normalized, sense) DO NOTHING RETURNING id`,
    [studentId, k.normalized, k.sense, term, now],
  );
  if (ins.rows[0]) return { id: ins.rows[0].id, created: true };
  const { rows } = await sql.query<{ id: string }>('SELECT id FROM learning.words WHERE student_id = $1 AND normalized = $2 AND sense = $3', [studentId, k.normalized, k.sense]);
  return { id: rows[0]!.id, created: false };
}

/** When a sending opens later (an assignment with an opening date), cards are copied at that moment. */
export interface SendOptions {
  opensAt?: Date | null;
  passPercent?: number;
}

export async function assignDeck(
  sql: Sql,
  teacherId: string,
  id: unknown,
  body: Partial<AssignInput> | undefined,
  now: Date,
  opts: SendOptions = {},
): Promise<DeckAssignment> {
  return sendingById(sql, teacherId, (await sendDeck(sql, teacherId, id, body, now, opts)).assignmentId);
}

export async function sendDeck(
  sql: Sql,
  teacherId: string,
  id: unknown,
  body: Partial<AssignInput> | undefined,
  now: Date,
  opts: SendOptions = {},
): Promise<{ assignmentId: string; studentIds: string[]; title: string }> {
  if (!body || typeof body !== 'object') throw fail(400, 'BAD_JSON', 'Body is required');
  if (!MODES.includes(body.mode as never)) throw fail(422, 'VALIDATION', 'mode must be dictionary, practice or test');
  let dueAt: Date | null = null;
  if (body.dueAt !== undefined) {
    dueAt = new Date(String(body.dueAt));
    if (Number.isNaN(dueAt.getTime())) throw fail(422, 'VALIDATION', 'dueAt must be a date');
    if (dueAt.getTime() < now.getTime() - 60_000) throw fail(422, 'VALIDATION', 'The due date is in the past');
  }
  const deck = await deckRow(sql, teacherId, id, true);
  const items = await activeItems(sql, deck.id);
  if (!items.length) throw fail(422, 'EMPTY_SET', 'Add at least one card before sending');
  const { students, groupIds } = await recipients(sql, teacherId, body, now);
  if (!students.length) throw fail(422, 'NO_RECIPIENTS', 'Choose at least one student or a group with students');
  const mismatch = students.filter((s) => s.profile.native !== deck.native);
  if (mismatch.length) {
    throw fail(422, 'LANGUAGE_MISMATCH', `The translations do not match the native language of: ${mismatch.map((s) => nameOf(s.profile)).join(', ')}. Make a separate version of the set.`);
  }
  const later = opts.opensAt && opts.opensAt.getTime() > now.getTime() ? opts.opensAt : null;
  const snapshot = items.map((x) => ({ itemId: x.id, term: x.term }));
  const { rows } = await sql.query<{ id: string }>(
    `INSERT INTO learning.deck_assignments(teacher_id, deck_id, revision, items, mode, due_at, group_ids, created_at, pass_percent, opens_at, opened)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
    [teacherId, deck.id, deck.revision, JSON.stringify(snapshot), body.mode, dueAt, groupIds, now, opts.passPercent ?? PASS_PERCENT, later, later === null],
  );
  const assignmentId = rows[0]!.id;
  // New and known are counted now, as in the preview; the copies are made when the sending opens.
  const known = await knownCounts(sql, students.map((s) => s.id), items);
  for (const s of students) {
    const k = known.get(s.id) ?? 0;
    await sql.query('INSERT INTO learning.deck_recipients(assignment_id, student_id, new_count, known_count) VALUES ($1, $2, $3, $4)', [assignmentId, s.id, items.length - k, k]);
    // One message per student and sending; the worker skips students who are not connected or paused.
    await enqueue(sql, { studentId: s.id }, `deck/${assignmentId}/${s.id}`, { kind: 'deck', assignmentId }, later ?? now);
  }
  if (!later) await copyCards(sql, assignmentId, students.map((s) => s.id), snapshot, now);
  await sql.query('UPDATE learning.decks SET updated_at = $2 WHERE id = $1', [deck.id, now]);
  return { assignmentId, studentIds: students.map((s) => s.id), title: deck.title };
}

/** Copies the cards of a sending into the students' dictionaries. Existing words keep their text and progress. */
async function copyCards(sql: Sql, assignmentId: string, studentIds: string[], items: { itemId: string; term: Term }[], now: Date): Promise<void> {
  for (const studentId of studentIds) {
    const links: { wordId: string; itemId: string }[] = [];
    for (const it of items) links.push({ wordId: (await ensureWord(sql, studentId, it.term, now)).id, itemId: it.itemId });
    await sql.query(
      `INSERT INTO learning.deck_words(assignment_id, student_id, word_id, item_id)
       SELECT $1, $2, x.word_id, x.item_id FROM unnest($3::uuid[], $4::uuid[]) AS x(word_id, item_id) ON CONFLICT DO NOTHING`,
      [assignmentId, studentId, links.map((l) => l.wordId), links.map((l) => l.itemId)],
    );
  }
}

/** Opens sendings whose opening time has come (run by the scheduler). */
export async function openDueSendings(sql: Sql, now: Date): Promise<number> {
  const { rows } = await sql.query<{ id: string; items: { itemId: string; term: Term }[] }>(
    `SELECT id, items FROM learning.deck_assignments
      WHERE NOT opened AND opens_at <= $1 AND revoked_at IS NULL ORDER BY opens_at LIMIT 50 FOR UPDATE SKIP LOCKED`,
    [now],
  );
  for (const a of rows) {
    const { rows: rs } = await sql.query<{ student_id: string }>(
      `SELECT r.student_id FROM learning.deck_recipients r JOIN learning.students s ON s.id = r.student_id
        WHERE r.assignment_id = $1 AND s.archived_at IS NULL`,
      [a.id],
    );
    await copyCards(sql, a.id, rs.map((r) => r.student_id), a.items, now);
    await sql.query('UPDATE learning.deck_assignments SET opened = true WHERE id = $1', [a.id]);
  }
  return rows.length;
}

export async function sendingById(sql: Sql, teacherId: string, id: string): Promise<DeckAssignment> {
  const { rows } = await sql.query<SendingRow>(`${SENDING} WHERE a.id = $1 AND a.teacher_id = $2`, [id, teacherId]);
  if (!rows[0]) throw fail(404, 'NOT_FOUND', 'Sending not found');
  return toAssignment(rows[0], await progress(sql, [id]));
}

/**
 * Applies corrected texts of the library cards to copies already sent. Progress (stage, history)
 * stays. A copy is left alone when the student already has the corrected word as a separate card.
 */
export async function syncDeck(sql: Sql, teacherId: string, id: unknown): Promise<SyncResult> {
  const deck = await deckRow(sql, teacherId, id, true);
  const items = new Map((await activeItems(sql, deck.id)).map((x) => [x.id, x.term]));
  const { rows: sendings } = await sql.query<{ id: string; items: { itemId: string; term: Term }[] }>(
    'SELECT id, items FROM learning.deck_assignments WHERE deck_id = $1 AND revoked_at IS NULL AND revision < $2 FOR UPDATE',
    [deck.id, deck.revision],
  );
  let updated = 0;
  let skipped = 0;
  for (const a of sendings) {
    const { rows: links } = await sql.query<{ word_id: string; student_id: string; item_id: string; content: Term }>(
      `SELECT dw.word_id, dw.student_id, dw.item_id, w.content FROM learning.deck_words dw JOIN learning.words w ON w.id = dw.word_id
        WHERE dw.assignment_id = $1`,
      [a.id],
    );
    for (const l of links) {
      const term = items.get(l.item_id);
      if (!term || JSON.stringify(term) === JSON.stringify(l.content)) continue;
      const k = keyOf(term);
      const clash = await sql.query('SELECT 1 FROM learning.words WHERE student_id = $1 AND normalized = $2 AND sense = $3 AND id <> $4', [l.student_id, k.normalized, k.sense, l.word_id]);
      if (clash.rowCount) {
        skipped++;
        continue;
      }
      await sql.query('UPDATE learning.words SET content = $2, normalized = $3, sense = $4, revision = revision + 1 WHERE id = $1', [l.word_id, term, k.normalized, k.sense]);
      updated++;
    }
    const snapshot = a.items.map((x) => ({ itemId: x.itemId, term: items.get(x.itemId) ?? x.term }));
    await sql.query('UPDATE learning.deck_assignments SET revision = $2, items = $3 WHERE id = $1', [a.id, deck.revision, JSON.stringify(snapshot)]);
  }
  return { updated, skipped };
}

/**
 * Revokes a sending. History stays: words that already have answers, came from other sets or
 * lessons, or were the student's own are kept; untouched copies from this sending disappear.
 */
export async function revokeSending(sql: Sql, teacherId: string, id: unknown, now: Date): Promise<{ ok: true }> {
  if (typeof id !== 'string' || !UUID.test(id)) throw fail(404, 'NOT_FOUND', 'Sending not found');
  const { rows } = await sql.query<{ id: string }>(
    'UPDATE learning.deck_assignments SET revoked_at = $3 WHERE id = $1 AND teacher_id = $2 AND revoked_at IS NULL RETURNING id',
    [id, teacherId, now],
  );
  if (!rows[0]) {
    const exists = await sql.query('SELECT 1 FROM learning.deck_assignments WHERE id = $1 AND teacher_id = $2', [id, teacherId]);
    if (!exists.rowCount) throw fail(404, 'NOT_FOUND', 'Sending not found');
    return { ok: true };
  }
  await sql.query(
    `DELETE FROM learning.words w USING learning.deck_words dw
      WHERE dw.assignment_id = $1 AND w.id = dw.word_id AND w.source = 'teacher'
        AND NOT EXISTS (SELECT 1 FROM learning.answers x WHERE x.word_id = w.id)
        AND NOT EXISTS (SELECT 1 FROM learning.lesson_words lw WHERE lw.word_id = w.id)
        AND NOT EXISTS (SELECT 1 FROM learning.deck_words o JOIN learning.deck_assignments oa ON oa.id = o.assignment_id
                         WHERE o.word_id = w.id AND o.assignment_id <> $1 AND oa.revoked_at IS NULL)`,
    [id],
  );
  return { ok: true };
}

// --- The student's view -------------------------------------------------------------------

/** Practice: every card answered since sending; test: a full attempt at the threshold. */
export function deckPassed(mode: string, passPercent: number, p: { total: number; practiced: number; best: number | null } | undefined): boolean {
  if (!p) return false;
  return mode === 'test' ? (p.best ?? 0) >= passPercent : p.total > 0 && p.practiced >= p.total;
}

function toStudentDeck(a: SendingRow, p: ProgressRow | undefined): StudentDeck {
  const total = p?.total ?? 0;
  const practiced = p?.practiced ?? 0;
  const best = p?.best ?? null;
  return {
    id: a.id,
    title: a.title,
    mode: a.mode,
    ...(a.due_at ? { dueAt: a.due_at.toISOString() } : {}),
    total,
    practiced,
    learned: p?.learned ?? 0,
    ...(best !== null ? { bestScore: best } : {}),
    passed: deckPassed(a.mode, a.pass_percent, p),
    ...(a.mode === 'test' ? { passPercent: a.pass_percent } : {}),
    wordIds: p?.word_ids ?? [],
    createdAt: a.created_at.toISOString(),
  };
}

/** Sets sent to one student, newest first. Revoked sendings are hidden. */
export async function studentDecks(sql: Sql, studentId: string): Promise<StudentDeck[]> {
  const { rows } = await sql.query<SendingRow>(
    `${SENDING} JOIN learning.deck_recipients r ON r.assignment_id = a.id
      WHERE r.student_id = $1 AND a.revoked_at IS NULL AND a.opened ORDER BY a.created_at DESC, a.id DESC`,
    [studentId],
  );
  const prog = await progress(sql, rows.map((a) => a.id), studentId);
  return rows.map((a) => toStudentDeck(a, prog.find((p) => p.assignment_id === a.id)));
}

export async function studentDeck(sql: Sql, studentId: string, id: unknown): Promise<StudentDeck> {
  if (typeof id !== 'string' || !UUID.test(id)) throw fail(404, 'NOT_FOUND', 'Set not found');
  const found = (await studentDecks(sql, studentId)).find((d) => d.id === id);
  if (!found) throw fail(404, 'NOT_FOUND', 'Set not found');
  return found;
}
