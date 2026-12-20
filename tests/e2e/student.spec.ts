import { expect, test, type Page } from '@playwright/test';

/** Each test gets a fresh browser context, i.e. fresh demo data in localStorage. */
test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  (page as Page & { errors?: string[] }).errors = errors;
  // The Telegram SDK is not reachable from CI sandboxes; the app must work without it.
  await page.route('https://telegram.org/**', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: '' }));
});

test.afterEach(async ({ page }) => {
  expect((page as Page & { errors?: string[] }).errors ?? []).toEqual([]);
});

async function finishCards(page: Page) {
  for (let i = 0; i < 60; i++) {
    if (await page.getByTestId('results').isVisible()) return;
    await page.getByTestId('card-front').click({ force: true });
    await page.getByTestId('rate-good').click();
    await expect(page.getByTestId('rate-good')).toBeHidden({ timeout: 5000 }).catch(() => {});
  }
}

test('home shows the demo student and today’s plan', async ({ page }) => {
  await page.goto('/learn/home');
  await expect(page.getByText('Hey, Maksym!')).toBeVisible();
  await expect(page.getByTestId('streak')).toHaveText(/7-day streak/);
  await expect(page.getByTestId('lumi-image')).toHaveAttribute('data-scene', /^(morning|library|flashcards|writing|lake|sleeping)$/);
  await expect(page.getByRole('button', { name: 'Start practice' })).toBeVisible();
});

// Mid-afternoon, so several scenes are available whatever time the suite runs.
const AFTERNOON = new Date(2026, 11, 14, 14, 0);

test('Lumi hero card: one picture per launch, tapping Lumi does not start practice', async ({ page, context }) => {
  await page.clock.setFixedTime(AFTERNOON);
  const requested: string[] = [];
  page.on('request', (r) => r.url().includes('/lumi/') && requested.push(r.url()));
  await page.goto('/learn/home');
  const image = page.getByTestId('lumi-image');
  await expect(image).toHaveJSProperty('complete', true);
  const scene = await image.getAttribute('data-scene');
  // Only the chosen scene is downloaded.
  expect(requested).toEqual([expect.stringContaining(`/lumi/${scene}.webp`)]);

  await image.click();
  await expect(page).toHaveURL(/\/learn\/home$/);

  // Back to Home from another section: same picture.
  await page.getByRole('link', { name: 'Dictionary' }).first().click();
  await expect(page).toHaveURL(/\/learn\/words/);
  await page.getByRole('link', { name: 'Home' }).first().click();
  await expect(page.getByTestId('lumi-image')).toHaveAttribute('data-scene', scene!);

  // Reopened soon after: same picture.
  await page.reload();
  await expect(page.getByTestId('lumi-image')).toHaveAttribute('data-scene', scene!);

  // Reopened after a long absence: a different scene.
  await page.close();
  const later = await context.newPage();
  await later.route('https://telegram.org/**', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: '' }));
  await later.clock.setFixedTime(AFTERNOON.getTime() + 11 * 60_000);
  await later.goto('/learn/home');
  await expect(later.getByTestId('lumi-image')).toHaveAttribute('data-scene', /.+/);
  expect(await later.getByTestId('lumi-image').getAttribute('data-scene')).not.toBe(scene);
});

