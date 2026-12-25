-- Lumi Teacher, stage T4: lessons on the server, assignments with several kinds and per-student
-- statuses, a review queue, private files. Additive except one relaxed constraint: a lesson may
-- now have several assignments per student (UNIQUE(lesson_id, student_id) becomes UNIQUE(work_id, student_id)).
BEGIN;
SET LOCAL search_path=learning,pg_catalog;

-- Files: original name, who uploaded it. Bytes live in Supabase Storage, or in file_blobs when the
-- server has no storage keys (local runs, tests).
ALTER TABLE files
  ADD COLUMN name text NOT NULL DEFAULT '',
  ADD COLUMN uploader text NOT NULL DEFAULT 'teacher' CHECK (uploader IN ('teacher', 'student'));
CREATE INDEX files_pending ON files(created_at) WHERE NOT ready;
CREATE TABLE file_blobs(
  file_id uuid PRIMARY KEY REFERENCES files ON DELETE CASCADE,
  data bytea NOT NULL);
-- Short-lived upload and download links of the database store (only SHA-256 of the token is kept).
CREATE TABLE file_tokens(
  token_hash bytea PRIMARY KEY,
  file_id uuid NOT NULL REFERENCES files ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('put', 'get')),
  expires_at timestamptz NOT NULL);
CREATE INDEX file_tokens_by_expiry ON file_tokens(expires_at);

ALTER TABLE lessons
  ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN archived_at timestamptz;
CREATE INDEX lessons_by_teacher ON lessons(teacher_id, updated_at DESC);

-- One assignment as the teacher made it; assignments (below) hold one row per student.
CREATE TABLE works(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL REFERENCES teachers,
  kind text NOT NULL CHECK (kind IN ('cards', 'test', 'text', 'audio', 'file')),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  instructions text NOT NULL DEFAULT '',
  file_ids uuid[] NOT NULL DEFAULT '{}',
  deck_id uuid,
  deck_assignment_id uuid REFERENCES deck_assignments,
  pass_percent int CHECK (pass_percent BETWEEN 1 AND 100),
  lesson_id uuid,
  opens_at timestamptz,
  due_at timestamptz,
  group_ids uuid[] NOT NULL DEFAULT '{}',
  -- A template is never issued; "Выдать по шаблону" copies it into a new assignment.
  template boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  UNIQUE(teacher_id, id),
  FOREIGN KEY(teacher_id, deck_id) REFERENCES decks(teacher_id, id),
  FOREIGN KEY(teacher_id, lesson_id) REFERENCES lessons(teacher_id, id));
CREATE INDEX works_by_teacher ON works(teacher_id, created_at DESC);
CREATE INDEX works_by_lesson ON works(lesson_id) WHERE lesson_id IS NOT NULL;
CREATE INDEX works_by_sending ON works(deck_assignment_id) WHERE deck_assignment_id IS NOT NULL;

ALTER TABLE assignments
  ADD COLUMN work_id uuid REFERENCES works ON DELETE CASCADE,
  ADD COLUMN assigned_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN opens_at timestamptz,
  ADD COLUMN opened_at timestamptz,
  ADD COLUMN started_at timestamptz,
  ADD COLUMN state_changed_at timestamptz,
  ADD COLUMN revoked_at timestamptz;
ALTER TABLE assignments DROP CONSTRAINT IF EXISTS assignments_lesson_id_student_id_key;
CREATE UNIQUE INDEX assignments_work_student ON assignments(work_id, student_id);
CREATE INDEX assignments_by_student ON assignments(student_id, assigned_at DESC);
CREATE INDEX assignments_submitted ON assignments(state_changed_at) WHERE state = 'submitted';
CREATE INDEX submissions_by_assignment ON submissions(assignment_id, attempt DESC);

-- Sets sent as an assignment: pass threshold and deferred opening (cards are copied when it opens).
ALTER TABLE deck_assignments
  ADD COLUMN pass_percent int NOT NULL DEFAULT 80 CHECK (pass_percent BETWEEN 1 AND 100),
  ADD COLUMN opens_at timestamptz,
  ADD COLUMN opened boolean NOT NULL DEFAULT true;
CREATE INDEX deck_assignments_to_open ON deck_assignments(opens_at) WHERE NOT opened;

COMMIT;
