import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { signInitData } from '../../src/server/telegram/init-data';
import { middayZone } from './daytime';

/**
 * Stage T4 end to end on a real PostgreSQL: the teacher writes and publishes a lesson, adds a
 * written assignment to it, the student answers with a photo, the teacher returns it with a
 * comment, the student sends a corrected version and the teacher accepts it. Files go through the
 * database store (/api/files). Needs the same server environment as bot.spec.ts.
 */
const SECRET = process.env.LUMI_TEST_AUTH_SECRET;
const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const HOOK_SECRET = process.env.TELEGRAM_WEBHOOK_SECRET;
const LOG = process.env.LUMI_FAKE_TELEGRAM_LOG;
test.skip(!SECRET || !process.env.DATABASE_URL || !TOKEN || !HOOK_SECRET || !LOG, 'Assignments e2e needs the T2 server environment');
test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false });

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
let updateId = Date.now() + 9_000_000;

async function webhook(request: APIRequestContext, body: Record<string, unknown>) {
  return request.post('/api/telegram/webhook', { data: { update_id: updateId++, ...body }, headers: { 'X-Telegram-Bot-Api-Secret-Token': HOOK_SECRET! } });
}

function calls(): { method: string; params: Record<string, unknown> }[] {
  if (!existsSync(LOG!)) return [];
  return readFileSync(LOG!, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { method: string; params: Record<string, unknown> });
}

async function openInTelegram(page: Page, telegramId: number, path: string) {
  await page.route('https://telegram.org/**', (r) => r.abort());
  const initData = signInitData({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id: telegramId, first_name: 'Kid', language_code: 'ru' }) }, TOKEN!);
  await page.addInitScript((data) => {
    (window as unknown as { Telegram: unknown }).Telegram = {
      WebApp: { initData: data, initDataUnsafe: { user: { language_code: 'ru' } }, ready() {}, expand() {}, close() {} },
    };
  }, initData);
  await page.goto(path);
}

