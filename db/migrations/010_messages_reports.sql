-- Lumy Teacher redesign, stage 2: who gets reports and money messages, parent links confirmed by the
-- teacher, message templates, manual and scheduled messages, notification settings, monthly reports
-- and a meeting link for lessons. Additive: existing settings keep working as before.
BEGIN;
SET LOCAL search_path=learning,pg_catalog;

-- A parent's Telegram is used only after the teacher confirms the link. Links made before this
-- stage were confirmed by the parent's button and stay in use.
ALTER TABLE payers ADD COLUMN confirmed_at timestamptz;
UPDATE payers SET confirmed_at = now() WHERE telegram_id IS NOT NULL;

-- The parent who receives progress reports. It is set apart from the payer on purpose:
-- choosing a payer never gives access to progress. report_mode = 'off' sends no reports.
ALTER TABLE students
  ADD COLUMN report_parent_id uuid REFERENCES payers ON DELETE SET NULL,
  ADD COLUMN report_mode text NOT NULL DEFAULT 'auto' CHECK (report_mode IN ('auto', 'off'));

-- An online lesson's link (Zoom, Meet...). Shown to the teacher and in the lesson reminder.
ALTER TABLE events ADD COLUMN meeting_url text CHECK (meeting_url IS NULL OR (length(meeting_url) <= 500 AND meeting_url ~ '^https://'));

-- Templates for manual and scheduled messages. Variables use the {{name}} form of the service.
CREATE TABLE message_templates(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL REFERENCES teachers ON DELETE CASCADE,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  kind text NOT NULL CHECK (kind IN ('general', 'payment')),
  locale text NOT NULL CHECK (locale IN ('ru', 'uk', 'en')),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX message_templates_teacher ON message_templates(teacher_id, kind, name);

-- A message the teacher sends now or later, once or repeating. Each run writes outbox rows with
-- dedup «note:<id>:<run>:<recipient>», so one recipient gets one copy per run.
CREATE TABLE scheduled_messages(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL REFERENCES teachers ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('general', 'payment')),
  audience text NOT NULL CHECK (audience IN ('students', 'parents', 'group', 'all')),
  student_ids uuid[] NOT NULL DEFAULT '{}',
  group_id uuid,
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 1000),
  template_id uuid REFERENCES message_templates ON DELETE SET NULL,
  timezone text NOT NULL,
  local_time text NOT NULL CHECK (local_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  repeat text NOT NULL DEFAULT 'none' CHECK (repeat IN ('none', 'daily', 'weekly', 'monthly')),
  -- The day of the month for monthly messages (the last day in shorter months).
  month_day smallint CHECK (month_day BETWEEN 1 AND 31),
  next_at timestamptz,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'done', 'cancelled')),
  runs int NOT NULL DEFAULT 0,
  last_run_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (teacher_id, group_id) REFERENCES groups(teacher_id, id) ON DELETE SET NULL (group_id),
  CHECK ((status = 'active') = (next_at IS NOT NULL))
);
CREATE INDEX scheduled_messages_due ON scheduled_messages(next_at) WHERE status = 'active';
CREATE INDEX scheduled_messages_teacher ON scheduled_messages(teacher_id, created_at DESC);

-- A one-off text for a manual payment reminder; null uses the reminder settings' template.
ALTER TABLE payment_requests ADD COLUMN custom_text text CHECK (custom_text IS NULL OR length(custom_text) <= 1000);

-- Teacher's notification settings. Missing keys use the defaults in src/domain/automation.ts,
-- which keep what was already sent (new and due homework) and leave new kinds off.
CREATE TABLE teacher_automation(
  teacher_id uuid PRIMARY KEY REFERENCES teachers ON DELETE CASCADE,
  settings jsonb NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Monthly progress report per student and month (YYYY-MM of the month it covers): the teacher's
-- optional comment, and once planned, the figures and the outbox row that carries it.
CREATE TABLE monthly_reports(
  teacher_id uuid NOT NULL REFERENCES teachers ON DELETE CASCADE,
  student_id uuid NOT NULL,
  month text NOT NULL CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  comment text NOT NULL DEFAULT '' CHECK (length(comment) <= 1000),
  metrics jsonb,
  planned_at timestamptz,
  skipped text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (student_id, month),
  FOREIGN KEY (teacher_id, student_id) REFERENCES students(teacher_id, id) ON DELETE CASCADE
);
CREATE INDEX monthly_reports_teacher ON monthly_reports(teacher_id, month);

COMMIT;
