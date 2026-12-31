/**
 * Lumi plans and the AI guard (business model §4, §10–§12). Every price, limit and switch lives in one
 * config the platform owner edits; nothing here is enforced by the browser.
 */
export const PLANS = ['free', 'essential', 'pro', 'expert'] as const;
export type PlanId = (typeof PLANS)[number];

/** Paid features that can be switched per plan. Telegram, parents and reminders are free everywhere. */
export const FEATURES = ['packages', 'exports', 'parentReports', 'advancedFinance', 'aiProgress', 'branding'] as const;
export type Feature = (typeof FEATURES)[number];

export interface PlanConfig {
  /** Offered in the cabinet (Expert can exist without being sold yet). */
  offered: boolean;
  priceEurCents: number;
  /** Active and paused students; null means no limit. Archived students never count. */
  activeStudents: number | null;
  /** AI lessons a month (one lesson processed = one credit). */
  aiLessons: number;
  /** Cards one AI lesson may create. */
  cardsPerLesson: number;
  features: Record<Feature, boolean>;
}

export interface AiConfig {
  /** The kill switch: off stops every new AI request at once. */
  enabled: boolean;
  model: string;
  /** Provider prices, EUR per million tokens (check them against the provider’s price list). */
  inputEurPerMTok: number;
  outputEurPerMTok: number;
  maxTranscriptChars: number;
  maxOutputTokens: number;
  /** Technical retries of one generation (never charged twice). */
  maxAttempts: number;
  teacherPerHour: number;
  systemPerMinute: number;
  /** Spend caps for the whole platform; new requests stop when the next one could pass them. */
  dailyBudgetEur: number;
  monthlyBudgetEur: number;
}

export interface PackConfig {
  id: string;
  lessons: number;
  priceEurCents: number;
}

export interface PlatformConfig {
  /** Plan of a teacher the owner has not assigned one to. */
  defaultPlan: PlanId;
  plans: Record<PlanId, PlanConfig>;
  packs: PackConfig[];
  ai: AiConfig;
  /** Anyone may create a teacher account by signing in with Telegram. */
  signupOpen: boolean;
}

const features = (on: Feature[]): Record<Feature, boolean> => Object.fromEntries(FEATURES.map((f) => [f, on.includes(f)])) as Record<Feature, boolean>;
const PAID: Feature[] = ['packages', 'exports', 'advancedFinance'];

export const DEFAULT_CONFIG: PlatformConfig = {
  // Beta: everyone gets Pro until the owner switches the default to free.
  defaultPlan: 'pro',
  signupOpen: true,
  plans: {
    free: { offered: true, priceEurCents: 0, activeStudents: 5, aiLessons: 5, cardsPerLesson: 15, features: features([]) },
    essential: { offered: true, priceEurCents: 599, activeStudents: 10, aiLessons: 50, cardsPerLesson: 15, features: features(PAID) },
    pro: { offered: true, priceEurCents: 1499, activeStudents: 25, aiLessons: 150, cardsPerLesson: 15, features: features([...PAID, 'parentReports', 'aiProgress']) },
    expert: { offered: false, priceEurCents: 2999, activeStudents: null, aiLessons: 300, cardsPerLesson: 15, features: features([...FEATURES]) },
  },
  packs: [
    { id: 's', lessons: 25, priceEurCents: 299 },
    { id: 'm', lessons: 50, priceEurCents: 499 },
    { id: 'l', lessons: 100, priceEurCents: 899 },
  ],
  ai: {
    enabled: true,
    model: 'gpt-5.4-mini',
    inputEurPerMTok: 1,
    outputEurPerMTok: 6,
    maxTranscriptChars: 60_000,
    maxOutputTokens: 8_000,
    maxAttempts: 2,
    teacherPerHour: 10,
    systemPerMinute: 20,
    dailyBudgetEur: 2,
    monthlyBudgetEur: 20,
  },
};

export class ConfigError extends Error {}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
function int(v: unknown, name: string, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) throw new ConfigError(`${name} must be a whole number ${min}–${max}`);
  return v;
}
function money(v: unknown, name: string, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > max) throw new ConfigError(`${name} must be a number 0–${max}`);
  return Math.round(v * 10000) / 10000;
}

