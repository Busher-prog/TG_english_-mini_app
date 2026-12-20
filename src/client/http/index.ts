import createClient from 'openapi-fetch';
import type { paths } from '../generated/api';
import { routes, type OperationId } from '../generated/routes';
import { ApiError, newId } from '../errors';
import type { ApiErrorBody, ApiTransport, CallArgs, ResponseBody } from '../types';

export interface HttpOptions {
  baseUrl: string;
  /** Returns Telegram Mini App initData (raw string) for POST /auth/telegram. */
  initData: () => string;
  /** Called with the error code when signing in fails for a reason a retry will not fix. */
  onAuthProblem?: (code: string) => void;
}

/**
 * Real backend transport (stage 3+). The bearer token lives in memory only.
 * On 401 it asks for a fresh session once via POST /auth/telegram.
 */
export function createHttpTransport(options: HttpOptions): ApiTransport {
  const client = createClient<paths>({ baseUrl: options.baseUrl });
  let token: string | null = null;
  let pending: Promise<void> | null = null;

  client.use({
    onRequest({ request }) {
      if (token) request.headers.set('Authorization', `Bearer ${token}`);
      return request;
    },
  });

  async function login(): Promise<void> {
    const res = await fetch(`${options.baseUrl}/auth/telegram`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initData: options.initData() }),
    });
    if (!res.ok) {
      const body = await errorBody(res);
      if (res.status === 401 || res.status === 403 || res.status === 503) options.onAuthProblem?.(body.code);
      throw new ApiError(res.status, body);
    }
    token = ((await res.json()) as { token: string }).token;
  }

  async function send<K extends OperationId>(op: K, args: CallArgs<K>): Promise<Response> {
    const route = routes[op];
    const header: Record<string, string> = {};
    if (args.idempotencyKey) header['Idempotency-Key'] = args.idempotencyKey;
    if (args.version !== undefined) header['X-Version'] = String(args.version);
    // The route table guarantees method/path consistency with the contract; openapi-fetch
    // cannot narrow a dynamic (method, path) pair, so the call itself is untyped.
    const request = client.request as unknown as (
      method: string,
      url: string,
      init: Record<string, unknown>,
    ) => Promise<{ response: Response }>;
    const { response } = await request(route.method.toLowerCase(), route.path, {
      params: { path: args.path, query: args.query, header },
      body: args.body,
      parseAs: 'stream',
    });
    return response;
  }

  return {
    async call(op, args = {}) {
      // One sign-in for all the queries that start together on launch.
      if (op !== 'post_auth_telegram' && !token) await (pending ??= login().finally(() => (pending = null)));
      let response = await send(op, args);
      if (response.status === 401 && op !== 'post_auth_telegram') {
        token = null;
        await (pending ??= login().finally(() => (pending = null)));
        response = await send(op, args);
      }
      if (!response.ok) throw new ApiError(response.status, await errorBody(response));
      return (await response.json()) as ResponseBody<typeof op>;
    },
  };
}

async function errorBody(response: Response): Promise<ApiErrorBody> {
  try {
    return (await response.json()) as ApiErrorBody;
  } catch {
    return { code: 'HTTP_' + response.status, message: response.statusText || 'Request failed', requestId: newId() };
  }
}
