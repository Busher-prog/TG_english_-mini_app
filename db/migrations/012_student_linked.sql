-- When a student connected Telegram through the invite: the teacher sees «подключился» and gets a message.
ALTER TABLE learning.students ADD COLUMN IF NOT EXISTS linked_at timestamptz;
-- Students linked before this migration: the last status change is the best known time.
UPDATE learning.students SET linked_at = status_changed_at WHERE telegram_id IS NOT NULL AND linked_at IS NULL;
