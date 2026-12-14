import { devices, expect, test, type Page } from '@playwright/test';

/** The teacher panel is desktop-first. Each test starts from fresh demo data (new context). */
test.use({ ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } });

test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  (page as Page & { errors?: string[] }).errors = errors;
  await page.route('https://telegram.org/**', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: '' }));
});

test.afterEach(async ({ page }) => {
  expect((page as Page & { errors?: string[] }).errors ?? []).toEqual([]);
});

test('dashboard lists students and opens a profile in one click', async ({ page }) => {
  await page.goto('/admin');
  const table = page.getByTestId('dashboard-table');
  await expect(table.getByRole('row')).toHaveCount(5);
  await expect(table).toContainText('Maksym Kovalenko');
  await expect(table.getByRole('row', { name: /Ivan Sokolov/ })).toContainText('Overdue');
  await table.getByRole('row', { name: /Anna Shevchenko/ }).getByRole('cell').nth(2).click();
  await expect(page).toHaveURL(/\/admin\/students\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { name: /Anna Shevchenko/ })).toBeVisible();
});

test('create a student, invite, join via the bot (demo), private notes stay private', async ({ page }) => {
  await page.goto('/admin/students/new');
  await page.getByLabel('First name').fill('Olha');
  await page.getByLabel('Last name').fill('Melnyk');
  await page.getByLabel('Age', { exact: true }).fill('10');
  await page.getByLabel('Teacher notes').fill('Loves horses');
  await page.getByTestId('student-submit').click();
  await expect(page).toHaveURL(/tab=settings/);
  await page.getByTestId('make-invite').click();
  await expect(page.getByTestId('invite-url')).toHaveValue(/^https:\/\/t\.me\/\w+\?start=[\w-]{43}$/);
  await page.getByTestId('accept-invite').click();
  await expect(page.getByText(/Connected to Telegram/)).toBeVisible();
  await page.getByRole('tab', { name: 'Private Notes' }).click();
  await expect(page.getByTestId('notes')).toHaveValue('Loves horses');

  // Open the student app as Olha: her own empty space, no teacher notes anywhere.
  await page.getByRole('tab', { name: 'Settings' }).click();
  await page.getByTestId('open-as').click();
  await expect(page.getByText(/now opens as Olha/)).toBeVisible();
  await page.goto('/learn/home');
  await expect(page.getByText('Olha')).toBeVisible();
  await expect(page.locator('body')).not.toContainText('Loves horses');
});

test('AI lesson → edit → publish → the student sees it with words and homework', async ({ page }) => {
  await page.goto('/admin/ai');
  await page.getByTestId('pick-Maksym').click();
  await page.getByTestId('ai-notes').fill('Тема: Animals\nНові слова: brave, curious\nДЗ: Write 5 sentences about your pet.');
  await page.getByTestId('ai-generate').click();
  await expect(page).toHaveURL(/lessons\/new\?from=ai/);
  await expect(page.getByTestId('lesson-title')).toHaveValue('Animals');
  await expect(page.getByLabel('Translation 1', { exact: true })).toHaveValue('хоробрий');
  await expect(page.getByTestId('hw-description')).toHaveValue('Write 5 sentences about your pet.');

  // Drafts are invisible to the student.
  await page.getByTestId('save-draft').click();
  await expect(page).toHaveURL(/\/admin\/lessons\/[0-9a-f-]{36}$/);
  await page.getByTestId('lesson-title').fill('Brave Animals');
  await page.getByTestId('preview').click();
  await expect(page.getByTestId('student-preview')).toContainText('Brave Animals');
  await page.keyboard.press('Escape');
  await page.getByTestId('publish').click();
  await expect(page.getByText('Published, students see this version')).toBeVisible();

  await page.goto('/learn/lessons');
  await page.getByTestId('lesson-card').filter({ hasText: 'Brave Animals' }).click();
  await expect(page.getByText('curious')).toBeVisible();
  await page.goto('/learn/homework');
  await expect(page.getByTestId('homework-card').filter({ hasText: 'Write 5 sentences' })).toBeVisible();
});

test('review homework and answer a question; the student sees both', async ({ page }) => {
  await page.goto('/admin/homework');
  await page.getByTestId('review-comment').fill('Great list! Watch “for two years” with Present Perfect Continuous.');
  await page.getByTestId('review-grade').fill('9/12');
  await page.getByTestId('review-accept').click();
  await expect(page.getByText('Nothing to review')).toBeVisible();

  await page.goto('/admin/messages');
  await page.getByTestId('thread-item').filter({ hasText: 'Anna' }).click();
  await page.getByTestId('teacher-reply').fill('Better: I have been learning the guitar for two years.');
  await page.getByTestId('teacher-send').click();
  await expect(page.getByTestId('conversation')).toContainText('I have been learning');

  // Switch the student app to Anna (demo) and check.
  await page.goto('/admin/settings');
  await page.getByTestId('demo-student').selectOption({ label: 'Anna Shevchenko' });
  await expect(page.getByText(/Reload the student app/)).toBeVisible();
  await page.goto('/learn/homework?tab=checked');
  await expect(page.getByText('9/12').first()).toBeVisible();
  await page.goto('/learn/questions');
  await expect(page.locator('body')).toContainText('guitar');
});

test('bulk paste fills the table and adds words to two students', async ({ page }) => {
  await page.goto('/admin/words');
  await page.getByTestId('pick-Anna').click();
  await page.getByTestId('pick-Sofia').click();
  await page.getByTestId('paste-list').fill('achieve\nto look forward to\nzebra - зебра');
  await page.getByTestId('paste-prepare').click();
  await expect(page.getByLabel('Translation 1', { exact: true })).toHaveValue('досягати');
  await expect(page.getByLabel('English 2', { exact: true })).toHaveValue('look forward to');
  await expect(page.getByLabel('Translation 3', { exact: true })).toHaveValue('зебра');
  await page.getByTestId('save-words').click();
  await expect(page.getByText('Saved 3 word(s) for 2 student(s)')).toBeVisible();
  await page.getByLabel('Student dictionary').selectOption({ label: 'Sofia Bondar' });
  await expect(page.getByTestId('student-words').getByRole('row')).toHaveCount(4);
});
