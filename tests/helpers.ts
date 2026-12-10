import type { FetchLike } from '../src/core/http-client.js';

export interface CapturedRequest {
  url: string;
  method: string;
  headers: Headers;
  body: string | null;
  json: unknown;
}

export function jsonResponse(
  body: unknown,
  init: { status?: number; headers?: Record<string, string> } = {},
): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { 'Content-Type': 'application/json', ...init.headers },
  });
}

export function successResponse(
  data: unknown,
  init: { status?: number; headers?: Record<string, string> } = {},
): Response {
  return jsonResponse({ success: true, data }, init);
}

export function errorResponse(
  message: string,
  status: number,
  headers?: Record<string, string>,
): Response {
  return jsonResponse({ success: false, message }, { status, ...(headers ? { headers } : {}) });
}

export function createMockFetch(
  handlers: Array<
    Response | Error | ((req: CapturedRequest, init: RequestInit) => Response | Promise<Response>)
  >,
): { fetch: FetchLike; calls: CapturedRequest[] } {
  const calls: CapturedRequest[] = [];
  let index = 0;

  const fetch: FetchLike = async (input, init) => {
    const bodyText = typeof init.body === 'string' ? init.body : null;
    let parsedJson: unknown = undefined;
    if (bodyText) {
      try {
        parsedJson = JSON.parse(bodyText) as unknown;
      } catch {
        parsedJson = undefined;
      }
    }
    const captured: CapturedRequest = {
      url: input,
      method: (init.method ?? 'GET').toUpperCase(),
      headers: new Headers(init.headers),
      body: bodyText,
      json: parsedJson,
    };
    calls.push(captured);

    const handler = handlers[Math.min(index, handlers.length - 1)];
    index += 1;
    if (!handler) throw new Error('No mock fetch handler registered.');
    if (handler instanceof Error) throw handler;
    if (typeof handler === 'function') return handler(captured, init);
    return handler.clone();
  };

  return { fetch, calls };
}
