BEGIN;
CREATE SCHEMA learning;
REVOKE ALL ON SCHEMA learning FROM PUBLIC;
SET LOCAL search_path=learning,pg_catalog;
CREATE TABLE teachers(id uuid PRIMARY KEY, display_name text NOT NULL, telegram_id bigint UNIQUE);
CREATE TABLE students(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), teacher_id uuid NOT NULL REFERENCES teachers,
 telegram_id bigint UNIQUE, profile jsonb NOT NULL, timezone text NOT NULL,
 daily_limit int NOT NULL DEFAULT 10 CHECK(daily_limit BETWEEN 0 AND 100),
 settings jsonb NOT NULL DEFAULT '{}', active boolean NOT NULL DEFAULT true,
 consent_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(teacher_id,id));
CREATE TABLE notes(student_id uuid PRIMARY KEY REFERENCES students ON DELETE CASCADE, body text NOT NULL);
CREATE TABLE invitations(token_hash bytea PRIMARY KEY, student_id uuid NOT NULL REFERENCES students ON DELETE CASCADE,
 expires_at timestamptz NOT NULL, used_at timestamptz);
CREATE TABLE sessions(token_hash bytea PRIMARY KEY,student_id uuid NOT NULL REFERENCES students ON DELETE CASCADE,
 expires_at timestamptz NOT NULL);
CREATE TABLE lessons(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), teacher_id uuid NOT NULL REFERENCES teachers,
 draft jsonb NOT NULL, version int NOT NULL DEFAULT 1, published_version int, published jsonb, published_at timestamptz,
 UNIQUE(teacher_id,id));
CREATE TABLE recipients(teacher_id uuid NOT NULL,lesson_id uuid NOT NULL,student_id uuid NOT NULL,
 PRIMARY KEY(lesson_id,student_id), FOREIGN KEY(teacher_id,lesson_id) REFERENCES lessons(teacher_id,id),
 FOREIGN KEY(teacher_id,student_id) REFERENCES students(teacher_id,id) ON DELETE CASCADE);
CREATE TABLE words(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), student_id uuid NOT NULL REFERENCES students ON DELETE CASCADE,
 normalized text NOT NULL, sense text NOT NULL DEFAULT '', content jsonb NOT NULL,
 source text NOT NULL CHECK(source IN ('student','teacher')), favorite boolean NOT NULL DEFAULT false,
 stage smallint NOT NULL DEFAULT 0 CHECK(stage BETWEEN 0 AND 8), due_at timestamptz,
 revision int NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(student_id,normalized,sense), UNIQUE(student_id,id));
CREATE INDEX due ON words(student_id,due_at);
CREATE TABLE lesson_words(lesson_id uuid,student_id uuid, word_id uuid,
 PRIMARY KEY(lesson_id,student_id,word_id),
 FOREIGN KEY(lesson_id,student_id) REFERENCES recipients ON DELETE CASCADE,
 FOREIGN KEY(student_id,word_id) REFERENCES words(student_id,id) ON DELETE CASCADE);
CREATE TABLE practice(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),student_id uuid NOT NULL REFERENCES students ON DELETE CASCADE,
 mode text NOT NULL, scope text NOT NULL, queue jsonb NOT NULL, started_at timestamptz NOT NULL DEFAULT now(),
 finished_at timestamptz, active_seconds int NOT NULL DEFAULT 0, UNIQUE(student_id,id));
CREATE TABLE answers(student_id uuid NOT NULL,practice_id uuid,position int CHECK(position>=0),word_id uuid NOT NULL,
 response jsonb NOT NULL, correct boolean, rating text CHECK(rating IN ('again','hard','good','easy')),
 stage_before int, stage_after int, answered_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(practice_id,position),
 FOREIGN KEY(student_id,practice_id) REFERENCES practice(student_id,id) ON DELETE CASCADE,
 FOREIGN KEY(student_id,word_id) REFERENCES words(student_id,id) ON DELETE CASCADE);
CREATE INDEX recent ON answers(word_id,answered_at DESC);
CREATE TABLE assignments(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),student_id uuid NOT NULL REFERENCES students ON DELETE CASCADE,
 lesson_id uuid, content jsonb NOT NULL, due_at timestamptz, state text NOT NULL DEFAULT 'todo'
 CHECK(state IN ('todo','submitted','returned','checked')), UNIQUE(lesson_id,student_id),
 FOREIGN KEY(lesson_id,student_id) REFERENCES recipients ON DELETE CASCADE);
CREATE TABLE submissions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),assignment_id uuid NOT NULL REFERENCES assignments ON DELETE CASCADE,
 attempt int NOT NULL, payload jsonb NOT NULL, submitted_at timestamptz NOT NULL DEFAULT now(),
 review jsonb, reviewed_at timestamptz, UNIQUE(assignment_id,attempt));
CREATE TABLE threads(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),student_id uuid NOT NULL REFERENCES students ON DELETE CASCADE,
 category text NOT NULL, context jsonb, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE messages(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),thread_id uuid NOT NULL REFERENCES threads ON DELETE CASCADE,
 author text NOT NULL CHECK(author IN ('student','teacher')),payload jsonb NOT NULL, sent_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE files(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),teacher_id uuid NOT NULL REFERENCES teachers,
 student_id uuid, object_key text UNIQUE NOT NULL, mime text NOT NULL, bytes bigint NOT NULL CHECK(bytes>0),
 ready boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(teacher_id,student_id) REFERENCES students(teacher_id,id) ON DELETE CASCADE);
CREATE TABLE outbox(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),student_id uuid NOT NULL REFERENCES students ON DELETE CASCADE,
 dedup text UNIQUE NOT NULL, event jsonb NOT NULL, run_at timestamptz NOT NULL, attempts int NOT NULL DEFAULT 0,
 leased_until timestamptz, sent_at timestamptz);
CREATE INDEX pending ON outbox(run_at) WHERE sent_at IS NULL;
CREATE TABLE requests(actor text, key text, fingerprint text NOT NULL,result jsonb,expires_at timestamptz NOT NULL,
 PRIMARY KEY(actor,key));
CREATE TABLE telegram_updates(update_id bigint PRIMARY KEY, received_at timestamptz DEFAULT now());
COMMIT;
