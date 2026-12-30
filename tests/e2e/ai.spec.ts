import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import pg from 'pg';

/**
 * Stage T8b end to end with the local AI stand-in (LUMI_FAKE_AI=1 on the server: no network, no
 * cost): the teacher pastes a transcript into a lesson, sees what will be hidden, gets a draft with
 * cards sorted into new / already known, adds the chosen ones to the lesson and one AI lesson is
 * used. A second draft needs an explicit confirmation. Nothing is published here.
 */
const SECRET = process.env.LUMI_TEST_AUTH_SECRET;
test.skip(!SECRET || !process.env.DATABASE_URL || process.env.LUMI_FAKE_AI !== '1', 'AI e2e needs the database, the test sign-in and LUMI_FAKE_AI=1');
test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false, timezoneId: 'Europe/Kyiv' });

const TEXT = [
  'Maksym, today we talked about pets.',
  'Look after means доглядати.',
  'Brave means сміливий.',
  'Feed means годувати.',
  'Call me at +380 67 123 45 67 if you have questions.',
].join('\n');

test('transcript → privacy preview → draft → chosen cards and sections go into the lesson', async ({ page, context }) => {
  test.setTimeout(90_000);
  const id = randomUUID();
  await context.addCookies([{ name: 'lumi_test_teacher', value: `${id}|ai-${id.slice(0, 8)}@example.test|${SECRET}`, domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax', expires: -1 }]);
  await context.addInitScript(() => localStorage.setItem('lumi:teacher:lang', 'ru'));
  await page.goto('/teacher');
  const post = (url: string, data: unknown) => page.request.post(url, { headers: { 'Idempotency-Key': randomUUID() }, data });
  const student = (await (await post('/api/v1/teacher/students', { firstName: 'Maksym', lastName: 'Koval', level: 'A2', native: 'uk', ui: 'uk', timezone: 'Europe/Kyiv', dailyLimit: 10, active: true })).json()) as { id: string };
  // «brave» is already among the student's words.
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  await db.query(`INSERT INTO learning.words(student_id, normalized, content, source) VALUES ($1, 'brave', '{"en":"brave","translation":"сміливий","examples":[]}', 'teacher')`, [student.id]);
  await db.end();
  const lesson = (await (await post('/api/v1/teacher/lessons', { studentIds: [student.id], content: { title: 'Pets', date: '2027-03-10', blocks: [], terms: [], fileIds: [] } })).json()) as { id: string };

  await page.goto(`/teacher/lessons/${lesson.id}`);
  await page.getByTestId('ai-open').click();
  await page.getByTestId('ai-text').fill(TEXT);
  await expect(page.getByTestId('ai-privacy')).toContainText('имя ученика: 1');
  await expect(page.getByTestId('ai-privacy')).toContainText('телефон: 1');
  await expect(page.getByText('осталось 150')).toBeVisible();
  await page.getByTestId('ai-start-btn').click();

  // The draft is made in the background; the panel checks it until it is ready.
  const review = page.getByTestId('ai-review');
  await expect(review).toBeVisible({ timeout: 30_000 });
  await expect(review.getByTestId('ai-group-new')).toContainText('Новые · 2');
  await expect(review.getByTestId('ai-group-exists')).toContainText('Уже есть у ученика · 1');
  await expect(review.getByText('Только для вас')).toBeVisible();
  // Change one translation and leave «Feed» out.
  const feed = review.getByTestId('ai-card').filter({ has: page.locator('input[value="Feed"]') });
  await feed.getByRole('checkbox').uncheck();
  await review.getByTestId('ai-card').filter({ has: page.locator('input[value="Look after"]') }).getByLabel('Перевод').fill('доглядати за');
  await review.getByTestId('ai-apply').click();
  await expect(page.getByText('Добавлено в урок: 1 карточек')).toBeVisible();

  const words = page.getByTestId('lesson-words');
  await expect(words).toContainText('Look after');
  await expect(words).toContainText('доглядати за');
  await expect(words).not.toContainText('Feed');
  await expect(page.getByTestId('lesson-save')).toHaveText('Сохранено');
  await expect(page.getByTestId('lesson-publish')).toBeEnabled();

  // One AI lesson used; a second draft for the same lesson needs a «yes» for one more.
  const plan = (await (await page.request.get('/api/v1/teacher/plan')).json()) as { ai: { used: number } };
  expect(plan.ai.used).toBe(1);
  await page.getByTestId('ai-open').click();
  await page.getByRole('button', { name: 'Новый черновик' }).click();
  await page.getByTestId('ai-text').fill(TEXT);
  await expect(page.getByTestId('ai-start-btn')).toBeDisabled();
  await page.getByTestId('ai-again').check();
  await expect(page.getByTestId('ai-start-btn')).toBeEnabled();
});
