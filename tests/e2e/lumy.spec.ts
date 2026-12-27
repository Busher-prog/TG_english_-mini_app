import { randomUUID } from 'node:crypto';
import { expect, test, type BrowserContext } from '@playwright/test';

/**
 * Lumy Teacher redesign: the workspace layout belongs to one teacher and one mode, a hidden widget
 * comes back, tasks are added and reopened, the calendar keeps its state in the link, the old
 * finance link still works, and the menu folds on a phone.
 */
const SECRET = process.env.LUMI_TEST_AUTH_SECRET;
test.skip(!SECRET || !process.env.DATABASE_URL, 'Redesign e2e needs a database and the test sign-in');
test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false, timezoneId: 'Europe/Kyiv' });

async function signIn(context: BrowserContext) {
  const id = randomUUID();
  await context.addCookies([{ name: 'lumi_test_teacher', value: `${id}|l-${id.slice(0, 8)}@example.test|${SECRET}`, domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax', expires: -1 }]);
  await context.addInitScript(() => localStorage.setItem('lumi:teacher:lang', 'ru'));
}

test('workspace: hide, cancel, hide and save, mode, tasks; another teacher keeps the default', async ({ page, context, browser }) => {
  test.setTimeout(60_000);
  await signIn(context);
  await page.goto('/teacher');
  await expect(page.getByRole('heading', { name: 'Мой рабочий стол' })).toBeVisible();
  await expect(page.getByTestId('widget-finance')).toBeVisible();

  // Cancel leaves the layout as it was.
  await page.getByTestId('ws-customize').click();
  await page.getByTestId('hide-finance').click();
  await expect(page.getByTestId('widget-finance')).toHaveCount(0);
  page.once('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: 'Отмена' }).click();
  await expect(page.getByTestId('widget-finance')).toBeVisible();

  // Hide and save: it stays hidden after a reload, and it can be brought back.
  await page.getByTestId('ws-customize').click();
  await page.getByTestId('hide-finance').click();
  await page.getByTestId('ws-done').click();
  await page.reload();
  await expect(page.getByTestId('widget-tasks')).toBeVisible();
  await expect(page.getByTestId('widget-finance')).toHaveCount(0);

  // Another mode has its own layout.
  await page.getByTestId('ws-preset').selectOption('lessons');
  await expect(page.getByTestId('widget-quick')).toBeVisible();
  await page.getByTestId('ws-preset').selectOption('desk');
  await expect(page.getByTestId('widget-quick')).toHaveCount(0);

  // Another teacher sees the default.
  const other = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await signIn(other);
  const p2 = await other.newPage();
  await p2.goto('/teacher');
  await expect(p2.getByTestId('widget-finance')).toBeVisible();
  await other.close();

  await page.getByTestId('ws-customize').click();
  await page.getByTestId('show-finance').click();
  await page.getByTestId('ws-done').click();
  await expect(page.getByTestId('widget-finance')).toBeVisible();

  // Tasks: add, done, reopen; the text survives a reload.
  await page.getByTestId('task-input').fill('Подготовить мини-тест');
  await page.getByTestId('task-input').press('Enter');
  const task = page.getByTestId('tasks').getByText('Подготовить мини-тест');
  await expect(task).toBeVisible();
  await page.getByRole('checkbox', { name: 'Выполнено: Подготовить мини-тест' }).click();
  await expect(page.getByRole('checkbox', { name: 'Вернуть в работу: Подготовить мини-тест' })).toBeChecked();
  await page.reload();
  await expect(page.getByRole('checkbox', { name: /Подготовить мини-тест/ })).toBeChecked();
  await page.getByRole('checkbox', { name: 'Вернуть в работу: Подготовить мини-тест' }).click();
  await expect(page.getByRole('checkbox', { name: 'Выполнено: Подготовить мини-тест' })).not.toBeChecked();
});

test('calendar keeps the day and mode in the link; a free slot opens the form; old links lead to new places', async ({ page, context }) => {
  await signIn(context);
  await page.goto('/teacher/calendar?view=day&date=2030-05-15');
  await expect(page.getByTestId('cal-range')).toContainText('15');
  await page.getByRole('tab', { name: 'Неделя' }).click();
  await expect(page).toHaveURL(/view=week/);
  await expect(page).toHaveURL(/date=2030-05-15/);
  await page.getByRole('button', { name: /Новый урок: .*10:00/ }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('dialog').getByLabel('Время')).toHaveValue('10:00');
  await page.keyboard.press('Escape');

  await page.goto('/teacher/finance?x=1');
  await expect(page).toHaveURL(/\/teacher\/payments\?x=1/);
  await expect(page.getByTestId('reminder-strip')).toBeVisible();
  await page.goto('/teacher/materials');
  await expect(page).toHaveURL(/\/teacher\/lessons/);
});

test('phone: the menu folds, the calendar opens on a day, no sideways scroll', async ({ page, context }) => {
  await signIn(context);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/teacher/calendar');
  await expect(page.getByRole('tab', { name: 'День' })).toHaveAttribute('aria-selected', 'true');
  for (const path of ['/teacher', '/teacher/calendar', '/teacher/payments']) {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  }
  await page.getByRole('button', { name: 'Главное меню' }).click();
  await page.getByRole('link', { name: 'Календарь' }).last().click();
  await expect(page).toHaveURL(/\/teacher\/calendar/);
});
