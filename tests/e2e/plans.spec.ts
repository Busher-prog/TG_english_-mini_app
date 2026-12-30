import { randomUUID } from 'node:crypto';
import { expect, test, type BrowserContext } from '@playwright/test';

/**
 * Stage T8a end to end: the owner assigns Free, the teacher hits the active-student limit, sees what
 * the next plan gives and asks for it, the owner switches the plan by hand and the request closes.
 * The owner page is invisible to other teachers. No payment and no AI request happen here.
 */
const SECRET = process.env.LUMI_TEST_AUTH_SECRET;
const OWNER = (process.env.OWNER_EMAILS ?? '').split(',')[0]?.trim();
test.skip(!SECRET || !process.env.DATABASE_URL || !OWNER, 'Plans e2e needs a database, the test sign-in and OWNER_EMAILS');
test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false, timezoneId: 'Europe/Kyiv' });

async function signIn(context: BrowserContext, email?: string) {
  const id = randomUUID();
  const mail = email ?? `p-${id.slice(0, 8)}@example.test`;
  await context.addCookies([{ name: 'lumi_test_teacher', value: `${id}|${mail}|${SECRET}`, domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax', expires: -1 }]);
  await context.addInitScript(() => localStorage.setItem('lumi:teacher:lang', 'ru'));
  return mail;
}

test('free limit → «хочу тариф» → the owner assigns it; the owner page stays hidden from teachers', async ({ page, context, browser }) => {
  test.setTimeout(90_000);
  const mail = await signIn(context);
  await page.goto('/teacher');
  await expect(page.getByTestId('widget-ai')).toBeVisible();
  // A teacher is not the owner: no menu item, and the owner API does not exist for them.
  await page.getByRole('button', { name: 'Аккаунт и настройки' }).click();
  await expect(page.getByTestId('owner-link')).toHaveCount(0);
  expect((await page.request.get('/api/v1/owner/overview')).status()).toBe(404);

  // The owner puts this teacher on Free.
  const ownerCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'Europe/Kyiv' });
  await signIn(ownerCtx, OWNER);
  const owner = await ownerCtx.newPage();
  await owner.goto('/teacher/owner');
  await expect(owner.getByRole('heading', { name: 'Управление платформой' })).toBeVisible();
  await expect(owner.getByTestId('owner-budget-day')).toContainText('€');
  const row = owner.getByTestId('owner-teacher').filter({ hasText: mail });
  await row.getByTestId('owner-teacher-plan').selectOption('free');
  await expect(owner.getByText('Сохранено').first()).toBeVisible();

  // Five students fit; the sixth opens the nudge with the plans above.
  for (const n of ['А', 'Б', 'В', 'Г', 'Д']) {
    const r = await page.request.post('/api/v1/teacher/students', { headers: { 'Idempotency-Key': randomUUID() }, data: { firstName: n, level: 'A1', native: 'uk', ui: 'uk', timezone: 'Europe/Kyiv', dailyLimit: 10, active: true } });
    expect(r.ok()).toBe(true);
  }
  await page.goto('/teacher/students/new');
  await page.getByLabel('Имя *').fill('Шестой');
  await page.getByLabel('Уровень *').selectOption('A2');
  await page.getByRole('button', { name: 'Добавить ученика' }).click();
  const nudge = page.getByTestId('upgrade-dialog');
  await expect(nudge).toBeVisible();
  await expect(nudge.getByTestId('plan-students')).toContainText('5 из 5');
  await expect(nudge.getByTestId('plan-free')).toContainText('Ваш тариф');
  await nudge.getByTestId('plan-want-essential').click();
  await expect(nudge.getByTestId('plan-essential').getByTestId('plan-requested')).toBeVisible();
  await page.keyboard.press('Escape');

  // The owner sees the request and assigns Essential: the request is closed.
  await owner.reload();
  await expect(owner.getByTestId('owner-requests')).toContainText(mail);
  await expect(owner.getByTestId('owner-teacher').filter({ hasText: mail })).toContainText('Хочет: Lumi Essential');
  await owner.getByTestId('owner-teacher').filter({ hasText: mail }).getByTestId('owner-teacher-plan').selectOption('essential');
  await expect(owner.getByText('Сохранено').first()).toBeVisible();
  await owner.reload();
  await expect(owner.getByTestId('owner-requests')).toContainText('Тариф назначен');

  // The teacher now has room: the plan panel says so, and the sixth student is added.
  await page.goto('/teacher/settings#plan');
  await expect(page.getByTestId('plan-essential')).toContainText('Ваш тариф');
  await expect(page.getByTestId('plan-students')).toContainText('5 из 10');
  await page.goto('/teacher/students/new');
  await page.getByLabel('Имя *').fill('Шестой');
  await page.getByLabel('Уровень *').selectOption('A2');
  await page.getByRole('button', { name: 'Добавить ученика' }).click();
  await expect(page).toHaveURL(/\/teacher\/students\/[0-9a-f-]{36}$/);
  await ownerCtx.close();
});
