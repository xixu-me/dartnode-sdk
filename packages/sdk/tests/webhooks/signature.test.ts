import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  assertValidWebhookSignature,
  computeWebhookSignature,
  constructWebhookEvent,
  timingSafeEqual,
  verifyWebhookSignature,
  WEBHOOK_HEADERS,
  WebhookVerificationError,
} from '../../src/index.js';

describe('Webhook signature verification', () => {
  const secret = 'whsec_test_secret_hash';
  const payload = JSON.stringify({
    id: 'evt_a1b2c3d4e5f6',
    type: 'service.provisioned',
    created_at: '2026-03-02T15:30:00+00:00',
    data: {
      service_id: 456,
      service_type: 'vps',
      status: 'active',
      hostname: 'my-server',
      plan: 1,
      region: 'us-dal',
    },
  });
  const timestamp = 1_700_000_000;
  const now = timestamp * 1000 + 30_000; // 30s later

  it('matches Node crypto HMAC-SHA256 reference implementation from official docs', async () => {
    const expected =
      'v1=' + createHmac('sha256', secret).update(`${timestamp}.${payload}`).digest('hex');

    const computed = await computeWebhookSignature(payload, timestamp, secret);
    expect(computed).toBe(expected);

    const valid = await verifyWebhookSignature({
      payload,
      signature: expected,
      timestamp: String(timestamp),
      secret,
      now,
    });
    expect(valid).toBe(true);
  });

  it('works with Uint8Array, ArrayBuffer, Buffer.subarray (non-zero byteOffset), and multibyte UTF-8', async () => {
    const utf8Payload = JSON.stringify({ msg: '你好 DartNode 🚀' });
    const bytes = Buffer.from(utf8Payload, 'utf8');
    // Slice inside a larger backing buffer to force non-zero byteOffset
    const padded = Buffer.concat([Buffer.from('XXXX'), bytes, Buffer.from('YYYY')]);
    const subarray = padded.subarray(4, 4 + bytes.length);
    expect(subarray.byteOffset).toBeGreaterThan(0);

    const signature = await computeWebhookSignature(subarray, timestamp, secret);

    expect(
      await verifyWebhookSignature({ payload: subarray, signature, timestamp, secret, now }),
    ).toBe(true);
    expect(
      await verifyWebhookSignature({ payload: utf8Payload, signature, timestamp, secret, now }),
    ).toBe(true);
    expect(
      await verifyWebhookSignature({
        payload: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
        signature,
        timestamp,
        secret,
        now,
      }),
    ).toBe(true);
  });

  it('rejects tampered payloads, malformed signatures, wrong secret, future/past replays, whitespace/hex timestamps, and negative toleranceSeconds', async () => {
    const signature = await computeWebhookSignature(payload, timestamp, secret);

    expect(
      await verifyWebhookSignature({ payload: `${payload} `, signature, timestamp, secret, now }),
    ).toBe(false);
    expect(
      await verifyWebhookSignature({ payload, signature, timestamp, secret: 'wrong', now }),
    ).toBe(false);
    expect(
      await verifyWebhookSignature({ payload, signature: 'v2=deadbeef', timestamp, secret, now }),
    ).toBe(false);

    // Past & future timestamps outside 300s window
    await expect(
      assertValidWebhookSignature({
        payload,
        signature,
        timestamp,
        secret,
        now: (timestamp + 301) * 1000,
      }),
    ).rejects.toBeInstanceOf(WebhookVerificationError);
    await expect(
      assertValidWebhookSignature({
        payload,
        signature,
        timestamp,
        secret,
        now: (timestamp - 301) * 1000,
      }),
    ).rejects.toBeInstanceOf(WebhookVerificationError);

    // Whitespace / hex / non-numeric timestamps are rejected even with toleranceSeconds: 0
    await expect(
      assertValidWebhookSignature({
        payload,
        signature,
        timestamp: '   ',
        secret,
        toleranceSeconds: 0,
      }),
    ).rejects.toBeInstanceOf(WebhookVerificationError);
    await expect(
      assertValidWebhookSignature({
        payload,
        signature,
        timestamp: '0x65f00000',
        secret,
        toleranceSeconds: 0,
      }),
    ).rejects.toBeInstanceOf(WebhookVerificationError);
    await expect(
      assertValidWebhookSignature({
        payload,
        signature,
        timestamp: -5,
        secret,
        toleranceSeconds: 0,
      }),
    ).rejects.toBeInstanceOf(WebhookVerificationError);

    // Negative or NaN toleranceSeconds must throw (never silently disable replay protection)
    await expect(
      assertValidWebhookSignature({
        payload,
        signature,
        timestamp,
        secret,
        toleranceSeconds: -1,
        now,
      }),
    ).rejects.toBeInstanceOf(WebhookVerificationError);
    await expect(
      assertValidWebhookSignature({
        payload,
        signature,
        timestamp,
        secret,
        toleranceSeconds: Number.NaN,
        now,
      }),
    ).rejects.toBeInstanceOf(WebhookVerificationError);

    // Disabling tolerance with explicit 0 allows older timestamps
    await expect(
      assertValidWebhookSignature({
        payload,
        signature,
        timestamp,
        secret,
        toleranceSeconds: 0,
        now: (timestamp + 3600) * 1000,
      }),
    ).resolves.toBeUndefined();
  });

  it('constructWebhookEvent verifies Headers, plain records, and string[] headers (IncomingHttpHeaders)', async () => {
    const signature = await computeWebhookSignature(payload, timestamp, secret);

    const eventFromRecord = await constructWebhookEvent({
      payload,
      headers: {
        'x-dartnode-signature': [signature],
        'x-dartnode-timestamp': [String(timestamp)],
        'x-dartnode-event': 'service.provisioned',
      },
      secret,
      now,
    });

    expect(eventFromRecord.type).toBe('service.provisioned');
    if (eventFromRecord.type === 'service.provisioned') {
      expect(eventFromRecord.data.service_id).toBe(456);
      expect(eventFromRecord.data.hostname).toBe('my-server');
    }

    const fetchHeaders = new Headers({
      [WEBHOOK_HEADERS.signature]: signature,
      [WEBHOOK_HEADERS.timestamp]: String(timestamp),
    });
    const eventFromHeaders = await constructWebhookEvent({
      payload: new TextEncoder().encode(payload),
      headers: fetchHeaders,
      secret,
      now,
    });
    expect(eventFromHeaders.id).toBe('evt_a1b2c3d4e5f6');
  });

  it('throws WebhookVerificationError on missing/whitespace headers or invalid JSON', async () => {
    await expect(
      constructWebhookEvent({ payload, headers: {}, secret, now }),
    ).rejects.toBeInstanceOf(WebhookVerificationError);

    await expect(
      constructWebhookEvent({
        payload,
        headers: { 'x-dartnode-signature': 'v1=abc', 'x-dartnode-timestamp': '   ' },
        secret,
        now,
      }),
    ).rejects.toBeInstanceOf(WebhookVerificationError);

    const badJson = '{not-json';
    const sig = await computeWebhookSignature(badJson, timestamp, secret);
    await expect(
      constructWebhookEvent({
        payload: badJson,
        headers: {
          [WEBHOOK_HEADERS.signature]: sig,
          [WEBHOOK_HEADERS.timestamp]: String(timestamp),
        },
        secret,
        now,
      }),
    ).rejects.toBeInstanceOf(WebhookVerificationError);
  });

  it('timingSafeEqual compares strings accurately including length mismatch and UTF-8', () => {
    expect(timingSafeEqual('abc', 'abc')).toBe(true);
    expect(timingSafeEqual('abc', 'abd')).toBe(false);
    expect(timingSafeEqual('abc', 'abcd')).toBe(false);
    expect(timingSafeEqual('你好', '你好')).toBe(true);
    expect(timingSafeEqual('你好', '你坏')).toBe(false);
  });
});
