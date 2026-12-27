-- Lumy Teacher redesign: personal to-do items for «Мои задачи» and the teacher's workspace layout.
-- Additive only. Nothing here reaches students or payers.
BEGIN;
SET LOCAL search_path=learning,pg_catalog;

CREATE TABLE teacher_tasks(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL REFERENCES teachers ON DELETE CASCADE,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 300),
  done_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX teacher_tasks_teacher ON teacher_tasks(teacher_id, created_at);

-- Workspace layout per teacher: the chosen preset and, per preset, the order, width and visibility of widgets.
CREATE TABLE teacher_workspace(
  teacher_id uuid PRIMARY KEY REFERENCES teachers ON DELETE CASCADE,
  layout jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMIT;
