-- Lumi Teacher, stage T7: automatic payment reminders, their journal, CSV import from Notion (TEACHER_SPEC §8).
-- Additive only. Reminders are off until the teacher turns them on after a preview.
BEGIN;
SET LOCAL search_path=learning,pg_catalog;

-- One set of rules per teacher. Offsets are days relative to a charge's due date (-2, 0, +3).
CREATE TABLE reminder_rules(
  teacher_id uuid PRIMARY KEY REFERENCES teachers ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  offsets int[] NOT NULL DEFAULT '{-2,0,3}',
  send_at text NOT NULL DEFAULT '10:00' CHECK (send_at ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  quiet_from text NOT NULL DEFAULT '21:00' CHECK (quiet_from ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  quiet_to text NOT NULL DEFAULT '09:00' CHECK (quiet_to ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  package_notices boolean NOT NULL DEFAULT true,
  templates jsonb NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Students whose payers get no automatic reminders (manual «Напомнить» still works).
CREATE TABLE reminder_exclusions(
  teacher_id uuid NOT NULL,
  student_id uuid PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (teacher_id, student_id) REFERENCES students(teacher_id, id) ON DELETE CASCADE
);

-- A step of the scenario is sent at most once: one mark per charge, due date and step,
-- or per package and lessons left. A new due date starts a new schedule.
CREATE TABLE reminder_marks(
  key text PRIMARY KEY,
  teacher_id uuid NOT NULL REFERENCES teachers ON DELETE CASCADE,
  charge_id uuid REFERENCES charges ON DELETE CASCADE,
  final boolean NOT NULL DEFAULT false,
  request_id uuid REFERENCES payment_requests ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX reminder_marks_final ON reminder_marks(charge_id) WHERE final;

ALTER TABLE payment_requests
  ADD COLUMN kind text NOT NULL DEFAULT 'manual' CHECK (kind IN ('manual', 'auto', 'package')),
  ADD COLUMN step int,
  ADD COLUMN package_id uuid REFERENCES packages ON DELETE CASCADE;

-- «Я оплатил» without a decision for 48 hours: the teacher is reminded once.
ALTER TABLE payment_claims ADD COLUMN stale_notified_at timestamptz;

-- CSV import: a preview is kept until it is committed; keys make a repeated import add nothing twice.
CREATE TABLE imports(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL REFERENCES teachers ON DELETE CASCADE,
  filename text,
  headers jsonb NOT NULL,
  mapping jsonb NOT NULL,
  rows jsonb NOT NULL,
  state text NOT NULL DEFAULT 'preview' CHECK (state IN ('preview', 'committed')),
  report jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  committed_at timestamptz,
  created_by text NOT NULL
);
CREATE INDEX imports_by_teacher ON imports(teacher_id, created_at DESC);

CREATE TABLE import_keys(
  teacher_id uuid NOT NULL REFERENCES teachers ON DELETE CASCADE,
  key text NOT NULL,
  student_id uuid REFERENCES students ON DELETE CASCADE,
  import_id uuid REFERENCES imports ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (teacher_id, key)
);

COMMIT;
