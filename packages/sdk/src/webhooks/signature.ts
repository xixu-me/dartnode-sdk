import { DartNodeConfigError, WebhookVerificationError } from '../core/errors.js';
import type { WebhookEvent } from '../types/webhooks.js';

/** Header names used on webhook deliveries. */
export const WEBHOOK_HEADERS = Object.freeze({
  signature: 'X-DartNode-Signature',
  timestamp: 'X-DartNode-Timestamp',
  event: 'X-DartNode-Event',
} as const);

/** Documented replay-protection window: reject deliveries older than 5 minutes. */
export const DEFAULT_WEBHOOK_TOLERANCE_SECONDS = 300;

/** Raw request body. Always pass the exact bytes received – never re-serialised JSON. */
export type WebhookPayload = string | Uint8Array | ArrayBuffer;

/** Header bag: Fetch `Headers`, Node's `IncomingHttpHeaders`, or a plain record. */
export type WebhookHeaders = Headers | Record<string, string | string[] | undefined>;

export interface VerifyWebhookSignatureParams {
  payload: WebhookPayload;
  /** Value of `X-DartNode-Signature` (`v1=<hex>`). */
  signature: string;
  /** Value of `X-DartNode-Timestamp` (Unix seconds). */
  timestamp: string | number;
  /**
   * The signing secret returned when the webhook was created (referred to as
   * `secret_hash` in the DartNode signature format).
   */
  secret: string;
  /** Maximum accepted age in seconds. Default 300. Set to 0 to disable the check. */
  toleranceSeconds?: number | undefined;
  /** Current time in epoch ms (for testing). */
  now?: number | undefined;
}

export interface ConstructWebhookEventParams {
  payload: WebhookPayload;
  headers: WebhookHeaders;
  secret: string;
  toleranceSeconds?: number | undefined;
  now?: number | undefined;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function subtle(): SubtleCrypto {
  const s = globalThis.crypto?.subtle;
  if (!s) {
    throw new DartNodeConfigError(
      'Web Crypto API (crypto.subtle) is not available in this runtime.',
    );
  }
  return s;
}

function toBytes(payload: WebhookPayload): Uint8Array {
  if (typeof payload === 'string') return encoder.encode(payload);
  if (payload instanceof Uint8Array) return payload;
  return new Uint8Array(payload);
}

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('');
}

