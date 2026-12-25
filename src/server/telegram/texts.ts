/**
 * Everything the bot says. Messages to a child never quote private content: they name the kind of
 * event and offer a button that opens the Mini App (TECH_SPEC: no private text in reminders).
 */
export type BotLocale = 'ru' | 'uk' | 'en';

export function botLocale(code: string | undefined | null): BotLocale {
  const c = (code ?? '').toLowerCase();
  if (c.startsWith('uk')) return 'uk';
  if (c.startsWith('ru')) return 'ru';
  return 'en';
}

const ru = {
  open: 'Открыть Lumi',
  welcomeStudent: 'Привет! Это Lumi. Открой приложение, чтобы повторить слова и задать вопрос учителю.',
  welcomeTeacher: 'Этот Telegram подключён к кабинету преподавателя Lumi. Сюда будут приходить вопросы учеников, ответить можно кнопкой «Ответить».',
  welcomeStranger: 'Это бот Lumi. Чтобы начать, попроси у преподавателя ссылку-приглашение и открой её.',
  inviteConfirm: 'Подключить этот Telegram-аккаунт к Lumi? Ссылка одноразовая: после подключения учитель сможет присылать задания, а ты — задавать вопросы.',
  inviteButton: 'Подключить',
  inviteDone: 'Готово! Аккаунт подключён. Открывай Lumi.',
  inviteInvalid: 'Ссылка недействительна или устарела. Попроси у преподавателя новую.',
  inviteUsed: 'Эта ссылка уже использована. Если это ошибка, попроси у преподавателя новую.',
  inviteAlready: 'Этот Telegram уже подключён к Lumi.',
  inviteOtherProfile: 'Этот Telegram уже подключён к другому профилю. Напиши преподавателю.',
  inviteTeacherAccount: 'Этот Telegram подключён к кабинету преподавателя, его нельзя привязать к ученику.',
  inviteInactive: 'Профиль сейчас на паузе. Напиши преподавателю.',
  teacherLinked: 'Готово! Этот Telegram подключён к кабинету. Сюда будут приходить вопросы учеников.',
  teacherLinkInvalid: 'Ссылка недействительна или устарела. Создай новую в настройках кабинета.',
  teacherLinkStudent: 'Этот Telegram уже подключён к профилю ученика. Используй другой аккаунт.',
  teacherLinkTaken: 'Этот Telegram уже подключён к другому кабинету преподавателя.',
  question: (name: string, category: string) => `Новый вопрос от ${name} (${category}):`,
  replyButton: 'Ответить',
  cabinetButton: 'Открыть кабинет',
  replyPrompt: (name: string) => `Напиши ответ для ${name} одним сообщением.`,
  replySent: 'Ответ отправлен.',
  replyNoPending: 'Чтобы ответить ученику, нажми «Ответить» под его вопросом.',
  replyTextOnly: 'Пока можно ответить только текстом. Файлы можно приложить в кабинете.',
  replyGone: 'Этот вопрос больше недоступен.',
  studentChat: 'Вопросы учителю задавай в приложении: там он увидит, к какому слову или заданию они относятся.',
  teacherReplied: 'Учитель ответил на твой вопрос.',
  reminder: (n: number) => `Пора повторить слова: ${n} ${plural(n, 'карточка', 'карточки', 'карточек')} ждут тебя.`,
  deckAssigned: (n: number) => `Учитель прислал новые слова: ${n} ${plural(n, 'карточка', 'карточки', 'карточек')}.`,
  testAssigned: (n: number) => `Учитель прислал мини-тест: ${n} ${plural(n, 'слово', 'слова', 'слов')}.`,
  lessonPublished: 'Учитель добавил материалы урока.',
  workAssigned: 'У тебя новое задание.',
  workDue: 'Завтра срок сдачи задания.',
  workChecked: 'Учитель проверил твою работу.',
  workReturned: 'Учитель вернул работу на доработку. Посмотри комментарий в приложении.',
  submitted: (name: string, title: string) => `${name} сдал(а) работу «${title}».`,
  reviewButton: 'Проверить',
  categories: { vocabulary: 'слова', grammar: 'грамматика', homework: 'домашнее задание', lesson: 'урок', other: 'другое' } as Record<string, string>,
};

type Texts = typeof ru;

