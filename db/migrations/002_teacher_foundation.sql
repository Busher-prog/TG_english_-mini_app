-- Lumi Teacher, stage T1: several teachers, student lifecycle, groups.
-- Additive only: no column or table from 001 is dropped or renamed.
BEGIN;
SET LOCAL search_path=learning,pg_catalog;

ALTER TABLE teachers
  ADD COLUMN email text,
  ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();

-- active=false means paused (history kept, automatic messages off); archived hides the profile from daily work.
ALTER TABLE students
  ADD COLUMN archived_at timestamptz,
  ADD COLUMN status_changed_at timestamptz;
CREATE INDEX students_by_teacher ON students(teacher_id, created_at DESC);
CREATE INDEX invitations_by_student ON invitations(student_id);

CREATE TABLE groups(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL REFERENCES teachers,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(teacher_id, id));
CREATE UNIQUE INDEX groups_name ON groups(teacher_id, lower(name));

CREATE TABLE group_members(
  teacher_id uuid NOT NULL,
  group_id uuid NOT NULL,
  student_id uuid NOT NULL,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(group_id, student_id),
  FOREIGN KEY(teacher_id, group_id) REFERENCES groups(teacher_id, id) ON DELETE CASCADE,
  FOREIGN KEY(teacher_id, student_id) REFERENCES students(teacher_id, id) ON DELETE CASCADE);
CREATE INDEX group_members_by_student ON group_members(student_id);

COMMIT;