for (const width of [320, 375, 430]) {
  test(`Lumi hero card is square and fits at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/learn/home');
    await expect(page.getByTestId('lumi-image')).toHaveJSProperty('complete', true);
    await page.waitForTimeout(500); // entrance animation
    const { card, button } = await page.evaluate(() => {
      const box = (sel: string) => document.querySelector(sel)!.getBoundingClientRect().toJSON() as DOMRect;
      return { card: box('[data-testid=lumi-card]'), button: box('[data-testid=lumi-card] button') };
    });
    expect(Math.abs(card.width - card.height)).toBeLessThan(1);
    expect(card.x).toBeGreaterThanOrEqual(0);
    expect(card.x + card.width).toBeLessThanOrEqual(width);
    expect(button.height).toBeCloseTo(52, 0);
    expect(button.x - card.x).toBeCloseTo(16, 0);
    expect(card.x + card.width - (button.x + button.width)).toBeCloseTo(16, 0);
    expect(card.y + card.height - (button.y + button.height)).toBeCloseTo(16, 0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}

test('daily practice → results → streak grows → state survives reload', async ({ page }) => {
  await page.goto('/learn/home');
  await page.getByRole('button', { name: /Start/ }).click();
  await expect(page).toHaveURL(/\/learn\/practice\/.+mode=cards/);
  await finishCards(page);
  await expect(page.getByTestId('results')).toContainText('21 words reviewed');
  await expect(page.getByTestId('result-streak')).toContainText('8-day streak');
  await page.getByRole('button', { name: 'Back to home' }).click();
  // Nothing left for today: the same button opens the practice menu.
  await expect(page.getByRole('link', { name: 'Start practice' })).toHaveAttribute('href', '/learn/practice');
  await page.reload();
  await expect(page.getByTestId('streak')).toHaveText(/8-day streak/);
  await expect(page.getByRole('link', { name: 'Start practice' })).toHaveAttribute('href', '/learn/practice');
});

test('exit sheet leaves the practice and progress is kept', async ({ page }) => {
  await page.goto('/learn/practice');
  await page.getByTestId('scope-daily').click();
  await page.getByTestId('card-front').click();
  await page.getByTestId('rate-easy').click();
  await expect(page.getByTestId('left')).toHaveText('20 left');
  await page.getByRole('button', { name: 'Exit' }).click();
  await page.getByRole('button', { name: 'Save and exit' }).click();
  await expect(page).toHaveURL(/\/learn\/home/);
  // The rated card is saved: the daily session resumes with 20 cards.
  await page.getByRole('button', { name: 'Start practice' }).click();
  await expect(page.getByTestId('left')).toHaveText('20 left');
});

test('multiple choice, writing and match tests work', async ({ page }) => {
  await page.goto('/learn/practice');
  await page.getByTestId('test-choice').click();
  await page.getByTestId('option').first().click();
  await expect(page.getByTestId('feedback')).toBeVisible();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByTestId('left')).toHaveText('9 left');

  await page.goto('/learn/practice');
  await page.getByTestId('test-writing').click();
  await page.getByTestId('writing-input').fill('zzz');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('feedback')).toContainText('Not quite');

  await page.goto('/learn/practice');
  await page.getByTestId('test-match').click();
  for (let i = 0; i < 10; i++) {
    await page.getByTestId('option').first().click();
    if (i % 5 < 4) await expect(page.getByText('Matched pairs')).toBeVisible();
    if (await page.getByTestId('results').isVisible({ timeout: 1500 }).catch(() => false)) break;
  }
  await expect(page.getByTestId('results')).toBeVisible();
});

test('dictionary: no self-added words; favourite a teacher word and find it', async ({ page }) => {
  await page.goto('/learn/words');
  // Spec (Lumi Teacher): only the teacher adds words.
  await expect(page.getByRole('link', { name: /add word/i })).toHaveCount(0);
  const first = page.locator('a[href^="/learn/words/"]').first();
  await first.click();
  await expect(page).toHaveURL(/\/learn\/words\/[0-9a-f-]+$/);
  const heading = page.getByRole('heading', { level: 1 }).filter({ hasText: /\S/ }).first();
  await expect(heading).toBeVisible();
  const term = (await heading.textContent())?.trim() ?? '';
  expect(term).not.toBe('');
  const star = page.locator('button[aria-pressed]');
  await star.click();
  await expect(star).toHaveAttribute('aria-pressed', 'true');
  await page.goto('/learn/words');
  await page.getByRole('tab', { name: 'Favorites' }).click();
  await expect(page.getByText(term, { exact: true }).first()).toBeVisible();
  await page.goto('/learn/words/new');
  await expect(page.getByRole('button', { name: 'Save to dictionary' })).toHaveCount(0);
});

test('lesson page: practise the lesson’s words', async ({ page }) => {
  await page.goto('/learn/lessons');
  await expect(page.getByTestId('lesson-card')).toHaveCount(5);
  await page.getByTestId('lesson-card').first().click();
  await expect(page.getByText('Lesson Summary')).toBeVisible();
  await page.getByTestId('practice-lesson').click();
  await expect(page).toHaveURL(/\/learn\/practice\//);
  await expect(page.getByTestId('left')).toHaveText('10 left');
});

test('homework: submit, teacher returns, resubmit, teacher accepts', async ({ page }) => {
  await page.goto('/learn/homework');
  await page.getByTestId('homework-card').first().click();
  await page.getByTestId('hw-text').fill('I have already finished my homework.');
  await page.getByTestId('file-input').setInputFiles({ name: 'answer.png', mimeType: 'image/png', buffer: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]) });
  await expect(page.getByText('answer.png')).toBeVisible();
  await page.getByTestId('hw-submit').click();
  await expect(page.getByText('Waiting for review')).toBeVisible();
  const url = page.url();

  await page.goto('/learn/settings');
  await page.getByTestId('demo-return').click();
  await page.goto(url);
  await expect(page.getByTestId('hw-submit')).toHaveText(/Send corrected work/);
  await page.getByTestId('hw-text').fill('Fixed version.');
  await page.getByTestId('hw-submit').click();
  await expect(page.getByText('Attempt 2')).toBeVisible();

  await page.goto('/learn/settings');
  await page.getByTestId('demo-check').click();
  await page.goto('/learn/homework?tab=checked');
  await expect(page.getByTestId('homework-card')).toHaveCount(2);
});

test('ask teacher: new question, teacher answers, follow-up', async ({ page }) => {
  await page.goto('/learn/questions/new');
  await page.getByRole('button', { name: 'Grammar' }).click();
  await page.getByLabel('Type your question…').fill('When do I use “yet”?');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page).toHaveURL(/\/learn\/questions\/[^n]/);
  await expect(page.getByTestId('messages')).toContainText('When do I use');
  await expect(page.getByText('Waiting for an answer')).toBeVisible();
  const url = page.url();
  await page.goto('/learn/settings');
  await page.getByTestId('demo-reply').click();
  await page.goto(url);
  await expect(page.getByText('Answered')).toBeVisible();
  await page.getByTestId('reply-input').fill('Thank you!');
  await page.getByTestId('reply-send').click();
  await expect(page.getByTestId('messages')).toContainText('Thank you!');
});

test('settings: language and theme persist', async ({ page }) => {
  await page.goto('/learn/settings');
  await page.getByTestId('lang-uk').click();
  await expect(page.getByRole('heading', { name: 'Профіль' })).toBeVisible();
  await page.getByRole('tab', { name: 'Темна' }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Профіль' })).toBeVisible();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await page.goto('/learn/home');
  await expect(page.getByText('Привіт, Maksym!')).toBeVisible();
});

test('progress page renders stats and charts', async ({ page }) => {
  await page.goto('/learn/progress');
  await expect(page.getByTestId('tile-total')).toContainText('50');
  await expect(page.getByTestId('chart-reviewed').locator('svg')).toBeVisible();
  await expect(page.getByTestId('calendar')).toBeVisible();
  await page.getByRole('tab', { name: '30 days' }).click();
  await expect(page.getByTestId('chart-growth').locator('svg')).toBeVisible();
});
