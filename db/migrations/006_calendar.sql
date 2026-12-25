-- Lumi Teacher, stage T5: the lesson calendar (TEACHER_SPEC §8).
-- Every occurrence is a row in `events`, so a moved lesson keeps its id and attendance is stored per
-- participant. A weekly rule lives in `event_series`; its occurrences are created ahead of time and
-- topped up by the scheduler. Billing (stage T6) will hang off `event_attendees`.

CREATE TABLE IF NOT EXISTS learning.event_series(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL REFERENCES learning.teachers ON DELETE CASCADE,
  title text NOT NULL DEFAULT '' CHECK (length(title) <= 120),
  weekdays int[] NOT NULL CHECK (cardinality(weekdays) BETWEEN 1 AND 7),
  interval_weeks int NOT NULL DEFAULT 1 CHECK (interval_weeks BETWEEN 1 AND 4),
  local_time text NOT NULL CHECK (local_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  duration_min int NOT NULL CHECK (duration_min BETWEEN 15 AND 480),
  timezone text NOT NULL,
  starts_on date NOT NULL,
  until date,
  generated_until date NOT NULL,
  group_id uuid,
  student_ids uuid[] NOT NULL,
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (teacher_id, id)
);
CREATE INDEX IF NOT EXISTS event_series_open ON learning.event_series(generated_until) WHERE until IS NULL;

CREATE TABLE IF NOT EXISTS learning.events(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL REFERENCES learning.teachers ON DELETE CASCADE,
  series_id uuid,
  title text NOT NULL DEFAULT '' CHECK (length(title) <= 120),
  starts_at timestamptz NOT NULL,
  duration_min int NOT NULL CHECK (duration_min BETWEEN 15 AND 480),
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'done', 'cancelled', 'missed')),
  -- The first planned time once a lesson has been moved: shown as «Перенесено».
  moved_from timestamptz,
  group_id uuid,
  lesson_id uuid,
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 2000),
  -- Every status change: [{at, from, to}], so a correction can be undone with history (T6 money).
  history jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (teacher_id, id),
  FOREIGN KEY (teacher_id, series_id) REFERENCES learning.event_series(teacher_id, id) ON DELETE SET NULL (series_id),
  FOREIGN KEY (teacher_id, lesson_id) REFERENCES learning.lessons(teacher_id, id) ON DELETE SET NULL (lesson_id),
  FOREIGN KEY (teacher_id, group_id) REFERENCES learning.groups(teacher_id, id) ON DELETE SET NULL (group_id)
);
CREATE INDEX IF NOT EXISTS events_by_teacher ON learning.events(teacher_id, starts_at);
CREATE INDEX IF NOT EXISTS events_by_series ON learning.events(series_id, starts_at) WHERE series_id IS NOT NULL;
-- One occurrence per series and planned day, even if two requests race.
CREATE UNIQUE INDEX IF NOT EXISTS events_series_slot ON learning.events(series_id, (coalesce(moved_from, starts_at))) WHERE series_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS learning.event_attendees(
  event_id uuid NOT NULL REFERENCES learning.events ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES learning.students ON DELETE CASCADE,
  attendance text CHECK (attendance IN ('present', 'absent', 'excused')),
  marked_at timestamptz,
  PRIMARY KEY (event_id, student_id)
);
CREATE INDEX IF NOT EXISTS event_attendees_by_student ON learning.event_attendees(student_id);
