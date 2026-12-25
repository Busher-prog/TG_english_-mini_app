-- Lumi Teacher, stage T3: card library, assigning sets, practice on real data, answer history.
-- Additive only: nothing from 001–003 is dropped or renamed.
BEGIN;
SET LOCAL search_path=learning,pg_catalog;

-- The teacher's library. revision grows on every content change; a sent copy remembers its revision.
CREATE TABLE decks(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL REFERENCES teachers ON DELETE CASCADE,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  topic text,
  level text,
  -- Language of the translations: a set goes only to students with the same native language.
  native text NOT NULL DEFAULT 'uk' CHECK (native IN ('uk', 'ru')),
  revision int NOT NULL DEFAULT 1,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(teacher_id, id));
CREATE INDEX decks_by_teacher ON decks(teacher_id, updated_at DESC);

-- Cards keep their id across typo fixes; a changed meaning (sense) becomes a new card.
CREATE TABLE deck_items(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  deck_id uuid NOT NULL REFERENCES decks ON DELETE CASCADE,
  position int NOT NULL,
  term jsonb NOT NULL,
  normalized text NOT NULL,
  sense text NOT NULL DEFAULT '',
  removed_at timestamptz);
CREATE INDEX deck_items_by_deck ON deck_items(deck_id, position);

-- One sending of a set. items is the exact version the students got; membership is fixed at send time.
CREATE TABLE deck_assignments(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  teacher_id uuid NOT NULL,
  deck_id uuid NOT NULL,
  revision int NOT NULL,
  items jsonb NOT NULL,
  mode text NOT NULL CHECK (mode IN ('dictionary', 'practice', 'test')),
  due_at timestamptz,
  group_ids uuid[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  FOREIGN KEY(teacher_id, deck_id) REFERENCES decks(teacher_id, id) ON DELETE CASCADE);
CREATE INDEX deck_assignments_by_deck ON deck_assignments(deck_id, created_at DESC);

CREATE TABLE deck_recipients(
  assignment_id uuid NOT NULL REFERENCES deck_assignments ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES students ON DELETE CASCADE,
  new_count int NOT NULL,
  known_count int NOT NULL,
  PRIMARY KEY(assignment_id, student_id));
CREATE INDEX deck_recipients_by_student ON deck_recipients(student_id);

-- Which personal word came from which card of which sending. A word can belong to several sets.
CREATE TABLE deck_words(
  assignment_id uuid NOT NULL,
  student_id uuid NOT NULL,
  word_id uuid NOT NULL,
  item_id uuid NOT NULL,
  PRIMARY KEY(assignment_id, student_id, word_id),
  FOREIGN KEY(assignment_id, student_id) REFERENCES deck_recipients ON DELETE CASCADE,
  FOREIGN KEY(student_id, word_id) REFERENCES words(student_id, id) ON DELETE CASCADE);
CREATE INDEX deck_words_by_word ON deck_words(word_id);
CREATE INDEX deck_words_by_item ON deck_words(item_id);

-- Practice sessions keep their whole state on the server.
ALTER TABLE practice
  ADD COLUMN start jsonb,
  ADD COLUMN completed int NOT NULL DEFAULT 0,
  ADD COLUMN remembered int NOT NULL DEFAULT 0,
  ADD COLUMN correct int NOT NULL DEFAULT 0,
  ADD COLUMN errors int NOT NULL DEFAULT 0,
  ADD COLUMN pending jsonb NOT NULL DEFAULT '[]';
CREATE INDEX practice_by_student ON practice(student_id, started_at DESC);

-- Every attempt with a snapshot of what was asked and what was right at that moment.
ALTER TABLE answers
  ADD COLUMN mode text,
  ADD COLUMN scope text,
  ADD COLUMN side text,
  ADD COLUMN prompt text,
  ADD COLUMN expected text,
  ADD COLUMN seconds int NOT NULL DEFAULT 0;
CREATE INDEX answers_by_student ON answers(student_id, answered_at DESC);
COMMIT;