test('lesson → assignment → answer with a photo → returned → corrected → accepted', async ({ page, context, browser }) => {
  test.setTimeout(150_000);
  const id = randomUUID();
  await context.addCookies([{ name: 'lumi_test_teacher', value: `${id}|t-${id.slice(0, 8)}@example.test|${SECRET}`, domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax', expires: -1 }]);
  await context.addInitScript(() => localStorage.setItem('lumi:teacher:lang', 'ru'));
  const kid = 300_000 + Math.floor(Math.random() * 300_000);

  const created = await page.request.post('/api/v1/teacher/students', {
    headers: { 'Idempotency-Key': randomUUID() },
    data: { firstName: 'Лиза', level: 'A2', native: 'ru', ui: 'ru', timezone: middayZone(), dailyLimit: 10, active: true },
  });
  const student = (await created.json()) as { id: string };
  const invite = (await (await page.request.post(`/api/v1/teacher/students/${student.id}/invite`, { headers: { 'Idempotency-Key': randomUUID() } })).json()) as { url: string };
  await webhook(page.request, { callback_query: { id: 'cb', from: { id: kid }, data: `i:${new URL(invite.url).searchParams.get('start')}`, message: { message_id: 1, chat: { id: kid, type: 'private' } } } });

  // A lesson: the draft saves itself, publishing sends one short message.
  await page.goto('/teacher/lessons');
  await expect(page.getByText('Уроков пока нет')).toBeVisible();
  await page.getByTestId('lesson-new').first().click();
  await expect(page).toHaveURL(/\/teacher\/lessons\/[0-9a-f-]{36}$/);
  await page.getByTestId('lesson-title').fill('Present Perfect');
  await page.getByTestId('pick-Лиза').click();
  await page.getByTestId('lesson-add-block').click();
  await page.getByTestId('lesson-block').getByRole('textbox').fill('Говорили о питомцах.');
  await page.getByTestId('lesson-paste-toggle').click();
  await page.getByTestId('lesson-paste').fill('feed\tкормить\ncage\tклетка');
  await page.getByTestId('lesson-paste-add').click();
  await expect(page.getByTestId('lesson-words')).toContainText('cage');
  await expect(page.getByTestId('lesson-save')).toHaveText('Сохранено');
  const before = calls().length;
  await page.getByTestId('lesson-publish').click();
  await expect(page.getByText('Урок опубликован')).toBeVisible();
  await expect.poll(() => calls().slice(before).filter((c) => c.params.chat_id === String(kid)).length).toBe(1);
  expect(JSON.stringify(calls().slice(before))).not.toContain('Present Perfect');

  // A written assignment linked to the lesson; its students come from the lesson.
  await page.getByTestId('lesson-add-work').click();
  await expect(page).toHaveURL(/\/teacher\/assignments\/new\?lessonId=/);
  await page.getByTestId('kind-text').click();
  await page.getByTestId('work-title').fill('Мой питомец');
  await page.getByTestId('work-instructions').fill('Напиши 3 предложения о питомце и приложи фото рисунка.');
  await expect(page.getByTestId('pick-Лиза')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('work-send').click();
  await expect(page).toHaveURL(/\/teacher\/assignments\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId('work-row-Лиза')).toContainText('Назначено');

  // The student finds it in the lesson, opens it (status «Открыто») and answers with a photo.
  const kidContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const kidPage = await kidContext.newPage();
  await openInTelegram(kidPage, kid, '/learn/lessons');
  await kidPage.getByTestId('lesson-card').first().click();
  await expect(kidPage.getByText('Говорили о питомцах.')).toBeVisible();
  await kidPage.getByRole('link', { name: /Мой питомец/ }).click();
  await expect(kidPage.getByText('Напиши 3 предложения')).toBeVisible();
  await kidPage.getByTestId('hw-text').fill('My cat is sleep on the sofa.');
  await kidPage.getByTestId('file-input').setInputFiles({ name: 'drawing.png', mimeType: 'image/png', buffer: PNG });
  await expect(kidPage.getByText('drawing.png')).toBeVisible();
  await kidPage.getByTestId('hw-submit').click();
  await expect(kidPage.getByText('Чекає на перевірку').or(kidPage.getByText('Ждёт проверки'))).toBeVisible();

  // Review queue: return with a comment.
  await page.goto('/teacher/assignments');
  await page.getByTestId('work-tab-review').click();
  await expect(page.getByTestId('review-queue')).toContainText('Лиза');
  await page.getByTestId('review-open').click();
  await expect(page.getByTestId('review-attempts')).toContainText('My cat is sleep');
  await expect(page.getByTestId('review-attempts').locator('img')).toBeVisible();
  await page.getByTestId('review-comment').fill('Проверь глагол: is sleeping.');
  await page.getByTestId('review-return').click();
  await expect(page.getByText('Работа возвращена')).toBeVisible();

  // The student sees the comment in the app and sends a corrected version.
  await kidPage.reload();
  await expect(kidPage.getByText('Проверь глагол: is sleeping.')).toBeVisible();
  await kidPage.getByTestId('hw-text').fill('My cat is sleeping on the sofa.');
  await kidPage.getByTestId('hw-submit').click();
  await expect(kidPage.getByText('Попытка 2')).toBeVisible();

  // Both attempts stay; the second is accepted.
  await page.reload();
  await page.getByTestId('review-open').click();
  await expect(page.getByTestId('review-attempts')).toContainText('Попытка 1');
  await expect(page.getByTestId('review-attempts')).toContainText('Попытка 2');
  await page.getByTestId('review-accept').click();
  await expect(page.getByText('Работа принята')).toBeVisible();
  await page.goto(`/teacher/students/${student.id}?tab=assignments`);
  await expect(page.getByTestId('student-assignments')).toContainText('Принято');

  await kidPage.reload();
  await expect(kidPage.getByText('Проверено').first()).toBeVisible();
  await kidContext.close();
});