/** Merges a stored or edited config onto the defaults and checks every field. */
export function readConfig(raw: unknown, base: PlatformConfig = DEFAULT_CONFIG): PlatformConfig {
  const v = isObj(raw) ? raw : {};
  const defaultPlan = v.defaultPlan === undefined ? base.defaultPlan : v.defaultPlan;
  if (!PLANS.includes(defaultPlan as PlanId)) throw new ConfigError('defaultPlan is unknown');
  const plansIn = isObj(v.plans) ? v.plans : {};
  const plans = {} as Record<PlanId, PlanConfig>;
  for (const id of PLANS) {
    const b = base.plans[id];
    const p = isObj(plansIn[id]) ? plansIn[id] : {};
    const f = isObj(p.features) ? p.features : {};
    const limit = p.activeStudents === undefined ? b.activeStudents : p.activeStudents;
    plans[id] = {
      offered: p.offered === undefined ? b.offered : p.offered === true,
      priceEurCents: p.priceEurCents === undefined ? b.priceEurCents : int(p.priceEurCents, `${id}.priceEurCents`, 0, 1_000_000),
      activeStudents: limit === null ? null : int(limit, `${id}.activeStudents`, 1, 100_000),
      aiLessons: p.aiLessons === undefined ? b.aiLessons : int(p.aiLessons, `${id}.aiLessons`, 0, 100_000),
      cardsPerLesson: p.cardsPerLesson === undefined ? b.cardsPerLesson : int(p.cardsPerLesson, `${id}.cardsPerLesson`, 1, 30),
      features: Object.fromEntries(FEATURES.map((k) => [k, f[k] === undefined ? b.features[k] : f[k] === true])) as Record<Feature, boolean>,
    };
  }
  if (!plans[defaultPlan as PlanId].offered && defaultPlan !== 'free') throw new ConfigError('defaultPlan must be offered');
  const packs = v.packs === undefined ? base.packs : Array.isArray(v.packs) ? v.packs : null;
  if (!packs || packs.length > 10) throw new ConfigError('packs must be a list of at most 10');
  const a = isObj(v.ai) ? v.ai : {};
  const pick = <K extends keyof AiConfig>(k: K) => (a[k] === undefined ? base.ai[k] : a[k]);
  const model = pick('model');
  if (typeof model !== 'string' || !/^[\w.:-]{1,80}$/.test(model)) throw new ConfigError('ai.model is not a model name');
  const ai: AiConfig = {
    enabled: pick('enabled') === true,
    model,
    inputEurPerMTok: money(pick('inputEurPerMTok'), 'ai.inputEurPerMTok', 1000),
    outputEurPerMTok: money(pick('outputEurPerMTok'), 'ai.outputEurPerMTok', 1000),
    maxTranscriptChars: int(pick('maxTranscriptChars'), 'ai.maxTranscriptChars', 1000, 200_000),
    maxOutputTokens: int(pick('maxOutputTokens'), 'ai.maxOutputTokens', 500, 32_000),
    maxAttempts: int(pick('maxAttempts'), 'ai.maxAttempts', 1, 3),
    teacherPerHour: int(pick('teacherPerHour'), 'ai.teacherPerHour', 1, 1000),
    systemPerMinute: int(pick('systemPerMinute'), 'ai.systemPerMinute', 1, 10_000),
    dailyBudgetEur: money(pick('dailyBudgetEur'), 'ai.dailyBudgetEur', 10_000),
    monthlyBudgetEur: money(pick('monthlyBudgetEur'), 'ai.monthlyBudgetEur', 100_000),
  };
  if (ai.dailyBudgetEur > ai.monthlyBudgetEur) throw new ConfigError('ai.dailyBudgetEur cannot be above the monthly budget');
  return {
    defaultPlan: defaultPlan as PlanId,
    signupOpen: v.signupOpen === undefined ? base.signupOpen : v.signupOpen === true,
    plans,
    packs: packs.map((raw, i) => {
      const p = isObj(raw) ? raw : {};
      if (typeof p.id !== 'string' || !/^[a-z0-9-]{1,20}$/.test(p.id)) throw new ConfigError(`packs[${i}].id is not valid`);
      return { id: p.id, lessons: int(p.lessons, `packs[${i}].lessons`, 1, 10_000), priceEurCents: int(p.priceEurCents, `packs[${i}].priceEurCents`, 0, 1_000_000) };
    }),
    ai,
  };
}

/** Rough tokens of a text: never fewer than the real count for Latin and Cyrillic text. */
export const tokensOf = (chars: number) => Math.ceil(chars / 3);
/** Tokens of the fixed instructions and the response schema. */
export const PROMPT_TOKENS = 1500;

export const costEur = (ai: Pick<AiConfig, 'inputEurPerMTok' | 'outputEurPerMTok'>, input: number, output: number) =>
  Math.round(((input * ai.inputEurPerMTok + output * ai.outputEurPerMTok) / 1_000_000) * 100000) / 100000;

/** What one generation can cost at most: the longest transcript and the longest answer. */
export const worstCaseEur = (ai: AiConfig, transcriptChars = ai.maxTranscriptChars) =>
  costEur(ai, PROMPT_TOKENS + tokensOf(Math.min(transcriptChars, ai.maxTranscriptChars)), ai.maxOutputTokens);

/** The billing month (UTC), "YYYY-MM", and when the plan’s credits come back. */
export function periodOf(now: Date): { period: string; renewsOn: string } {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const next = new Date(Date.UTC(y, m + 1, 1));
  return { period: `${y}-${String(m + 1).padStart(2, '0')}`, renewsOn: next.toISOString().slice(0, 10) };
}

/** The cheapest offered plan above this one that lifts the limit, for the «хочу больше» nudge. */
export function nextPlan(config: PlatformConfig, current: PlanId, need: 'students' | 'ai' | Feature): PlanId | null {
  const cur = config.plans[current];
  for (const id of PLANS.slice(PLANS.indexOf(current) + 1)) {
    const p = config.plans[id];
    if (!p.offered) continue;
    if (need === 'students' && (p.activeStudents === null || (cur.activeStudents !== null && p.activeStudents > cur.activeStudents))) return id;
    if (need === 'ai' && p.aiLessons > cur.aiLessons) return id;
    if (need !== 'students' && need !== 'ai' && p.features[need]) return id;
  }
  return null;
}