const uk: Texts = {
  open: 'Відкрити Lumi',
  welcomeStudent: 'Привіт! Це Lumi. Відкрий застосунок, щоб повторити слова й поставити питання вчителю.',
  welcomeTeacher: 'Цей Telegram підключено до кабінету викладача Lumi. Сюди надходитимуть питання учнів, відповісти можна кнопкою «Відповісти».',
  welcomeStranger: 'Це бот Lumi. Щоб почати, попроси у викладача посилання-запрошення і відкрий його.',
  inviteConfirm: 'Підключити цей Telegram-акаунт до Lumi? Посилання одноразове: після підключення вчитель зможе надсилати завдання, а ти — ставити питання.',
  inviteButton: 'Підключити',
  inviteDone: 'Готово! Акаунт підключено. Відкривай Lumi.',
  inviteInvalid: 'Посилання недійсне або застаріле. Попроси у викладача нове.',
  inviteUsed: 'Це посилання вже використане. Якщо це помилка, попроси у викладача нове.',
  inviteAlready: 'Цей Telegram уже підключено до Lumi.',
  inviteOtherProfile: 'Цей Telegram уже підключено до іншого профілю. Напиши викладачу.',
  inviteTeacherAccount: 'Цей Telegram підключено до кабінету викладача, його не можна прив’язати до учня.',
  inviteInactive: 'Профіль зараз на паузі. Напиши викладачу.',
  teacherLinked: 'Готово! Цей Telegram підключено до кабінету. Сюди надходитимуть питання учнів.',
  teacherLinkInvalid: 'Посилання недійсне або застаріле. Створи нове в налаштуваннях кабінету.',
  teacherLinkStudent: 'Цей Telegram уже підключено до профілю учня. Використай інший акаунт.',
  teacherLinkTaken: 'Цей Telegram уже підключено до іншого кабінету викладача.',
  question: (name, category) => `Нове питання від ${name} (${category}):`,
  replyButton: 'Відповісти',
  cabinetButton: 'Відкрити кабінет',
  replyPrompt: (name) => `Напиши відповідь для ${name} одним повідомленням.`,
  replySent: 'Відповідь надіслано.',
  replyNoPending: 'Щоб відповісти учню, натисни «Відповісти» під його питанням.',
  replyTextOnly: 'Поки що можна відповісти лише текстом. Файли можна додати в кабінеті.',
  replyGone: 'Це питання більше недоступне.',
  studentChat: 'Питання вчителю став у застосунку: там він побачить, до якого слова чи завдання вони стосуються.',
  teacherReplied: 'Вчитель відповів на твоє питання.',
  reminder: (n) => `Час повторити слова: ${n} ${plural(n, 'картка', 'картки', 'карток')} чекають на тебе.`,
  deckAssigned: (n) => `Вчитель надіслав нові слова: ${n} ${plural(n, 'картка', 'картки', 'карток')}.`,
  testAssigned: (n) => `Вчитель надіслав міні-тест: ${n} ${plural(n, 'слово', 'слова', 'слів')}.`,
  lessonPublished: 'Вчитель додав матеріали уроку.',
  workAssigned: 'У тебе нове завдання.',
  workDue: 'Завтра термін здачі завдання.',
  workChecked: 'Вчитель перевірив твою роботу.',
  workReturned: 'Вчитель повернув роботу на доопрацювання. Подивись коментар у застосунку.',
  submitted: (name, title) => `${name} здав(ла) роботу «${title}».`,
  reviewButton: 'Перевірити',
  categories: { vocabulary: 'слова', grammar: 'граматика', homework: 'домашнє завдання', lesson: 'урок', other: 'інше' },
};

const en: Texts = {
  open: 'Open Lumi',
  welcomeStudent: 'Hi! This is Lumi. Open the app to review your words and ask your teacher a question.',
  welcomeTeacher: 'This Telegram account is connected to the Lumi teacher cabinet. Student questions will arrive here; use “Answer” to reply.',
  welcomeStranger: 'This is the Lumi bot. To start, ask your teacher for an invitation link and open it.',
  inviteConfirm: 'Connect this Telegram account to Lumi? The link works once: after that your teacher can send you tasks and you can ask questions.',
  inviteButton: 'Connect',
  inviteDone: 'Done! Your account is connected. Open Lumi.',
  inviteInvalid: 'This link is invalid or has expired. Ask your teacher for a new one.',
  inviteUsed: 'This link has already been used. If that is a mistake, ask your teacher for a new one.',
  inviteAlready: 'This Telegram account is already connected to Lumi.',
  inviteOtherProfile: 'This Telegram account is already connected to another profile. Message your teacher.',
  inviteTeacherAccount: 'This Telegram account belongs to a teacher cabinet and cannot be linked to a student.',
  inviteInactive: 'This profile is paused. Message your teacher.',
  teacherLinked: 'Done! This Telegram account is connected to your cabinet. Student questions will arrive here.',
  teacherLinkInvalid: 'This link is invalid or has expired. Create a new one in the cabinet settings.',
  teacherLinkStudent: 'This Telegram account is already linked to a student profile. Use another account.',
  teacherLinkTaken: 'This Telegram account is already connected to another teacher cabinet.',
  question: (name, category) => `New question from ${name} (${category}):`,
  replyButton: 'Answer',
  cabinetButton: 'Open cabinet',
  replyPrompt: (name) => `Write your answer for ${name} in one message.`,
  replySent: 'Answer sent.',
  replyNoPending: 'To answer a student, press “Answer” under their question.',
  replyTextOnly: 'For now you can answer with text only. Attach files in the cabinet.',
  replyGone: 'This question is no longer available.',
  studentChat: 'Ask your teacher in the app: there they can see which word or task your question is about.',
  teacherReplied: 'Your teacher answered your question.',
  reminder: (n) => `Time to review: ${n} ${n === 1 ? 'card is' : 'cards are'} waiting for you.`,
  deckAssigned: (n) => `Your teacher sent new words: ${n} ${n === 1 ? 'card' : 'cards'}.`,
  testAssigned: (n) => `Your teacher sent a mini test: ${n} ${n === 1 ? 'word' : 'words'}.`,
  lessonPublished: 'Your teacher added lesson materials.',
  workAssigned: 'You have a new assignment.',
  workDue: 'An assignment is due tomorrow.',
  workChecked: 'Your teacher reviewed your work.',
  workReturned: 'Your teacher returned your work for changes. See the comment in the app.',
  submitted: (name, title) => `${name} submitted “${title}”.`,
  reviewButton: 'Review',
  categories: { vocabulary: 'vocabulary', grammar: 'grammar', homework: 'homework', lesson: 'lesson', other: 'other' },
};

function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

export const TEXTS: Record<BotLocale, Texts> = { ru, uk, en };

export function texts(locale: BotLocale): Texts {
  return TEXTS[locale];
}
