import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { Client } from 'pg';

/**
 * Lumy stage 2 end to end: a minor's parent is invited, opens the link and waits for the teacher's
 * confirmation; the reminder form previews recipients with skip reasons and never sends a payment
 * reminder to the child; a scheduled message can be cancelled; templates refuse unknown variables;
 * automation toggles persist; a lesson keeps its online link.
 */
const SECRET = process.env.LUMI_TEST_AUTH_SECRET;
const DB = process.env.DATABASE_URL;
test.skip(!SECRET || !DB, 'Messages e2e needs a database and the test sign-in');
test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false, timezoneId: 'Europe/Kyiv' });

async function setup(page: Page) {
  const id = randomUUID();
  await page.context().addCookies([{ name: 'lumi_test_teacher', value: `${id}|m-${id.slice(0, 8)}@example.test|${SECRET}`, domain: 'localhost', path: '/', httpOnly: true, sameSite: 'Lax', expires: -1 }]);
  await page.context().addInitScript(() => localStorage.setItem('lumi:teacher:lang', 'ru'));
  const call = async <T>(method: 'post' | 'put', url: string, data: unknown) => {
    const r = await page.request[method](url, { headers: { 'Idempotency-Key': randomUUID() }, data });
    expect(r.ok(), `${url}: ${await r.text()}`).toBe(true);
    return (await r.json()) as T;
  };
  return call;
}

const tg = () => 700_000_000 + Math.floor(Math.random() * 90_000_000);

test('parent: invite, opened link waits for confirmation, confirm, disconnect', async ({ page }) => {
  test.setTimeout(60_000);
  const call = await setup(page);
  const kid = await call<{ id: string }>('post', '/api/v1/teacher/students', { firstName: 'Тим', level: 'A1', native: 'uk', ui: 'uk', timezone: 'Europe/Kyiv', dailyLimit: 10, active: true, birthDate: '2014-03-02' });
  await page.goto(`/teacher/students/${kid.id}`);
  await expect(page.getByTestId('contacts-age')).toContainText('лет');
  await expect(page.getByTestId('contacts-report')).toContainText('Родитель не подключён');

  await page.getByTestId('parent-connect').click();
  await page.getByTestId('parent-name').fill('Марина');
  await page.getByTestId('parent-create').click();
  await expect(page.getByTestId('parent-state')).toBeVisible();
  await page.getByTestId('parent-invite').click();
  await expect(page.getByTestId('parent-link')).toHaveValue(/t\.me\/.+\?start=/);

  // The parent opens the link in Telegram: not trusted until the teacher confirms.
  const db = new Client({ connectionString: DB });
  await db.connect();
  try {
    await db.query("UPDATE learning.payers SET telegram_id = $1 WHERE name = 'Марина' AND teacher_id = (SELECT teacher_id FROM learning.students WHERE id = $2)", [tg(), kid.id]);
  } finally {
    await db.end();
  }
  await page.reload();
  await expect(page.getByTestId('parent-state')).toHaveText('Ждёт подтверждения');
  await page.getByTestId('parent-confirm').click();
  await expect(page.getByTestId('parent-state')).toHaveText('Подключён');
  await expect(page.getByTestId('contacts-report').getByTestId('recipient-problem')).toHaveCount(0);
  await page.getByTestId('parent-disconnect').click();
  await expect(page.getByTestId('parent-state')).toHaveText('Не подключён');
});

