import { PACK_SCHEMA } from '@/domain/ai/lesson-pack';

/**
 * The AI provider behind Lumi AI. The key lives only in the server environment (OPENAI_API_KEY) and
 * is never sent to a browser. LUMI_FAKE_AI=1 replaces the provider with a local generator for tests
 * and demos: no network, no cost. Limits (model, output tokens, budget) come from the caller, which
 * has already reserved a credit for this request.
 */

export interface PackRequest {
  model: string;
  maxOutputTokens: number;
  instructions: string;
  input: string;
}

export interface PackAnswer {
  json: unknown;
  inputTokens: number;
  outputTokens: number;
}

export class ProviderError extends Error {
  constructor(
    message: string,
    /** A network hiccup or an overloaded provider: one more attempt may work. */
    readonly retryable: boolean,
    /** Tokens the provider billed even though the answer is unusable. */
    readonly usage?: { inputTokens: number; outputTokens: number },
  ) {
    super(message);
  }
}

export interface Provider {
  name: 'openai' | 'fake';
  lessonPack(req: PackRequest): Promise<PackAnswer>;
}

const TIMEOUT_MS = 100_000;

interface OpenAiResponse {
  status?: string;
  error?: { message?: string; code?: string } | null;
  incomplete_details?: { reason?: string } | null;
  usage?: { input_tokens?: number; output_tokens?: number };
  output?: { type: string; content?: { type: string; text?: string; refusal?: string }[] }[];
}

/** OpenAI Responses API with a strict JSON schema; store: false keeps the lesson out of OpenAI's logs UI. */
export function openAi(key: string, fetcher: typeof fetch = fetch): Provider {
  return {
    name: 'openai',
    async lessonPack(req) {
      let res: Response;
      try {
        res = await fetcher('https://api.openai.com/v1/responses', {
          method: 'POST',
          headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: req.model,
            instructions: req.instructions,
            input: req.input,
            max_output_tokens: req.maxOutputTokens,
            reasoning: { effort: 'low' },
            store: false,
            text: { format: { type: 'json_schema', name: 'lesson_pack', strict: true, schema: PACK_SCHEMA } },
          }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (e) {
        throw new ProviderError(`network: ${e instanceof Error ? e.name : 'error'}`, true);
      }
      const body = (await res.json().catch(() => ({}))) as OpenAiResponse;
      const usage = { inputTokens: body.usage?.input_tokens ?? 0, outputTokens: body.usage?.output_tokens ?? 0 };
      if (!res.ok) {
        // 429 and 5xx pass; a wrong model, key or request will not get better on retry.
        const code = body.error?.code ?? String(res.status);
        throw new ProviderError(`provider ${res.status} ${code}`.slice(0, 200), res.status === 429 || res.status >= 500);
      }
      if (body.status !== 'completed') throw new ProviderError(`incomplete: ${body.incomplete_details?.reason ?? body.status}`, false, usage);
      const parts = (body.output ?? []).filter((o) => o.type === 'message').flatMap((o) => o.content ?? []);
      if (parts.some((p) => p.type === 'refusal')) throw new ProviderError('refused', false, usage);
      const out = parts.find((p) => p.type === 'output_text')?.text;
      try {
        return { json: JSON.parse(out ?? ''), ...usage };
      } catch {
        throw new ProviderError('not JSON', true, usage);
      }
    },
  };
}

/**
 * A stand-in for tests and local demos. It finds «X means Y» / «X — Y» in the transcript and makes
 * cards of them, so a test can check the whole flow. «FAIL_AI» in the text makes it fail.
 */
export function fakeAi(): Provider {
  return {
    name: 'fake',
    async lessonPack(req) {
      const { transcript, knownWords } = JSON.parse(req.input) as { transcript: string; knownWords: string[] };
      if (transcript.includes('FAIL_AI')) throw new ProviderError('fake failure', false, { inputTokens: 100, outputTokens: 0 });
      const cards: Record<string, unknown>[] = [];
      for (const sentence of transcript.split(/(?<=[.!?\n])\s*/)) {
        const m = /(?:^|\s)([A-Za-z][A-Za-z' -]{1,40}?)\s+(?:means|—|-)\s+([^.!?\n]{2,60})/.exec(sentence);
        if (!m) continue;
        const en = m[1]!.trim();
        cards.push({
          en,
          translation: m[2]!.trim(),
          sense: '',
          pos: '',
          example: `I ${en} every day.`,
          exampleTranslation: '',
          quote: sentence.trim().slice(0, 120),
          reason: 'explained in the lesson',
          review: knownWords.includes(en.toLowerCase()),
          authored: true,
          unclear: false,
        });
      }
      return {
        json: {
          teacherSummary: `Lesson with ${cards.length} new expressions.`,
          summary: 'We talked about the topic of the lesson and new words.',
          takeaways: cards.map((c) => `${c.en} — ${c.translation}`).join('\n'),
          grammar: '',
          mistakes: '',
          homework: 'Write three sentences with the new words.',
          cards,
        },
        inputTokens: Math.ceil(req.input.length / 3) + 500,
        outputTokens: 300 + cards.length * 60,
      };
    },
  };
}

/** The provider for this server, or null when Lumi AI is not configured here. */
export function getProvider(): Provider | null {
  // The stand-in never runs on the production deployment, whatever the environment says.
  if (process.env.LUMI_FAKE_AI === '1' && process.env.VERCEL_ENV !== 'production') return fakeAi();
  const key = process.env.OPENAI_API_KEY;
  return key ? openAi(key) : null;
}
