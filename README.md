# English Learning App · Telegram Mini App

Персональный английский ассистент для учеников частного преподавателя. Сопровождает ученика между занятиями: 5–10 минут в день, чтобы закрепить материал.

- **Telegram Mini App** для учеников: карточки с интервальным повторением, личный словарь, конспекты уроков, домашние задания, связь с преподавателем, статистика.
- **Telegram Bot**: напоминания, уведомления, вопросы преподавателю.
- **Web Admin Panel** для преподавателя: ученики, уроки, словари, проверка домашек и AI-ассистент, который превращает заметки после урока в готовые материалы.

> Статус: спецификация v1.0. Кода приложения пока нет.

## Документация

| Файл | Что внутри |
|---|---|
| [docs/SPEC.md](docs/SPEC.md) | Функциональное ТЗ v1.0: экраны, сценарии, правила |
| [docs/TECH_SPEC.md](docs/TECH_SPEC.md) | Архитектура, структура репозитория, доступ, транзакции, порядок приёмки |
| [contracts/openapi.yaml](contracts/openapi.yaml) | API-контракт: 48 операций, 47 схем |
| [db/migrations/001_init.sql](db/migrations/001_init.sql) | Схема PostgreSQL: 19 таблиц в схеме `learning` |
| [db/tests/smoke.sql](db/tests/smoke.sql) | Тест целостности: повторное добавление слова не сбрасывает прогресс |
| [docs/AI_PROMPTS.md](docs/AI_PROMPTS.md) | Готовые промпты для запуска разработки через AI |
| [docs/IDEAS.md](docs/IDEAS.md) | Идеи на v2/v3: игры, геймификация, AI-функции |

## Стек

Next.js (App Router) + TypeScript · Tailwind CSS + shadcn/ui · Motion · Supabase (PostgreSQL, Auth, Storage) · grammY · OpenAI API · Recharts · Vitest + Playwright.

## Как начать разработку

1. Откройте репозиторий в Claude Code, Codex или Cursor.
2. Отправьте промпт из [docs/AI_PROMPTS.md](docs/AI_PROMPTS.md).
3. Идите по этапам из раздела 17 [SPEC.md](docs/SPEC.md#17-этапы-разработки). Начните с интерактивного прототипа ученика на демо-данных.

Проверка схемы БД на чистой тестовой PostgreSQL (не на рабочих данных):

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f db/migrations/001_init.sql
```

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f db/tests/smoke.sql
```
