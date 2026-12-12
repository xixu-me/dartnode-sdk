import { DartNodeAbortError, DartNodeValidationError } from './errors.js';

/** Any JSON-serialisable value. */
export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/** A JSON object. Used for responses whose schema is not published by DartNode. */
export interface JsonObject {
  [key: string]: JsonValue;
}

/**
 * A string union that still accepts arbitrary strings, preserving editor
 * autocompletion for the documented values while remaining forward-compatible
 * with values DartNode may add later.
 */
export type LiteralUnion<T extends string> = T | (string & Record<never, never>);

/** Primitive types accepted in query strings. */
export type QueryValue = string | number | boolean | null | undefined;
export type QueryParams = Record<string, QueryValue | readonly QueryValue[]>;

/** Abort-aware `setTimeout` promise. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DartNodeAbortError(undefined, { cause: signal.reason }));
      return;
    }
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new DartNodeAbortError(undefined, { cause: signal?.reason }));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

/**
 * Serialises query params. `undefined`/`null` are omitted; booleans are sent
 * as `1`/`0` (accepted by virtually every PHP/Laravel-style backend, unlike
 * the literal strings `"true"`/`"false"`); arrays repeat the key.
 */
export function buildQueryString(params: QueryParams | undefined): string {
  if (!params) return '';
  const search = new URLSearchParams();
  for (const [key, raw] of Object.entries(params)) {
    const values = Array.isArray(raw) ? (raw as readonly QueryValue[]) : [raw as QueryValue];
    for (const value of values) {
      if (value === undefined || value === null) continue;
      search.append(key, typeof value === 'boolean' ? (value ? '1' : '0') : String(value));
    }
  }
  const qs = search.toString();
  return qs ? `?${qs}` : '';
}

/** Appends query parameters to a URL without duplicating `?`. */
export function appendQueryString(url: string, params: QueryParams | undefined): string {
  const qs = buildQueryString(params);
  if (!qs) return url;
  return url.includes('?') ? `${url}&${qs.slice(1)}` : `${url}${qs}`;
}

/**
 * Tagged template that URI-encodes every interpolated path segment and rejects
 * dot-segments (`.` / `..`) that could trigger URL path traversal.
 */
export function path(strings: TemplateStringsArray, ...values: (string | number)[]): string {
  return strings.reduce((acc, str, i) => {
    if (i >= values.length) return acc + str;
    const raw = String(values[i]);
    if (raw === '.' || raw === '..') {
      throw new DartNodeValidationError('path', 'path segment cannot be "." or "..".');
    }
    return acc + str + encodeURIComponent(raw);
  }, '');
}

/** Strips trailing `/` characters in linear time without regex backtracking. */
export function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return end === value.length ? value : value.slice(0, end);
}

/** Strips leading `/` characters in linear time without regex backtracking. */
export function stripLeadingSlashes(value: string): string {
  let start = 0;
  while (start < value.length && value.charCodeAt(start) === 47) {
    start += 1;
  }
  return start === 0 ? value : value.slice(start);
}

/**
 * Joins a base URL and a relative API path, enforcing that the resulting URL
 * stays strictly within `baseURL`'s origin and path prefix (preventing SSRF
 * and `..` path traversal).
 */
export function joinURL(baseURL: string, urlPath: string): string {
  const trimmed = urlPath.trim();
  if (/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(trimmed) || trimmed.startsWith('//')) {
    throw new DartNodeValidationError(
      'path',
      'absolute or protocol-relative URLs are not permitted; pass a path relative to baseURL.',
    );
  }

  const normalizedBase = stripTrailingSlashes(baseURL);
  const base = new URL(`${normalizedBase}/`);
  const relative = stripLeadingSlashes(trimmed);
  const resolved = new URL(relative, base);

  const basePathNoSlash = stripTrailingSlashes(base.pathname);
  const withinPrefix =
    basePathNoSlash === '' ||
    resolved.pathname === basePathNoSlash ||
    resolved.pathname.startsWith(`${basePathNoSlash}/`);

  if (resolved.origin !== base.origin || !withinPrefix) {
    throw new DartNodeValidationError('path', `resolved path escapes baseURL "${normalizedBase}".`);
  }

  return stripTrailingSlashes(resolved.toString()) === normalizedBase
    ? normalizedBase + resolved.search
    : resolved.toString();
}

/** Reads an environment variable in Node-like runtimes; returns `undefined` elsewhere. */
export function readEnv(name: string): string | undefined {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  const value = proc?.env?.[name];
  return value === undefined || value.trim() === '' ? undefined : value.trim();
}

export function isNodeLike(): boolean {
  const proc = (globalThis as { process?: { versions?: { node?: string } } }).process;
  return typeof proc?.versions?.node === 'string';
}

/** Normalises a header bag (Headers, record, or tuple list) to a `Headers` instance. */
export function toHeaders(
  init: HeadersInit | Record<string, string | undefined> | undefined,
): Headers {
  if (init instanceof Headers) return new Headers(init);
  const headers = new Headers();
  if (!init) return headers;
  if (Array.isArray(init)) {
    for (const [k, v] of init) headers.set(k, v);
    return headers;
  }
  for (const [k, v] of Object.entries(init)) {
    if (v !== undefined) headers.set(k, v);
  }
  return headers;
}
