import { randomUUID } from 'node:crypto';
import { expect, test, type BrowserContext } from '@playwright/test';

/**
 * Lumi Teacher cabinet on a real PostgreSQL. Needs the server started with DATABASE_URL and
 * LUMI_TEST_AUTH_SECRET (see README → Tests); skipped otherwise.
 */
const SECRET = process.env.LUMI_TEST_AUTH_SECRET;
test.skip(!SECRET || !process.env.DATABASE_URL, 'Teacher cabinet e2e needs DATABASE_URL and LUMI_TEST_AUTH_SECRET');
test.use({ viewport: { width: 1280, height: 860 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 });

async function signIn(context: BrowserContext) {
  const id = randomUUID();
  await context.addCookies([{ name: 'lumi_test_teacher', value: `${id}|t-${id.slice(0, 8)}@example.test|${SECRET}`, domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax', expires: -1 }]);
  await context.addInitScript(() => localStorage.setItem('lumi:teacher:lang', 'ru'));
  return id;
}

test('without a session the cabinet sends the teacher to sign-in', async ({ page }) => {
  await page.goto('/teacher');
  await expect(page).toHaveURL(/\/teacher\/login\?next=%2Fteacher/);
  await expect(page.getByRole('heading', { name: /Вход для преподавателя|Teacher sign-in|Вхід для викладача/ })).toBeVisible();
});

test('student: create, invite link, pause, archive, restore, erase', async ({ page, context }) => {
  await signIn(context);
  await page.goto('/teacher');
  await expect(page.getByText('Пока нет учеников')).toBeVisible();

  await page.getByRole('button', { name: 'Создать' }).click();
  await page.getByRole('menuitem', { name: 'Ученика' }).click();
  await expect(page).toHaveURL(/\/teacher\/students\/new$/);
  await page.getByLabel('Имя *').fill('Олег');
  await page.getByLabel('Фамилия').fill('Тестов');
  await page.getByLabel('Уровень *').selectOption('B1');
  await page.getByRole('button', { name: 'Добавить ученика' }).click();

  await expect(page).toHaveURL(/\/teacher\/students\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { name: /Олег Тестов/ })).toBeVisible();
  await expect(page.getByTestId('status').first()).toHaveText('Не приглашён');

  await page.getByRole('button', { name: 'Получить ссылку-приглашение' }).click();
  await expect(page.getByTestId('invite-url')).toHaveValue(/^https:\/\/t\.me\/\w+\?start=[A-Za-z0-9_-]{43}$/);
  await expect(page.getByTestId('status').first()).toHaveText('Приглашён');

  await page.getByRole('button', { name: 'Поставить на паузу' }).click();
  await expect(page.getByTestId('status').first()).toHaveText('На паузе');
  await expect(page.getByText('Сначала верните ученика из паузы или архива.')).toBeVisible();
  await page.getByRole('button', { name: 'Снять с паузы' }).click();
  await expect(page.getByTestId('status').first()).toHaveText('Приглашён');

  await page.getByRole('button', { name: 'В архив' }).click();
  await expect(page.getByTestId('status').first()).toHaveText('Архив');
  await page.goto('/teacher/students');
  await expect(page.getByTestId('student-row')).toHaveCount(0);
  await page.getByLabel('Статус').selectOption('archived');
  await expect(page.getByTestId('student-row')).toHaveCount(1);
  await page.getByRole('link', { name: 'Олег Тестов' }).click();
  await page.getByRole('button', { name: 'Вернуть из архива' }).click();
  await expect(page.getByTestId('status').first()).toHaveText('Не приглашён');

  // Profile edit persists.
  await page.getByLabel('Новых слов в день').fill('15');
  await page.getByTestId('profile-submit').click();
  await expect(page.getByText('Профиль сохранён')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Новых слов в день')).toHaveValue('15');

  // Private notes.
  await page.getByRole('tab', { name: 'Заметки' }).click();
  await page.getByLabel('Заметки').fill('Любит футбол');
  await page.getByRole('button', { name: 'Сохранить' }).click();
  await expect(page.getByText('Сохранено', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Заметки')).toHaveValue('Любит футбол');

  // Erase needs the exact name.
  await page.getByRole('tab', { name: 'Обзор' }).click();
  await page.getByRole('button', { name: 'Удалить ученика и его данные' }).click();
  const confirm = page.getByRole('dialog').getByRole('button', { name: 'Удалить' });
  await expect(confirm).toBeDisabled();
  await page.getByRole('dialog').getByRole('textbox').fill('Олег Тестов');
  await confirm.click();
  await expect(page).toHaveURL(/\/teacher\/students$/);
  await expect(page.getByText('Никого не нашли').or(page.getByText('Пока нет учеников'))).toBeVisible();
});

test('groups, bulk add, search and isolation between teachers', async ({ page, context, browser }) => {
  await signIn(context);
  for (const name of ['Аня', 'Борис', 'Вера']) {
    await page.goto('/teacher/students/new');
    await page.getByLabel('Имя *').fill(name);
    await page.getByRole('button', { name: 'Добавить ученика' }).click();
    await expect(page).toHaveURL(/\/teacher\/students\/[0-9a-f-]{36}$/);
  }

  // Create a group from the "Create" menu with one member.
  await page.getByRole('button', { name: 'Создать' }).click();
  await page.getByRole('menuitem', { name: 'Группу' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Название').fill('Вторник 18:00');
  await dialog.getByRole('button', { name: /Аня/ }).click();
  await dialog.getByRole('button', { name: 'Сохранить' }).click();
  await expect(page.getByText('Группа сохранена')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Вторник 18:00/ })).toContainText('1');

  // The same name again is refused.
  await page.getByRole('button', { name: 'Новая группа' }).click();
  await page.getByRole('dialog').getByLabel('Название').fill('вторник 18:00');
  await page.getByRole('dialog').getByRole('button', { name: 'Сохранить' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');

  // Bulk add Борис and Вера.
  await page.getByLabel('Выбрать Борис').check();
  await page.getByLabel('Выбрать Вера').check();
  await page.getByRole('region', { name: 'Выбрано: 2' }).getByRole('combobox').selectOption({ label: 'Вторник 18:00' });
  await page.getByRole('region', { name: 'Выбрано: 2' }).getByRole('button', { name: 'Добавить в группу' }).click();
  await expect(page.getByText('Добавлено в группу «Вторник 18:00»')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Вторник 18:00/ })).toContainText('3');

  // Filter by group, then "no group".
  await page.getByLabel('Группа').selectOption({ label: 'Вторник 18:00' });
  await expect(page.getByTestId('student-row')).toHaveCount(3);
  await page.getByLabel('Группа').selectOption({ label: 'Без группы' });
  await expect(page.getByTestId('student-row')).toHaveCount(0);

  // Top search opens the profile.
  await page.getByTestId('search-open').click();
  await page.getByRole('combobox', { name: 'Поиск учеников' }).fill('вер');
  await page.getByRole('option', { name: /Вера/ }).click();
  await expect(page.getByRole('heading', { name: /Вера/ })).toBeVisible();
  const veraUrl = page.url();

  // Another teacher sees none of it, even by direct link.
  const other = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  await signIn(other);
  const p2 = await other.newPage();
  await p2.goto('/teacher/students');
  await expect(p2.getByText('Пока нет учеников')).toBeVisible();
  await expect(p2.getByText('Групп пока нет')).toBeVisible();
  await p2.goto(veraUrl);
  await expect(p2.getByRole('alert')).toBeVisible();
  await other.close();
});

test('finance page opens and the cabinet switches language', async ({ page, context }) => {
  await signIn(context);
  await page.goto('/teacher/payments');
  await expect(page.getByRole('heading', { name: 'Финансы' })).toBeVisible();
  await page.getByRole('button', { name: 'Аккаунт и настройки' }).click();
  await page.getByRole('menuitem', { name: 'Настройки' }).click();
  await page.getByRole('tab', { name: 'English' }).click();
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
});
