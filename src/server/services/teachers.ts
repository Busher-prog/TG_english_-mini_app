import type { Sql } from '../db';

export interface TeacherIdentity {
  /** Supabase Auth user id; teachers.id equals it (TECH_SPEC, access boundaries 1). */
  id: string;
  email: string;
}

/** Creates the teacher row on first sign-in and keeps the email current. */
export async function ensureTeacher(sql: Sql, who: TeacherIdentity): Promise<void> {
  await sql.query(
    `INSERT INTO learning.teachers(id, display_name, email) VALUES ($1, $2, $3)
     ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email`,
    [who.id, who.email.split('@')[0] || 'Teacher', who.email],
  );
}
