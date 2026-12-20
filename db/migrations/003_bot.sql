-- Lumi Teacher, stage T2: Telegram bot, student sign-in, notifications queue.
-- Additive only: nothing from 001/002 is dropped or renamed.
BEGIN;
SET LOCAL search_path=learning,pg_catalog;

-- The queue now also carries messages for teachers (new question from a student).
ALTER TABLE outbox ALTER COLUMN student_id DROP NOT NULL;
ALTER TABLE outbox
  ADD COLUMN teacher_id uuid REFERENCES teachers ON DELETE CASCADE,
  ADD COLUMN last_error text,
  -- Set together with sent_at when the event was dropped on purpose (paused, unlinked, nothing to practise).
  ADD COLUMN skipped text,
  ADD CONSTRAINT outbox_one_recipient CHECK (num_nonnulls(student_id, teacher_id) = 1);

-- One-time link that binds a teacher's own Telegram account (answers from the bot).
CREATE TABLE teacher_links(
  token_hash bytea PRIMARY KEY,
  teacher_id uuid NOT NULL REFERENCES teachers ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz);
CREATE INDEX teacher_links_by_teacher ON teacher_links(teacher_id);

-- The teacher pressed "Answer" under a question: the next text from that chat goes to this thread.
CREATE TABLE bot_replies(
  telegram_id bigint PRIMARY KEY,
  teacher_id uuid NOT NULL REFERENCES teachers ON DELETE CASCADE,
  thread_id uuid NOT NULL REFERENCES threads ON DELETE CASCADE,
  expires_at timestamptz NOT NULL);

-- Opening the Mini App is recorded apart from practice (TEACHER_SPEC: "Вход в приложение фиксируй отдельно").
ALTER TABLE students ADD COLUMN last_seen_at timestamptz;
-- Language of bot messages for the teacher (from Telegram when the account is linked).
ALTER TABLE teachers ADD COLUMN bot_locale text NOT NULL DEFAULT 'ru' CHECK (bot_locale IN ('ru', 'uk', 'en'));

CREATE INDEX sessions_by_student ON sessions(student_id);
CREATE INDEX threads_by_student ON threads(student_id, created_at DESC);
CREATE INDEX messages_by_thread ON messages(thread_id, sent_at);
CREATE INDEX outbox_by_teacher ON outbox(teacher_id);
CREATE INDEX outbox_by_student ON outbox(student_id);
COMMIT;
