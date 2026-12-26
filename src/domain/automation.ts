/** Teacher's notification settings (Lumy redesign §7). Defaults keep what was already sent. */
export interface Automation {
  /** To the student before a lesson, with the meeting link if there is one. New: off. */
  lessonReminder: { enabled: boolean; minutesBefore: number };
  /** To the student when an assignment opens. Already sent before: on. */
  homeworkNew: { enabled: boolean };
  /** To the student 24 hours before the due time. Already sent before: on. */
  homeworkDue: { enabled: boolean };
  /** To the student once when the due time has passed and nothing was handed in. New: off. */
  homeworkOverdue: { enabled: boolean };
  /** To the student after this many days without practice, once per pause. New: off. */
  noPractice: { enabled: boolean; days: number };
  /** On the 1st, the previous month's report to the report recipient. New: off. */
  monthlyReport: { enabled: boolean; time: string };
}

export const DEFAULT_AUTOMATION: Automation = {
  lessonReminder: { enabled: false, minutesBefore: 60 },
  homeworkNew: { enabled: true },
  homeworkDue: { enabled: true },
  homeworkOverdue: { enabled: false },
  noPractice: { enabled: false, days: 3 },
  monthlyReport: { enabled: false, time: '10:00' },
};

export const LESSON_MINUTES = [15, 30, 60, 120, 180, 1440] as const;
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Stored settings over the defaults; anything unreadable falls back to the default. */
export function readAutomation(v: unknown): Automation {
  const s = (v && typeof v === 'object' ? v : {}) as Partial<Record<keyof Automation, Record<string, unknown>>>;
  const on = (k: keyof Automation) => (typeof s[k]?.enabled === 'boolean' ? (s[k]!.enabled as boolean) : DEFAULT_AUTOMATION[k].enabled);
  const minutes = Number(s.lessonReminder?.minutesBefore);
  const days = Number(s.noPractice?.days);
  const time = s.monthlyReport?.time;
  return {
    lessonReminder: { enabled: on('lessonReminder'), minutesBefore: (LESSON_MINUTES as readonly number[]).includes(minutes) ? minutes : DEFAULT_AUTOMATION.lessonReminder.minutesBefore },
    homeworkNew: { enabled: on('homeworkNew') },
    homeworkDue: { enabled: on('homeworkDue') },
    homeworkOverdue: { enabled: on('homeworkOverdue') },
    noPractice: { enabled: on('noPractice'), days: Number.isInteger(days) && days >= 2 && days <= 14 ? days : DEFAULT_AUTOMATION.noPractice.days },
    monthlyReport: { enabled: on('monthlyReport'), time: typeof time === 'string' && HM.test(time) ? time : DEFAULT_AUTOMATION.monthlyReport.time },
  };
}

/** Throws a message for a bad body; returns full settings (partial bodies change only what they name). */
export function checkAutomation(body: unknown, current: Automation): Automation {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Body is required');
  const b = body as Partial<Record<keyof Automation, Record<string, unknown>>>;
  const next = structuredClone(current) as unknown as Record<string, Record<string, unknown>>;
  for (const [k, v] of Object.entries(b)) {
    if (!(k in DEFAULT_AUTOMATION)) throw new Error(`Unknown setting ${k}`);
    if (!v || typeof v !== 'object') throw new Error(`${k} must be an object`);
    for (const [f, x] of Object.entries(v)) {
      if (!(f in (DEFAULT_AUTOMATION as unknown as Record<string, Record<string, unknown>>)[k]!)) throw new Error(`Unknown field ${k}.${f}`);
      if (f === 'enabled' && typeof x !== 'boolean') throw new Error(`${k}.enabled must be boolean`);
      if (f === 'minutesBefore' && !(LESSON_MINUTES as readonly unknown[]).includes(x)) throw new Error('minutesBefore is one of 15, 30, 60, 120, 180, 1440');
      if (f === 'days' && !(Number.isInteger(x) && (x as number) >= 2 && (x as number) <= 14)) throw new Error('days is 2–14');
      if (f === 'time' && !(typeof x === 'string' && HM.test(x))) throw new Error('time is HH:MM');
      next[k]![f] = x;
    }
  }
  return next as unknown as Automation;
}
