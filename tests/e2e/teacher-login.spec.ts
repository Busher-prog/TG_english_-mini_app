import { expect, test } from '@playwright/test';

/**
 * Teacher sign-up with Telegram end to end: the login page opens the bot, the bot's confirmation
 * (sent here as webhook updates) opens the cabinet in the same browser, sign-out ends the session.
 */
const HOOK_SECRET = process.env.TELEGRAM_WEBHOOK_SECRET;
test.skip(!process.env.DATABASE_URL || !process.env.TELEGRAM_BOT_TOKEN || !HOOK_SECRET || !process.env.BOT_USERNAME, 'Telegram sign-in e2e needs the bot server environment');
test.use({ viewport: { width: 1280, height: 860 }, isMobile: false, hasTouch: false });

test('«Войти через Telegram» → confirm in the bot → the new cabinet opens → sign out', async ({ page, context }) => {
  const tgId = 800_000_000 + Math.floor(Math.random() * 99_999);
  let updateId = Date.now() + 7_000_000;
  const webhook = (body: Record<string, unknown>) =>
    page.request.post('/api/telegram/webhook', { data: { update_id: updateId++, ...body }, headers: { 'X-Telegram-Bot-Api-Secret-Token': HOOK_SECRET! } });
  await context.route('https://t.me/**', (r) => r.fulfill({ body: 'telegram' }));
  await context.addInitScript(() => localStorage.setItem('lumi:teacher:lang', 'ru'));

  await page.goto('/teacher/login');
  const started = page.waitForResponse((r) => r.url().endsWith('/api/auth/teacher/telegram') && r.request().method() === 'POST');
  await page.getByTestId('tg-login').click();
  const { url } = (await (await started).json()) as { url: string };
  expect(url).toMatch(new RegExp(`^https://t\\.me/${process.env.BOT_USERNAME}\\?start=tlg_[A-Za-z0-9_-]{43}$`));
  await expect(page.getByTestId('tg-waiting')).toBeVisible();
  // A plain link opens Telegram in a new tab, so this page keeps waiting.
  await expect(page.getByTestId('tg-open')).toHaveAttribute('href', url);
  const tab = context.waitForEvent('page');
  await page.getByTestId('tg-open').click();
  await (await tab).close();

  const token = url.split('start=tlg_')[1]!;
  const from = { id: tgId, first_name: 'Ирина', username: 'irina_e2e', language_code: 'ru' };
  expect((await webhook({ message: { message_id: 1, from, chat: { id: tgId, type: 'private' }, text: `/start tlg_${token}` } })).ok()).toBe(true);
  // Not signed in until the button in the bot is pressed.
  await page.waitForTimeout(2500);
  await expect(page).toHaveURL(/\/teacher\/login/);
  expect((await webhook({ callback_query: { id: `cb${tgId}`, from, data: `tl:${token}`, message: { message_id: 2, chat: { id: tgId, type: 'private' } } } })).ok()).toBe(true);

  await expect(page).toHaveURL(/\/teacher$/, { timeout: 10_000 });
  const plan = await page.request.get('/api/v1/teacher/plan');
  expect(plan.ok()).toBe(true);
  expect(((await plan.json()) as { plan: string }).plan).toBe('pro');

  await page.goto('/teacher/settings');
  await expect(page.getByText('Вход через Telegram')).toBeVisible();
  await page.getByRole('button', { name: 'Выйти' }).click();
  await expect(page).toHaveURL(/\/teacher\/login/);
  // Signed out: 401 (503 here, where e-mail sign-in is not set up and nothing else can sign in).
  expect([401, 503]).toContain((await page.request.get('/api/v1/teacher/plan')).status());
});
