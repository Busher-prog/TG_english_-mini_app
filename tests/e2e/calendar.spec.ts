import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

/**
 * Stage T5 end to end on a real PostgreSQL: the teacher plans a weekly lesson for a student, sees
 * it in the week view, moves it (it keeps its id), confirms a past lesson with attendance and sees
 * «Перед уроком» and the next lesson in the student's profile.
 */
const SECRET = process.env.LUMI_TEST_AUTH_SECRET;
test.skip(!SECRET || !process.env.DATABASE_URL, 'Calendar e2e needs a database and the test sign-in');
test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false, timezoneId: 'Europe/Kyiv' });

test('weekly lesson → week view → move → confirm a past lesson → «Перед уроком»', async ({ page, context }) => {
  test.setTimeout(90_000);
  const id = randomUUID();
  await context.addCookies([{ name: 'lumi_test_teacher', value: `${id}|c-${id.slice(0, 8)}@example.test|${SECRET}`, domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax', expires: -1 }]);
  await context.addInitScript(() => localStorage.setItem('lumi:teacher:lang', 'ru'));
  const created = await page.request.post('/api/v1/teacher/students', {
    headers: { 'Idempotency-Key': randomUUID() },
    data: { firstName: 'Тарас', level: 'A2', native: 'uk', ui: 'uk', timezone: 'Europe/Kyiv', dailyLimit: 10, active: true },
  });
  const student = (await created.json()) as { id: string };

  // A short lesson that ended a few minutes ago and nobody confirmed yet (still today, for the overview).
  const past = new Date(Date.now() - 20 * 60_000);
  const made = await page.request.post('/api/v1/teacher/events', {
    headers: { 'Idempotency-Key': randomUUID() },
    data: { startsAt: past.toISOString(), durationMin: 15, studentIds: [student.id], title: 'Past lesson' },
  });
  expect(made.ok()).toBe(true);

  // Plan a weekly lesson through the form, 8 lessons.
  await page.goto('/teacher/calendar');
  await expect(page.getByTestId('to-confirm')).toContainText('Past lesson');
  await page.getByTestId('primary-action').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Тарас' }).click();
  await dialog.getByTestId('event-repeat').selectOption('weekly');
  await dialog.getByRole('combobox', { name: 'Окончание' }).selectOption('count');
  await dialog.getByRole('spinbutton', { name: 'Число занятий' }).fill('8');
  await dialog.getByTestId('event-save').click();
  await expect(page.getByText('Добавлено занятий: 8')).toBeVisible();
  await expect(page.getByTestId('cal-grid').getByTestId('event').filter({ hasText: 'Тарас' }).first()).toBeVisible();

  // List view shows the series.
  await page.getByRole('tab', { name: 'Список' }).click();
  await expect(page.getByTestId('cal-list').getByTestId('event').filter({ hasText: 'Тарас' })).not.toHaveCount(0);

  // Move the first lesson one day later: same id, «Перенесено».
  const before = await page.request.get(`/api/v1/teacher/events?from=${new Date().toISOString()}&to=${new Date(Date.now() + 40 * 86_400_000).toISOString()}&studentId=${student.id}`);
  const lessons = (await before.json()) as { id: string; startsAt: string; title: string }[];
  const first = lessons.find((e) => e.title === 'Тарас')!;
  await page.getByTestId('cal-list').getByTestId('event').filter({ hasText: 'Тарас' }).filter({ hasNotText: 'Past lesson' }).first().click();
  await page.getByTestId('event-move').click();
  const next = new Date(new Date(first.startsAt).getTime() + 86_400_000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' });
  await page.getByTestId('move-date').fill(next);
  await page.getByTestId('move-save').click();
  await expect(page.getByText('Занятие перенесено')).toBeVisible();
  const moved = (await (await page.request.get(`/api/v1/teacher/events/${first.id}`)).json()) as { id: string; movedFrom?: string };
  expect(moved.movedFrom).toBe(first.startsAt);

  // Confirm the past lesson: «Проведено», student present.
  await page.getByTestId('to-confirm').locator('summary').click();
  await page.getByTestId('to-confirm').getByRole('button', { name: /Past lesson/ }).click();
  await expect(page.getByTestId('event-attendees')).toContainText('Тарас');
  await page.getByTestId('event-done').click();
  await expect(page.getByText('Отмечено: проведено')).toBeVisible();
  await expect(page.getByTestId('to-confirm')).toHaveCount(0);

  // Profile: next lesson in the header, «Перед уроком» tab.
  await page.goto(`/teacher/students/${student.id}?tab=brief`);
  await expect(page.getByTestId('next-lesson')).toBeVisible();
  await expect(page.getByTestId('brief')).toContainText('С прошлого занятия');
  await page.getByTestId('brief-review').click();
  await expect(page.getByRole('heading', { name: 'Новое задание' })).toBeVisible();

  // The workspace lists today's lessons.
  await page.goto('/teacher');
  await expect(page.getByTestId('widget-schedule')).toContainText('Тарас');
});
