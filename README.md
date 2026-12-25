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

## Запуск (этапы 1–2)

Нужны Node.js 22 и pnpm 10.

```bash
pnpm install
```

```bash
pnpm dev
```

- http://localhost:3000 — приложение ученика (мобильное, открывается и в Telegram, и в обычном браузере).
- http://localhost:3000/teacher — кабинет Lumi Teacher на настоящей базе: вход по email и паролю (Supabase Auth), ученики, статусы, приглашения в Telegram, группы. Остальные разделы появляются по этапам T2–T9 из `docs/TEACHER_PLAN.md`.
- http://localhost:3000/admin — демо кабинета на синтетических данных (под компьютер): Dashboard, Students, Lessons, Vocabulary, Homework, Messages, AI Assistant, Settings.

Демо-данные (4 синтетических ученика: Maksym A2, Anna B1, Ivan A1 и Sofia, которая ещё не подключилась) создаются при первом запуске и хранятся в `localStorage` (`ela:demo:v1`), файлы — в IndexedDB. Ученик и преподаватель работают с одним хранилищем: откройте `/admin` и `/learn` в одном браузере, и опубликованный урок, проверенная домашка или ответ сразу появятся у ученика. Чей аккаунт открывает приложение ученика, выбирается в **/admin/settings → Demo** (заменяет Telegram ID до этапа 4). Там же **Reset demo**.

AI-помощник пока работает офлайн (разбор заметок + небольшой словарь), настоящая модель — этап 8.

### Проверки

| Команда | Что делает |
|---|---|
| `pnpm typecheck` | TypeScript в строгом режиме |
| `pnpm lint` | ESLint (next/core-web-vitals + typescript) |
| `pnpm test` | Vitest: SRS, нормализация, серия дней, mock API ученика и преподавателя по правилам TECH_SPEC (публикация, откат, приглашения, удаление данных) |
| `pnpm build` | Продакшен-сборка Next.js |
| `pnpm test:e2e` | Playwright: сценарии ученика (мобильный вьюпорт) и преподавателя (десктоп), сначала `pnpm build` |
| `pnpm migrate` | Применить миграции из `db/migrations` к `DATABASE_URL` (на Vercel это делает сборка) |
| `pnpm gen:api` | Перегенерировать типы и таблицу маршрутов из `contracts/openapi.yaml` |

### Переключение на настоящий backend

UI ходит в API только через один интерфейс `ApiTransport.call(operationId, …)` (`src/client`). Реализаций две:

- `src/client/mock` — in-browser сервер для обеих ролей, который соблюдает контракт и правила TECH_SPEC (роли, 404 на чужие ID, идемпотентность, откат при ошибке записи, публикация уроков, очереди, SRS, серия дней);
- `src/client/http` — openapi-fetch со входом через `POST /auth/telegram` и Bearer-токеном.

`NEXT_PUBLIC_API_MODE=auto` (по умолчанию): внутри Telegram приложение ученика работает с сервером, в обычном браузере — демо. `mock` и `http` фиксируют выбор. Демо кабинета `/admin` всегда работает на mock, кабинет `/teacher` — на сервере.

### Подключение Telegram-бота (этап T2)

1. В Vercel → проект → Environment Variables добавьте только для Production (preview пользуется той же базой и не должен писать детям): `TELEGRAM_BOT_TOKEN` (из @BotFather), `BOT_USERNAME` (имя бота без `@`), `TELEGRAM_WEBHOOK_SECRET` (любая случайная строка из 32+ латинских букв и цифр), `CRON_SECRET` (другая случайная строка). `APP_URL` нужен, только если основной адрес не `*.vercel.app` production-домен проекта.
2. Передеплойте production и откройте `/api/health`: все пять имён должны быть `true`.
3. Кабинет → Настройки → «Telegram-бот» → «Подключить бота к серверу». Там же «Мой Telegram» → «Получить ссылку», чтобы вопросы учеников приходили вам в Telegram.
4. В @BotFather у бота: Bot Settings → Menu Button (или Configure Mini App) → адрес `https://<домен>/learn/home`.
5. Напоминания по расписанию: Vercel Hobby запускает cron раз в сутки, поэтому вызов раз в 5 минут делает Supabase. В Supabase → Database → Extensions включите `pg_cron` и `pg_net`, затем в SQL Editor (секрет вводите только там):

```sql
select vault.create_secret('<CRON_SECRET>', 'lumi_cron_secret');
select cron.schedule('lumi-tick', '*/5 * * * *', $$
  select net.http_post(
    url := 'https://<домен>/api/cron/tick',
    headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'lumi_cron_secret'))
  );
$$);
```

Сменить бота: новые `TELEGRAM_BOT_TOKEN` и `BOT_USERNAME`, передеплой, снова «Подключить бота» и Mini App в BotFather. Приглашения выдать заново, подключённые ученики остаются подключёнными.

### Карточки и аналитика (этап T3)

Новых переменных не нужно: миграция `004_cards.sql` применяется при сборке на Vercel.

1. Кабинет → «Карточки» → «Новый набор». Слова можно вставить двумя колонками из таблицы («Вставить списком»), язык перевода должен совпадать с родным языком учеников.
2. «Выдать» → ученики или группа → «Добавить в словарь», «Назначить тренировку» или «Мини-тест». Предпросмотр показывает, сколько слов у каждого новых и сколько уже есть. Ученик получает одно сообщение в Telegram со ссылкой на набор.
3. Ученик видит набор на главной и в «Практике» (блок «От учителя»), тренирует его целиком или проходит тест.
4. Профиль ученика → «Слова и ответы»: самооценки по каждому слову, последний тест, следующее повторение, списки «Сложные», «Ошибки в тестах», «Проверить на уроке», история попыток по клику и мини-тест из выбранных слов.

