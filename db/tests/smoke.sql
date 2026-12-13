SET search_path=learning,pg_catalog;
BEGIN;
INSERT INTO teachers VALUES ('00000000-0000-4000-8000-000000000001','Teacher');
INSERT INTO students(id,teacher_id,profile,timezone) SELECT gen_random_uuid(),id,'{}','Europe/Kyiv' FROM teachers WHERE display_name='Teacher';
INSERT INTO words(student_id,normalized,content,source,stage) SELECT id,'reach','{}','teacher',4 FROM students WHERE profile='{}';
INSERT INTO words(student_id,normalized,content,source) SELECT id,'reach','{}','teacher' FROM students WHERE profile='{}' ON CONFLICT(student_id,normalized,sense) DO NOTHING;
SELECT 1 / (count(*)=1 AND min(stage)=4)::int AS preserved FROM words WHERE normalized='reach';
ROLLBACK;
