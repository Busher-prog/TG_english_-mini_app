import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

/**
 * Stage T6 end to end on a real PostgreSQL: the teacher sets a per-lesson tariff paid by a parent,
 * two held lessons are charged, a partial payment leaves 60, «Напомнить» offers the text while the
 * parent has no Telegram, the parent link is made, and «Скрыть суммы» hides every amount.
 */
const SECRET = process.env.LUMI_TEST_AUTH_SECRET;
test.skip(!SECRET || !process.env.DATABASE_URL, 'Payments e2e needs a database and the test sign-in');
test.use({ viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false, timezoneId: 'Europe/Kyiv' });

test('tariff → charged lessons → partial payment → reminder text → parent link → hide amounts', async ({ page, context }) => {
  test.setTimeout(90_000);
  const id = randomUUID();
  await context.addCookies([{ name: 'lumi_test_teacher', value: `${id}|p-${id.slice(0, 8)}@example.test|${SECRET}`, domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax', expires: -1 }]);
  await context.addInitScript(() => localStorage.setItem('lumi:teacher:lang', 'ru'));
  const post = (url: string, data: unknown) => page.request.post(url, { headers: { 'Idempotency-Key': randomUUID() }, data });
  const student = (await (await post('/api/v1/teacher/students', { firstName: 'Оля', level: 'A2', native: 'uk', ui: 'uk', timezone: 'Europe/Kyiv', dailyLimit: 10, active: true })).json()) as { id: string };

  // Tariff through the form: a new parent pays 50 € per lesson.
  await page.goto(`/teacher/students/${student.id}?tab=payments`);
  await expect(page.getByTestId('student-billing')).toBeVisible();
  await page.getByTestId('plan-open').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByTestId('plan-payer').selectOption('new');
  await dialog.getByTestId('plan-parent').fill('Ирина');
  await dialog.getByTestId('plan-kind').selectOption('lesson');
  await dialog.getByTestId('pay-amount').fill('50');
  await dialog.getByTestId('plan-save').click();
  await expect(page.getByText('Тариф сохранён')).toBeVisible();
  await expect(page.getByTestId('payer')).toContainText('Ирина');

  // Two lessons held: two charges.
  for (const hoursAgo of [26, 3]) {
    const e = (await (await post('/api/v1/teacher/events', { startsAt: new Date(Date.now() - hoursAgo * 3_600_000).toISOString(), durationMin: 60, studentIds: [student.id] })).json()) as { id: string }[];
    const done = await page.request.put(`/api/v1/teacher/events/${e[0]!.id}/attendance`, { headers: { 'Idempotency-Key': randomUUID() }, data: { status: 'done', attendees: [] } });
    expect(done.ok()).toBe(true);
  }
  await page.reload();
  await expect(page.getByTestId('balances')).toContainText(/100\s€/);
  await expect(page.getByTestId('charges').locator('tbody tr')).toHaveCount(2);

  // Partial payment: the form offers 100, the teacher enters 40.
  await page.getByTestId('pay-open').click();
  await expect(page.getByRole('dialog').getByTestId('pay-amount')).toHaveValue('100');
  await page.getByRole('dialog').getByTestId('pay-amount').fill('40');
  await expect(page.getByTestId('pay-diff')).toContainText(/60\s€/);
  await page.getByTestId('pay-save').click();
  await expect(page.getByText('Оплата записана')).toBeVisible();
  await expect(page.getByTestId('balances')).toContainText(/60\s€/);

  // No Telegram yet: «Напомнить» gives the text to copy.
  await page.getByTestId('remind').first().click();
  await expect(page.getByTestId('remind-text')).toContainText('60 EUR');
  await page.keyboard.press('Escape');

  // Link for the parent.
  await page.getByTestId('payer-invite').click();
  await expect(page.getByTestId('payer-link')).toHaveText(/^https:\/\/t\.me\/\w+\?start=pay_[A-Za-z0-9_-]{43}$/);

  // The payments page: per currency, the row, then hidden amounts.
  await page.goto('/teacher/payments');
  await expect(page.getByTestId('totals')).toContainText('€');
  const row = page.getByTestId('bill-row').filter({ hasText: 'Оля' });
  await expect(row).toContainText('Ирина');
  await expect(row).toContainText(/60\s€/);
  await page.getByTestId('hide-money').click();
  await expect(row).not.toContainText('€');
  await expect(row).toContainText('•••');
  await expect(page.getByTestId('totals')).not.toContainText('€');
  await page.getByTestId('hide-money').click();

  // A figure filters the table, a second click clears the filter.
  await page.getByTestId('metric-claims').click();
  await expect(page.getByTestId('metric-claims')).toHaveAttribute('aria-pressed', 'true');
  await expect(row).toHaveCount(0);
  await page.getByTestId('metric-claims').click();
  await expect(row).toBeVisible();
  await page.getByTestId('metric-received').click();
  await expect(row).toBeVisible();
  await page.getByTestId('metric-received').click();

  // The row opens its details on the side: history and payment in one place.
  await row.getByTestId('row-open').click();
  await expect(page.getByTestId('bill-drawer').getByTestId('student-billing')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('bill-drawer')).toHaveCount(0);
});
