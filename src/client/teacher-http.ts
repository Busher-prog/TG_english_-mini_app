import { routes } from './generated/routes';
import { ApiError, newId } from './errors';
import type { ApiErrorBody, ApiTransport, ResponseBody } from './types';

/**
 * Teacher cabinet transport: same-origin requests, the Supabase session travels in cookies.
 * A 401 sends the teacher to the sign-in page and remembers where they were.
 */
export function createTeacherHttpTransport(baseUrl = '/api/v1'): ApiTransport {
  return {
    async call(op, args = {}) {
      const route = routes[op];
      let url = route.path.replace(/\{(\w+)\}/g, (_, n: string) => encodeURIComponent(String((args.path as Record<string, unknown> | undefined)?.[n] ?? '')));
      const query = new URLSearchParams();
      for (const [k, v] of Object.entries((args.query as Record<string, unknown> | undefined) ?? {})) if (v !== undefined && v !== '') query.set(k, String(v));
      if ([...query].length) url += `?${query}`;
      const headers: Record<string, string> = {};
      if (args.idempotencyKey) headers['Idempotency-Key'] = args.idempotencyKey;
      if (args.version !== undefined) headers['X-Version'] = String(args.version);
      if (args.body !== undefined) headers['Content-Type'] = 'application/json';
      const res = await fetch(baseUrl + url, {
        method: route.method,
        headers,
        body: args.body !== undefined ? JSON.stringify(args.body) : undefined,
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!res.ok) {
        const body = await errorBody(res);
        // No session, or sign-in not set up on this server: the sign-in page explains which.
        const toLogin = res.status === 401 || body.code === 'AUTH_NOT_CONFIGURED';
        if (toLogin && typeof window !== 'undefined' && !window.location.pathname.startsWith('/teacher/login')) {
          // A full load drops every cached answer of the previous session.
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination
          window.location.href = `/teacher/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
        }
        throw new ApiError(res.status, body);
      }
      return (await res.json()) as ResponseBody<typeof op>;
    },
  };
}

async function errorBody(res: Response): Promise<ApiErrorBody> {
  try {
    return (await res.json()) as ApiErrorBody;
  } catch {
    return { code: `HTTP_${res.status}`, message: res.statusText || 'Request failed', requestId: newId() };
  }
}
