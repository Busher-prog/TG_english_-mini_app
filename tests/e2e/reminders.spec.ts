import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

/**
 * Stage T7 end to end on a real PostgreSQL: the reminder scenario with its preview (unlinked payer:
 * copy the text), turning it on, the test to oneself, the journal; CSV import from Notion with
 * preview, commit and a repeat that adds nothing; CSV export.
 */
const SECRET = process.env.LUMI_TEST_AUTH_SECRET;
test.skip(!SECRET || !process.env.DATABASE_URL, 'Reminders e2e needs a database and the test sign-in');
test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false, timezoneId: 'Europe/Kyiv' });

test('scenario preview → turn on → test to oneself; CSV import twice; export', async ({ page, context }) => {
  test.setTimeout(90_000);
  const id = randomUUID();
  await context.addCookies([{ name: 'lumi_test_teacher', value: `${id}|r-${id.slice(0, 8)}@example.test|${SECRET}`, domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax', expires: -1 }]);
  await context.addInitScript(() => localStorage.setItem('lumi:teacher:lang', 'ru'));
  const post = (url: string, data: unknown) => page.request.post(url, { headers: { 'Idempotency-Key': randomUUID() }, data });
  const student = (await (await post('/api/v1/teacher/students', { firstName: 'Нина', level: 'A2', native: 'uk', ui: 'uk', timezone: 'Europe/Kyiv', dailyLimit: 10, active: true })).json()) as { id: string };
  const payer = (await (await post('/api/v1/teacher/payers', { kind: 'parent', name: 'Галина', timezone: 'Europe/Kyiv' })).json()) as { id: string };
  const plan = await page.request.put(`/api/v1/teacher/students/${student.id}/plan`, {
    headers: { 'Idempotency-Key': randomUUID() },
    data: { payerId: payer.id, kind: 'lesson', currency: 'EUR', priceMinor: 5000, dueDays: 2, missed: 'free', startsOn: '2026-01-01' },
  });
  expect(plan.ok()).toBe(true);
  const due = new Date(Date.now() + 5 * 86_400_000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' });
  expect((await post('/api/v1/teacher/charges', { studentId: student.id, kind: 'manual', currency: 'EUR', amountMinor: 5000, title: 'Март', dueOn: due })).ok()).toBe(true);

  // The scenario: preview before turning on; the parent has no Telegram yet.
  await page.goto('/teacher/payments');
  await page.getByTestId('to-reminders').click();
  const items = page.getByTestId('rem-preview').getByTestId('rem-item');
  await expect(items).toHaveCount(3);
  await expect(items.first()).toContainText('Галина');
  await expect(items.first()).toContainText('нет Telegram');
  await expect(page.getByText('так будет, если их включить')).toBeVisible();
  await page.getByTestId('rem-offsets').fill('-2, 0');
  await expect(items).toHaveCount(2);
  await page.getByTestId('rem-enabled').check();
  await page.getByTestId('rem-save').click();
  await expect(page.getByText('Напоминания включены')).toBeVisible();
  // The teacher has no Telegram in this test: the cabinet says so.
  await page.getByTestId('rem-test').click();
  await expect(page.getByText('Подключите свой Telegram')).toBeVisible();
  await expect(page.getByText('Сообщений плательщикам ещё не было')).toBeVisible();

  // CSV import from Notion.
  const csv = ['Имя;Группа;Валюта;Тариф;Цена;Долг;Срок оплаты', 'Ева Мороз;Вторник;EUR;за занятие;45;90;01.02.2027', 'Лука;;USD;месяц;120;;', 'Ева Мороз;Вторник;EUR;за занятие;45;90;01.02.2027', 'Кай;;PLN;;;;'].join('\n');
  await page.goto('/teacher/payments/import');
  await page.getByTestId('imp-csv').fill(csv);
  await page.getByTestId('imp-check').click();
  await expect(page.getByTestId('imp-counts')).toContainText('Новый: 2');
  await expect(page.getByTestId('imp-counts')).toContainText('Дубликат: 1');
  await expect(page.getByTestId('imp-counts')).toContainText('Ошибка: 1');
  await expect(page.getByTestId('imp-map-name')).toHaveValue('0');
  await page.getByTestId('imp-commit').click();
  await expect(page.getByTestId('imp-report')).toContainText('Новых учеников: 2');
  // Again: nothing new.
  await page.goto('/teacher/payments/import');
  await page.getByTestId('imp-csv').fill(csv);
  await page.getByTestId('imp-check').click();
  await expect(page.getByTestId('imp-counts')).toContainText('Уже импортирован: 3');
  await expect(page.getByTestId('imp-commit')).toBeDisabled();

  // Payments: the imported debt is there; export downloads a file.
  await page.goto('/teacher/payments');
  await expect(page.getByTestId('bill-row').filter({ hasText: 'Ева' })).toContainText(/90\s€/);
  await page.getByTestId('export').click();
  const download = page.waitForEvent('download');
  await page.getByTestId('export-payments').click();
  expect((await download).suggestedFilename()).toMatch(/^lumi-payments-\d{4}-\d{2}-\d{2}\.csv$/);
});
