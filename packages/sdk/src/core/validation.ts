import { DartNodeValidationError } from './errors.js';

/**
 * Validators enforce only constraints that are explicitly stated in the
 * official DartNode API documentation. They exist to fail fast locally –
 * especially for write operations, which are limited to 5 req/min.
 */

export function assertPositiveInteger(param: string, value: unknown): asserts value is number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new DartNodeValidationError(
      param,
      `expected a positive integer, received ${describe(value)}.`,
    );
  }
}

export function assertNonNegativeInteger(param: string, value: unknown): asserts value is number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new DartNodeValidationError(
      param,
      `expected a non-negative integer, received ${describe(value)}.`,
    );
  }
}

export function assertNonEmptyString(param: string, value: unknown): asserts value is string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new DartNodeValidationError(
      param,
      `expected a non-empty string, received ${describe(value)}.`,
    );
  }
}

export function assertBoolean(param: string, value: unknown): asserts value is boolean {
  if (typeof value !== 'boolean') {
    throw new DartNodeValidationError(param, `expected a boolean, received ${describe(value)}.`);
  }
}

export function assertOneOf<T>(
  param: string,
  value: unknown,
  allowed: readonly T[],
): asserts value is T {
  if (!allowed.includes(value as T)) {
    throw new DartNodeValidationError(
      param,
      `expected one of ${allowed.map((v) => JSON.stringify(v)).join(', ')}, received ${describe(value)}.`,
    );
  }
}

/** Resource identifiers (path params) – a positive integer or a non-empty string. */
export function assertId(param: string, value: unknown): asserts value is number | string {
  if (typeof value === 'number') return assertPositiveInteger(param, value);
  return assertNonEmptyString(param, value);
}

/** `page` ≥ 1 and `per_page` in 1..100 ("Results per page (max 100)"). */
export function assertPagination(
  params: { page?: number | undefined; per_page?: number | undefined } | undefined,
): void {
  if (!params) return;
  if (params.page !== undefined) assertPositiveInteger('page', params.page);
  if (params.per_page !== undefined) {
    assertPositiveInteger('per_page', params.per_page);
    if (params.per_page > 100) {
      throw new DartNodeValidationError('per_page', `maximum is 100, received ${params.per_page}.`);
    }
  }
}

/** "New hostname (1-255 chars, alphanumeric with dots/dashes)". */
export function assertHostname(param: string, value: unknown): asserts value is string {
  assertNonEmptyString(param, value);
  if (value.length > 255 || !/^[A-Za-z0-9.-]+$/.test(value)) {
    throw new DartNodeValidationError(
      param,
      'must be 1-255 characters and contain only letters, digits, dots and dashes.',
    );
  }
}

/** "HTTPS endpoint URL that will receive events". */
export function assertHttpsUrl(param: string, value: unknown): asserts value is string {
  assertNonEmptyString(param, value);
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new DartNodeValidationError(param, `expected a valid URL, received ${describe(value)}.`);
  }
  if (parsed.protocol !== 'https:') {
    throw new DartNodeValidationError(param, 'must be an HTTPS URL.');
  }
}

function describe(value: unknown): string {
  if (typeof value === 'string') return JSON.stringify(value);
  if (value === undefined) return 'undefined';
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}
