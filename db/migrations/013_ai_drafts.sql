-- Lumi AI Assistant (stage T8b): one draft per AI generation of a lesson. The transcript is kept only
-- until it is processed (a failed one at most 24 hours); the result waits for the teacher to pick
-- what goes into the lesson. Nothing here reaches a student until the lesson is published.
CREATE TABLE IF NOT EXISTS learning.ai_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL REFERENCES learning.teachers(id) ON DELETE CASCADE,
  lesson_id uuid NOT NULL REFERENCES learning.lessons(id) ON DELETE CASCADE,
  -- Erasing a student erases the drafts made from their lessons' transcripts.
  student_id uuid NOT NULL REFERENCES learning.students(id) ON DELETE CASCADE,
  operation_id uuid NOT NULL UNIQUE REFERENCES learning.ai_operations(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'ready', 'failed', 'cancelled')),
  transcript text,
  instruction text,
  result jsonb,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  applied_at timestamptz
);
CREATE INDEX IF NOT EXISTS ai_drafts_lesson ON learning.ai_drafts(teacher_id, lesson_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ai_drafts_waiting ON learning.ai_drafts(created_at) WHERE status IN ('queued', 'running');

-- gpt-5-mini was retired by the provider: a saved config that still names it moves to its successor.
UPDATE learning.platform_config SET config = jsonb_set(config, '{ai,model}', '"gpt-5.4-mini"') WHERE config #>> '{ai,model}' = 'gpt-5-mini';
