# English Learning App · Telegram Mini App

Персональный английский ассистент для учеников частного преподавателя. Сопровождает ученика между занятиями: 5–10 минут в день, чтобы закрепить материал.

- **Telegram Mini App** для учеников: карточки с интервальным повторением, личный словарь, конспекты уроков, домашние задания, связь с преподавателем, статистика.
- **Telegram Bot**: напоминания, уведомления, вопросы преподавателю.
- **Web Admin Panel** для преподавателя: ученики, уроки, словари, проверка домашек и AI-ассистент, который превращает заметки после урока в готовые материалы.

> Статус: этап 1 готов — интерактивное приложение ученика на mock API и демо-данных (localStorage). Бэкенд, бот и панель преподавателя — следующие этапы.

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

## Запуск (этап 1)

Нужны Node.js 22 и pnpm 10.

```bash
pnpm install
```

```bash
pnpm dev
```

Откройте http://localhost:3000 — приложение откроется на главной ученика. Работает и в обычном браузере (вне Telegram): данные демо-ученика создаются при первом запуске и хранятся в `localStorage` (`ela:demo:v1`), файлы — в IndexedDB. Сбросить демо: **Профиль → Demo tools → Reset demo data**. Там же есть кнопки, которые заменяют преподавателя до этапа 2: принять или вернуть домашку, ответить на вопрос.

### Проверки

| Команда | Что делает |
|---|---|
| `pnpm typecheck` | TypeScript в строгом режиме |
| `pnpm lint` | ESLint (next/core-web-vitals + typescript) |
| `pnpm test` | Vitest: SRS, нормализация, серия дней, mock API по правилам TECH_SPEC |
| `pnpm build` | Продакшен-сборка Next.js |
| `pnpm test:e2e` | Playwright: сценарии ученика на мобильном вьюпорте (сначала `pnpm build`) |
| `pnpm gen:api` | Перегенерировать типы и таблицу маршрутов из `contracts/openapi.yaml` |

### Переключение на настоящий backend

UI ходит в API только через один интерфейс `ApiTransport.call(operationId, …)` (`src/client`). Реализаций две:

- `NEXT_PUBLIC_API_MODE=mock` (по умолчанию) — `src/client/mock`: in-browser сервер, который соблюдает контракт и правила TECH_SPEC (идемпотентность, коды ошибок, очереди, SRS, серия дней);
- `NEXT_PUBLIC_API_MODE=http` и `NEXT_PUBLIC_API_BASE` — `src/client/http`: openapi-fetch со входом через `POST /auth/telegram` и Bearer-токеном.

Страницы и хуки не меняются.

### Структура

```
contracts/openapi.yaml        API-контракт (источник типов)
scripts/gen-routes.mjs        operationId → метод/путь/роль
src/client/generated/         сгенерированные типы и маршруты (не править руками)
src/client/{http,mock}/       два транспорта; mock/seed.ts — демо-данные
src/client/hooks.ts           React Query: запросы и мутации
src/domain/                   чистая логика: srs, grading, normalization, streak, time
src/components/ui/            примитивы в стиле shadcn/ui
src/components/student/       общие компоненты приложения ученика
src/app/learn/                экраны ученика (home, words, practice, lessons, homework, progress, questions, settings)
tests/unit, tests/e2e         Vitest и Playwright
```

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