function parseV1SignatureBytes(signature: string): Uint8Array<ArrayBuffer> | undefined {
  const trimmed = signature.trim();
  if (!/^v1=[0-9a-fA-F]{64}$/.test(trimmed)) return undefined;
  const hex = trimmed.slice(3);
  const bytes = new Uint8Array(new ArrayBuffer(32));
  for (let i = 0; i < 32; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function buildSignedBytes(payload: WebhookPayload, timestamp: string): Uint8Array<ArrayBuffer> {
  const prefix = encoder.encode(`${timestamp}.`);
  const body = toBytes(payload);
  const signed = new Uint8Array(new ArrayBuffer(prefix.length + body.length));
  signed.set(prefix, 0);
  signed.set(body, prefix.length);
  return signed;
}

/**
 * Constant-time UTF-8 string comparison over encoded byte buffers without
 * out-of-bounds `NaN` branching. Note: returns `false` when encoded byte
 * lengths differ (length equality is still checked in constant work over `a`).
 */
export function timingSafeEqual(a: string, b: string): boolean {
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);
  const sameLength = aBytes.length === bBytes.length;
  const compareTarget = sameLength ? bBytes : aBytes;
  let diff = sameLength ? 0 : 1;
  for (let i = 0; i < aBytes.length; i++) {
    diff |= aBytes[i]! ^ compareTarget[i]!;
  }
  return diff === 0;
}

/**
 * Computes the signature for a payload:
 * `v1=HMAC-SHA256(timestamp + "." + payload, secret)` as lowercase hex.
 * Useful for tests and local webhook simulators.
 */
export async function computeWebhookSignature(
  payload: WebhookPayload,
  timestamp: string | number,
  secret: string,
): Promise<string> {
  const crypto = subtle();
  const key = await crypto.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signed = buildSignedBytes(payload, String(timestamp).trim());
  const mac = await crypto.sign('HMAC', key, signed);
  return `v1=${toHex(mac)}`;
}

function parseAndCheckTimestamp(
  timestamp: string | number,
  toleranceSeconds: number,
  now: number,
): string {
  if (!Number.isFinite(toleranceSeconds) || toleranceSeconds < 0) {
    throw new WebhookVerificationError('`toleranceSeconds` must be a non-negative finite number.');
  }

  let normalized: string;
  let ts: number;
  if (typeof timestamp === 'number') {
    if (!Number.isInteger(timestamp) || timestamp < 0) {
      throw new WebhookVerificationError('Invalid X-DartNode-Timestamp header.');
    }
    ts = timestamp;
    normalized = String(timestamp);
  } else {
    normalized = timestamp.trim();
    if (!/^\d+$/.test(normalized)) {
      throw new WebhookVerificationError('Invalid X-DartNode-Timestamp header.');
    }
    ts = Number(normalized);
    if (!Number.isSafeInteger(ts)) {
      throw new WebhookVerificationError('Invalid X-DartNode-Timestamp header.');
    }
  }

  if (toleranceSeconds > 0 && Math.abs(now / 1000 - ts) > toleranceSeconds) {
    throw new WebhookVerificationError(
      `Webhook timestamp is outside the ${toleranceSeconds}s tolerance window (possible replay).`,
    );
  }

  return normalized;
}

/**
 * Verifies a delivery's signature (via native `crypto.subtle.verify`) and
 * timestamp. Throws {@link WebhookVerificationError} with a descriptive
 * message on failure.
 */
export async function assertValidWebhookSignature(
  params: VerifyWebhookSignatureParams,
): Promise<void> {
  if (!params.secret) throw new WebhookVerificationError('Missing webhook secret.');
  if (!params.signature || params.signature.trim() === '') {
    throw new WebhookVerificationError('Missing X-DartNode-Signature header.');
  }
  if (
    params.timestamp === undefined ||
    (typeof params.timestamp === 'string' && params.timestamp.trim() === '')
  ) {
    throw new WebhookVerificationError('Missing X-DartNode-Timestamp header.');
  }

  const normalizedTs = parseAndCheckTimestamp(
    params.timestamp,
    params.toleranceSeconds ?? DEFAULT_WEBHOOK_TOLERANCE_SECONDS,
    params.now ?? Date.now(),
  );

  const sigBytes = parseV1SignatureBytes(params.signature);
  if (!sigBytes) {
    throw new WebhookVerificationError('Webhook signature mismatch.');
  }

  const crypto = subtle();
  const key = await crypto.importKey(
    'raw',
    encoder.encode(params.secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  const signed = buildSignedBytes(params.payload, normalizedTs);
  const valid = await crypto.verify('HMAC', key, sigBytes, signed);
  if (!valid) {
    throw new WebhookVerificationError('Webhook signature mismatch.');
  }
}

/** Returns `true` if the signature and timestamp are valid, `false` otherwise. */
export async function verifyWebhookSignature(
  params: VerifyWebhookSignatureParams,
): Promise<boolean> {
  try {
    await assertValidWebhookSignature(params);
    return true;
  } catch (error) {
    if (error instanceof WebhookVerificationError) return false;
    throw error;
  }
}

/** Case-insensitive header lookup across header bag shapes. */
export function getHeader(headers: WebhookHeaders, name: string): string | undefined {
  if (headers instanceof Headers) return headers.get(name) ?? undefined;
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) return Array.isArray(value) ? value[0] : value;
  }
  return undefined;
}

/**
 * Verifies a delivery using its headers and returns the parsed, typed event.
 *
 * ```ts
 * app.post('/webhooks/dartnode', express.raw({ type: '*\/*' }), async (req, res) => {
 *   const event = await constructWebhookEvent({ payload: req.body, headers: req.headers, secret });
 *   if (event.type === 'service.provisioned') console.log(event.data.hostname);
 *   res.sendStatus(200);
 * });
 * ```
 */
export async function constructWebhookEvent<E = WebhookEvent>(
  params: ConstructWebhookEventParams,
): Promise<E> {
  const signature = getHeader(params.headers, WEBHOOK_HEADERS.signature)?.trim();
  const timestamp = getHeader(params.headers, WEBHOOK_HEADERS.timestamp)?.trim();
  if (!signature) throw new WebhookVerificationError('Missing X-DartNode-Signature header.');
  if (!timestamp) throw new WebhookVerificationError('Missing X-DartNode-Timestamp header.');

  await assertValidWebhookSignature({
    payload: params.payload,
    signature,
    timestamp,
    secret: params.secret,
    toleranceSeconds: params.toleranceSeconds,
    now: params.now,
  });

  const text =
    typeof params.payload === 'string' ? params.payload : decoder.decode(toBytes(params.payload));
  try {
    return JSON.parse(text) as E;
  } catch (error) {
    throw new WebhookVerificationError('Webhook payload is not valid JSON.', { cause: error });
  }
}