test('reminder form: preview with skip reasons, payment never to the child, schedule and cancel', async ({ page }) => {
  test.setTimeout(90_000);
  const call = await setup(page);
  const minor = await call<{ id: string }>('post', '/api/v1/teacher/students', { firstName: 'Лёва', level: 'A2', native: 'uk', ui: 'uk', timezone: 'Europe/Kyiv', dailyLimit: 10, active: true, birthDate: '2013-01-10' });
  const adult = await call<{ id: string }>('post', '/api/v1/teacher/students', { firstName: 'Ира', level: 'B1', native: 'uk', ui: 'uk', timezone: 'Europe/Kyiv', dailyLimit: 10, active: true, birthDate: '2000-01-10' });
  const db = new Client({ connectionString: DB });
  await db.connect();
  try {
    await db.query('UPDATE learning.students SET telegram_id = $2 WHERE id = $1', [minor.id, tg()]);
    // The minor pays for himself: payment reminders to him are blocked.
    const self = await call<{ id: string }>('post', '/api/v1/teacher/payers', { kind: 'student', studentId: minor.id, name: 'Лёва', timezone: 'Europe/Kyiv' });
    await call('put', `/api/v1/teacher/students/${minor.id}/plan`, { payerId: self.id, kind: 'lesson', currency: 'EUR', priceMinor: 3000, dueDays: 2, missed: 'free', startsOn: '2026-01-01' });
    const due = new Date(Date.now() - 86_400_000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' });
    await call('post', '/api/v1/teacher/charges', { studentId: minor.id, kind: 'manual', currency: 'EUR', amountMinor: 3000, title: 'Декабрь', dueOn: due });
  } finally {
    await db.end();
  }

  // From finance: «Напомнить» opens the form with the payer prefilled; the child is skipped with a reason.
  await page.goto('/teacher/payments');
  await page.getByTestId('row-remind').first().click();
  await expect(page).toHaveURL(/messages\/new\?kind=payment&student=/);
  await page.getByTestId('rem-check').click();
  await expect(page.getByTestId('rem-count')).toContainText('0');
  await expect(page.getByTestId('rem-preview')).toContainText('Ребёнок не получает');
  await expect(page.getByTestId('rem-submit')).toBeDisabled();

  // All students, now: one linked recipient, one skipped (no Telegram); unknown variables are refused.
  await page.goto('/teacher/messages/new');
  await page.getByRole('tab', { name: 'Все ученики' }).click();
  await page.getByTestId('rem-text').fill('Привет, {{name}}! {{oops}}');
  await page.getByTestId('rem-check').click();
  await expect(page.getByText('{{oops}}').last()).toBeVisible();
  await page.getByTestId('rem-text').fill('Привет, {{name}}! Повтори слова к уроку.');
  await page.getByTestId('rem-check').click();
  await expect(page.getByTestId('rem-count')).toContainText('1');
  await expect(page.getByTestId('rem-preview')).toContainText('Лёва');
  await expect(page.getByTestId('rem-preview')).toContainText('не подключил Telegram');
  await page.getByTestId('rem-submit').click();
  await expect(page).toHaveURL(/view=log/);
  await expect(page.getByTestId('log-row')).toHaveCount(2);
  await expect(page.getByTestId('message-log')).toContainText('Пропущено');

  // Later, weekly: listed as scheduled, then cancelled.
  await page.goto('/teacher/messages/new');
  await page.getByRole('tab', { name: 'Все ученики' }).click();
  await page.getByTestId('rem-text').fill('Не забудьте про урок в пятницу.');
  await page.getByRole('tab', { name: 'Запланировать' }).click();
  await page.getByTestId('rem-date').fill(new Date(Date.now() + 3 * 86_400_000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' }));
  await page.getByTestId('rem-time').fill('18:00');
  await page.getByTestId('rem-repeat').selectOption('weekly');
  await page.getByTestId('rem-check').click();
  await page.getByTestId('rem-submit').click();
  await expect(page).toHaveURL(/view=scheduled/);
  // The message sent «now» is listed as done; the new one waits.
  const later = page.getByTestId('scheduled-row').filter({ hasText: 'про урок в пятницу' });
  await expect(later).toContainText('Запланировано');
  await expect(page.getByTestId('scheduled-row').filter({ hasText: 'Повтори слова' })).toContainText('Выполнено');
  page.once('dialog', (d) => void d.accept());
  await later.getByTestId('scheduled-cancel').click();
  await expect(later).toContainText('Отменено');
  expect(adult.id).toBeTruthy();
});

test('templates, automation settings and the lesson link', async ({ page }) => {
  test.setTimeout(60_000);
  const call = await setup(page);
  const s = await call<{ id: string }>('post', '/api/v1/teacher/students', { firstName: 'Ян', level: 'A2', native: 'uk', ui: 'uk', timezone: 'Europe/Kyiv', dailyLimit: 10, active: true });
  const db = new Client({ connectionString: DB });
  await db.connect();
  await db.query('UPDATE learning.students SET telegram_id = $2 WHERE id = $1', [s.id, tg()]).finally(() => db.end());

  await page.goto('/teacher/messages?view=templates');
  await page.getByTestId('template-new').click();
  await page.getByTestId('template-name').fill('Перенос');
  await page.getByTestId('template-body').fill('Урок {{nextLesson}} {{unknown}}');
  await expect(page.getByText('Таких переменных нет: {{unknown}}')).toBeVisible();
  await expect(page.getByTestId('template-save')).toBeDisabled();
  await page.getByTestId('template-body').fill('Здравствуйте! Следующий урок {{nextLesson}}.');
  await expect(page.getByTestId('template-example')).not.toContainText('{{');
  await page.getByTestId('template-save').click();
  await expect(page.getByText('Перенос')).toBeVisible();

  await page.goto('/teacher/settings');
  const lesson = page.getByTestId('auto-lessonReminder');
  await expect(lesson.getByRole('switch')).toHaveAttribute('data-state', 'unchecked');
  await lesson.getByRole('switch').click();
  await expect(page.getByText('Настройки сохранены')).toBeVisible();
  await expect(page.getByTestId('auto-lessonReminder-state')).toContainText('нет запланированных занятий');
  await page.reload();
  await expect(page.getByTestId('auto-lessonReminder').getByRole('switch')).toHaveAttribute('data-state', 'checked');

  const start = new Date(Date.now() + 2 * 86_400_000);
  start.setHours(12, 0, 0, 0);
  const bad = await page.request.post('/api/v1/teacher/events', { headers: { 'Idempotency-Key': randomUUID() }, data: { startsAt: start.toISOString(), durationMin: 50, studentIds: [s.id], meetingUrl: 'http://insecure.example' } });
  expect(bad.status()).toBe(422);
  const [ev] = await call<{ id: string }[]>('post', '/api/v1/teacher/events', { startsAt: start.toISOString(), durationMin: 50, studentIds: [s.id], meetingUrl: 'https://meet.example.com/x' });
  await page.goto(`/teacher/calendar?event=${ev!.id}&date=${start.toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' })}`);
  await expect(page.getByTestId('event-meeting-link').first()).toContainText('meet.example.com/x');
  await page.goto('/teacher/settings');
  await expect(page.getByTestId('auto-lessonReminder-state')).toContainText('Ближайшая отправка');
});