### Уроки и задания (этап T4)

Миграция `005_lessons_works.sql` применяется при сборке. Файлы: если в Vercel есть `SUPABASE_URL` и `SUPABASE_SERVICE_ROLE_KEY` (их ставит интеграция Supabase), загрузки идут в приватный бакет Supabase Storage `lumi-files` (создаётся сам, до 10 МБ). Иначе файлы хранятся в базе, до 4 МБ. Куда идут файлы, видно в `/api/health` (`storage`).

1. Кабинет → «Уроки» → «Новый урок». Тема, ученики (группа добавляет текущих участников), разделы конспекта, слова (вставить списком или из набора), материалы. Черновик сохраняется сам. «Опубликовать» — ученик видит урок, слова попадают в словарь, приходит одно сообщение.
2. «Задания урока» → «Добавить» или «Задания» → «Новое задание»: карточки, тест (порог), письменно, аудио, фото или PDF. Срок, «Открыть позже», шаблон, «Повторить» для копии.
3. Ученик открывает задание в приложении (статус «Открыто»), отвечает текстом, фото или голосом. Карточки и тест засчитываются сами.
4. «Задания» → «На проверке»: задание, ответ и прошлые попытки, «Принять» или «Вернуть с комментарием». Учителю с привязанным Telegram приходит «X сдал(а) работу» с кнопкой в очередь.

### Календарь (этап T5)

Миграция `006_calendar.sql` применяется при сборке.

1. Кабинет → «Календарь» → «Занятие»: ученики или группа, дата, время, длительность, повтор (каждую неделю или раз в две, дни недели, без конца, до даты или число занятий). Виды «День», «Неделя», «Список», фильтр по ученику.
2. Нажмите на занятие: отметьте каждого участника («Был», «Не был», «Уважительно») и «Проведено» или «Пропуск»; «Отменить», «Перенести» (одно или это и следующие), «Написать конспект». Ошибочную отметку можно исправить, история сохраняется.
3. Прошедшие неподтверждённые занятия показаны сверху страницы: оплата сама по времени не начисляется (оплаты — этап T6).
4. Профиль ученика: ближайшее занятие в заголовке, вкладка «Перед уроком» и кнопка «Назначить повторение». На «Обзоре» — «Уроки сегодня».

### Структура

```
contracts/openapi.yaml        API-контракт (источник типов)
scripts/gen-routes.mjs        operationId → метод/путь/роль
src/client/generated/         сгенерированные типы и маршруты (не править руками)
src/client/{http,mock}/       два транспорта; mock/seed*.ts — демо-данные, mock/ai.ts — офлайн-генератор уроков
src/client/hooks.ts           React Query ученика; teacher-hooks.ts — преподавателя
src/domain/                   чистая логика: srs, grading, normalization, streak, time
src/components/ui/            примитивы в стиле shadcn/ui
src/components/student/       общие компоненты приложения ученика
src/components/teacher/       компоненты панели: редактор урока, таблица слов, проверка работ, переписка
src/app/learn/                экраны ученика (home, words, practice, lessons, homework, progress, questions, settings)
src/app/teacher/              кабинет Lumi Teacher (вход, обзор, ученики, группы, сообщения, Telegram)
src/server/                   API на PostgreSQL: auth, db, сервисы, идемпотентность, outbox
src/server/telegram/          бот: Bot API, initData, webhook, тексты
db/migrations/, scripts/migrate.mjs  схема и её применение
src/app/admin/                демо кабинета (students, lessons, words, homework, messages, ai, settings)
tests/unit, tests/e2e         Vitest и Playwright
```

## Как начать разработку

1. Откройте репозиторий в Claude Code, Codex или Cursor.
2. Отправьте промпт из [docs/AI_PROMPTS.md](docs/AI_PROMPTS.md).
3. Идите по этапам из раздела 17 [SPEC.md](docs/SPEC.md#17-этапы-разработки). Начните с интерактивного прототипа ученика на демо-данных.

Тесты на PostgreSQL (локальная тестовая база, не рабочая):

```bash
TEST_DATABASE_URL=postgresql://postgres@localhost:5432/lumi_test pnpm test
```

```bash
DATABASE_URL=postgresql://postgres@localhost:5432/lumi_e2e pnpm migrate
```

```bash
DATABASE_URL=postgresql://postgres@localhost:5432/lumi_e2e LUMI_TEST_AUTH_SECRET=local-secret TELEGRAM_BOT_TOKEN=1:local TELEGRAM_WEBHOOK_SECRET=local-hook BOT_USERNAME=LocalBot LUMI_FAKE_TELEGRAM_LOG=/tmp/lumi-telegram.log pnpm test:e2e
```

Без `TEST_DATABASE_URL` интеграционные тесты пропускаются, без `LUMI_TEST_AUTH_SECRET` — e2e кабинета, без переменных бота — e2e бота. `LUMI_FAKE_TELEGRAM_LOG` пишет вызовы Telegram в файл вместо отправки (на Vercel не действует).

Проверка схемы БД на чистой тестовой PostgreSQL (не на рабочих данных):

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f db/migrations/001_init.sql
```

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f db/tests/smoke.sql
```
