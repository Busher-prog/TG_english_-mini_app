-- Teachers sign in and sign up with Telegram: no e-mail needed.
-- A login is two random tokens: one goes into the bot link, the other stays in the browser's cookie.
-- The bot confirms the first; the browser then trades the second for a session. Only hashes are kept.
CREATE TABLE IF NOT EXISTS learning.teacher_logins(
  start_hash bytea PRIMARY KEY,
  poll_hash bytea NOT NULL UNIQUE,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  teacher_id uuid REFERENCES learning.teachers ON DELETE CASCADE,
  confirmed_at timestamptz,
  used_at timestamptz);
CREATE INDEX IF NOT EXISTS teacher_logins_created ON learning.teacher_logins(created_at);

CREATE TABLE IF NOT EXISTS learning.teacher_sessions(
  token_hash bytea PRIMARY KEY,
  teacher_id uuid NOT NULL REFERENCES learning.teachers ON DELETE CASCADE,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL);
CREATE INDEX IF NOT EXISTS teacher_sessions_teacher ON learning.teacher_sessions(teacher_id);

-- The owner recognises a Telegram teacher by @username (they have no e-mail).
ALTER TABLE learning.teachers ADD COLUMN IF NOT EXISTS telegram_username text;
