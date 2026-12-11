import { readFileSync } from 'node:fs';
import { Command } from 'commander';
import {
  assertValidWebhookSignature,
  computeWebhookSignature,
  WEBHOOK_EVENT_TYPES,
  type WebhookEventSubscription,
} from '@xixu-me/dartnode-sdk';
import { parseNonNegativeInt, type CliContext } from '../context.js';
import { CliError, ExitCode } from '../errors.js';
import { renderKeyValue, renderTable } from '../output/format.js';
import { confirmDangerousAction } from '../prompts.js';

function parseWebhookId(raw: string): number | string {
  const trimmed = raw.trim();
  if (/^\d+$/.test(trimmed)) {
    const n = Number(trimmed);
    if (Number.isSafeInteger(n) && n >= 1) return n;
  }
  return trimmed;
}

function splitEvents(rawValues: string[]): WebhookEventSubscription[] {
  return rawValues
    .flatMap((v) => v.split(','))
    .map((v) => v.trim())
    .filter(Boolean);
}

async function readPayloadInput(
  ctx: CliContext,
  payload?: string,
  payloadFile?: string,
): Promise<string | Uint8Array> {
  if (payload !== undefined && payloadFile !== undefined) {
    throw new CliError('Pass either `--payload` or `--payload-file`, not both.', ExitCode.USAGE);
  }
  if (payloadFile === '-') {
    return ctx.readStdin();
  }
  if (payloadFile !== undefined) {
    try {
      return readFileSync(payloadFile);
    } catch (error) {
      throw new CliError(
        `Failed to read payload file "${payloadFile}": ${error instanceof Error ? error.message : String(error)}`,
        ExitCode.USAGE,
      );
    }
  }
  if (payload !== undefined) return payload;
  if (!ctx.stdin.isTTY) {
    const piped = await ctx.readStdin();
    if (piped.byteLength > 0) return piped;
  }
  throw new CliError(
    'Provide `--payload <raw>`, `--payload-file <path>` (`-` for stdin), or pipe the raw body via stdin.',
    ExitCode.USAGE,
  );
}

async function resolveWebhookSecret(ctx: CliContext, flagSecret?: string): Promise<string> {
  const fromFlag = flagSecret?.trim();
  if (fromFlag) return fromFlag;
  const fromEnv = ctx.env.DARTNODE_WEBHOOK_SECRET?.trim();
  if (fromEnv) return fromEnv;
  if (!ctx.interactive) {
    throw new CliError(
      'Missing webhook signing secret.',
      ExitCode.USAGE,
      'Pass `--secret <secret>` or set the DARTNODE_WEBHOOK_SECRET environment variable.',
    );
  }
  return (
    await ctx.prompts.password({
      message: 'Enter webhook signing secret:',
      validate: (v) => (v.trim() ? true : 'Secret cannot be empty.'),
    })
  ).trim();
}

export function createWebhooksCommand(ctx: CliContext): Command {
  const webhooks = new Command('webhooks')
    .alias('webhook')
    .description('Manage webhook endpoints and test/verify HMAC-SHA256 signatures');

  webhooks
    .command('list')
    .alias('ls')
    .description('List configured webhook endpoints')
    .action(async () => {
      const client = ctx.createClient();
      const res = await ctx.withSpinner('Fetching webhooks…', () =>
        client.webhooks.list({ signal: ctx.signal }),
      );
      const rows = res.webhooks.map((w) => ({
        id: String(w.id ?? '-'),
        name: String(w.name ?? '-'),
        url: String(w.url ?? '-'),
        events: Array.isArray(w.events) ? w.events.map(String).join(', ') : '-',
      }));

      ctx.print({
        jsonValue: res,
        quietValues: rows.map((r) => r.id),
        renderHuman: () =>
          renderTable(
            [
              { key: 'id', header: 'ID', align: 'right' },
              { key: 'name', header: 'NAME' },
              { key: 'url', header: 'URL' },
              { key: 'events', header: 'EVENTS' },
            ],
            rows,
            ctx.colors,
          ),
      });
    });

  webhooks
    .command('get <id>')
    .alias('show')
    .description('Get webhook detail and recent deliveries')
    .action(async (idRaw: string) => {
      const id = parseWebhookId(idRaw);
      const client = ctx.createClient();
      const res = await ctx.withSpinner(`Fetching webhook ${id}…`, () =>
        client.webhooks.get(id, { signal: ctx.signal }),
      );

      ctx.print({
        jsonValue: res,
        quietValues: [String(id)],
        renderHuman: () => JSON.stringify(res, null, 2),
      });
    });

  webhooks
    .command('events')
    .description('List available webhook event types')
    .option('--offline', 'Show built-in documented event types without calling the API')
    .action(async (opts: { offline?: boolean }) => {
      let eventTypes: Record<string, string>;
      if (opts.offline) {
        eventTypes = { ...WEBHOOK_EVENT_TYPES };
      } else {
        const client = ctx.createClient();
        const res = await ctx.withSpinner('Fetching webhook event types…', () =>
          client.webhooks.listEventTypes({ signal: ctx.signal }),
        );
        eventTypes = res.event_types;
      }

      const entries = Object.entries(eventTypes);
      ctx.print({
        jsonValue: { event_types: eventTypes },
        quietValues: entries.map(([k]) => k),
        renderHuman: () =>
          renderTable(
            [
              { key: 'event', header: 'EVENT TYPE' },
              { key: 'description', header: 'DESCRIPTION' },
            ],
            entries.map(([event, description]) => ({ event, description })),
            ctx.colors,
          ),
      });
    });

  webhooks
    .command('create')
    .description('Create a new webhook endpoint (displays one-time signing secret)')
    .option('--name <name>', 'Display name for the webhook')
    .option('--url <https-url>', 'HTTPS endpoint URL receiving deliveries')
    .option(
      '--event <type>',
      'Event type to subscribe to (repeatable or comma-separated; use "*" for all)',
      (v, prev: string[]) => [...prev, v],
      [] as string[],
    )
    .action(async (opts: { name?: string; url?: string; event: string[] }) => {
      let name = opts.name?.trim();
      let url = opts.url?.trim();
      let events = splitEvents(opts.event);

      if (!name || !url || events.length === 0) {
        if (!ctx.interactive) {
          throw new CliError(
            'Missing required options (`--name`, `--url`, `--event`) in non-interactive mode.',
            ExitCode.USAGE,
          );
        }
        if (!name) {
          name = (
            await ctx.prompts.input({
              message: 'Webhook display name:',
              validate: (v) => (v.trim() ? true : 'Name is required.'),
            })
          ).trim();
        }
        if (!url) {
          url = (
            await ctx.prompts.input({
              message: 'HTTPS endpoint URL:',
              validate: (v) => (v.trim().startsWith('https://') ? true : 'Must be an HTTPS URL.'),
            })
          ).trim();
        }
        if (events.length === 0) {
          events = await ctx.prompts.checkbox<WebhookEventSubscription>({
            message: 'Select events to subscribe to:',
            choices: [
              { name: '* (All events)', value: '*' },
              ...Object.entries(WEBHOOK_EVENT_TYPES).map(([ev, desc]) => ({
                name: `${ev} — ${desc}`,
                value: ev as WebhookEventSubscription,
              })),
            ],
          });
          if (events.length === 0) {
            throw new CliError('At least one event must be selected.', ExitCode.USAGE);
          }
        }
      }

      const client = ctx.createClient();
      const res = await ctx.withSpinner('Creating webhook…', () =>
        client.webhooks.create({ name: name!, url: url!, events }, { signal: ctx.signal }),
      );

      ctx.print({
        jsonValue: res,
        quietValues: [String(res.webhook.id)],
        renderHuman: () => {
          const c = ctx.colors;
          return (
            `${c.green('✓')} Webhook created.\n\n` +
            renderKeyValue(
              [
                ['ID', String(res.webhook.id)],
                ['Secret', c.yellow(res.webhook.secret)],
                ['Note', 'Store this secret securely — it is only returned at creation time.'],
              ],
              c,
            )
          );
        },
      });
    });

  webhooks
    .command('update <id>')
    .description('Update a webhook endpoint')
    .option('--name <name>', 'New display name')
    .option('--url <https-url>', 'New HTTPS endpoint URL')
    .option(
      '--event <type>',
      'Replace subscribed events (repeatable or comma-separated)',
      (v, prev: string[]) => [...prev, v],
      [] as string[],
    )
    .action(async (idRaw: string, opts: { name?: string; url?: string; event: string[] }) => {
      const id = parseWebhookId(idRaw);
      const events = splitEvents(opts.event);
      if (opts.name === undefined && opts.url === undefined && events.length === 0) {
        throw new CliError(
          'Provide at least one field to update (`--name`, `--url`, or `--event`).',
          ExitCode.USAGE,
        );
      }

      const client = ctx.createClient();
      const res = await ctx.withSpinner(`Updating webhook ${id}…`, () =>
        client.webhooks.update(
          id,
          {
            ...(opts.name !== undefined ? { name: opts.name } : {}),
            ...(opts.url !== undefined ? { url: opts.url } : {}),
            ...(events.length > 0 ? { events } : {}),
          },
          { signal: ctx.signal },
        ),
      );

      ctx.print({
        jsonValue: res,
        quietValues: [String(id)],
        renderHuman: () => `${ctx.colors.green('✓')} Updated webhook ${id}.`,
      });
    });

  webhooks
    .command('delete <id>')
    .alias('rm')
    .description('Delete a webhook endpoint')
    .action(async (idRaw: string) => {
      const id = parseWebhookId(idRaw);
      await confirmDangerousAction({
        warning: `Deleting webhook ${id} stops all future event deliveries to that endpoint.`,
        prompt: `Delete webhook ${id}?`,
        yes: ctx.yes,
        interactive: ctx.interactive,
        prompts: ctx.prompts,
        onWarning: (m) => ctx.warn(m),
      });

      const client = ctx.createClient();
      const res = await ctx.withSpinner(`Deleting webhook ${id}…`, () =>
        client.webhooks.delete(id, { signal: ctx.signal }),
      );

      ctx.print({
        jsonValue: res ?? { deleted: true, id },
        quietValues: [String(id)],
        renderHuman: () => `${ctx.colors.green('✓')} Deleted webhook ${id}.`,
      });
    });

  webhooks
    .command('verify')
    .description('Verify an incoming webhook HMAC-SHA256 signature locally (offline)')
    .option('--payload <raw>', 'Raw request payload string')
    .option('--payload-file <path>', 'Path to raw request payload file (use "-" for stdin)')
    .requiredOption('--signature <sig>', 'Value of X-DartNode-Signature header (v1=<hex>)')
    .requiredOption('--timestamp <unix>', 'Value of X-DartNode-Timestamp header (Unix seconds)')
    .option('--secret <secret>', 'Webhook signing secret (or DARTNODE_WEBHOOK_SECRET env)')
    .option('--tolerance <seconds>', 'Replay tolerance in seconds (0 to disable)', '300')
    .action(
      async (opts: {
        payload?: string;
        payloadFile?: string;
        signature: string;
        timestamp: string;
        secret?: string;
        tolerance: string;
      }) => {
        const toleranceSeconds = parseNonNegativeInt(opts.tolerance, 'tolerance');
        const secret = await resolveWebhookSecret(ctx, opts.secret);
        const payload = await readPayloadInput(ctx, opts.payload, opts.payloadFile);
        await assertValidWebhookSignature({
          payload,
          signature: opts.signature,
          timestamp: opts.timestamp,
          secret,
          toleranceSeconds,
        });

        ctx.print({
          jsonValue: { valid: true, timestamp: opts.timestamp },
          quietValues: ['valid'],
          renderHuman: () => `${ctx.colors.green('✓')} Webhook signature is valid.`,
        });
      },
    );

  webhooks
    .command('sign')
    .description('Generate a test X-DartNode-Signature header locally (offline)')
    .option('--payload <raw>', 'Raw request payload string')
    .option('--payload-file <path>', 'Path to raw request payload file (use "-" for stdin)')
    .option('--secret <secret>', 'Webhook signing secret (or DARTNODE_WEBHOOK_SECRET env)')
    .option('--timestamp <unix>', 'Unix timestamp in seconds (defaults to current time)')
    .action(
      async (opts: {
        payload?: string;
        payloadFile?: string;
        secret?: string;
        timestamp?: string;
      }) => {
        const timestamp =
          opts.timestamp !== undefined
            ? String(parseNonNegativeInt(opts.timestamp, 'timestamp'))
            : String(Math.floor(Date.now() / 1000));
        const secret = await resolveWebhookSecret(ctx, opts.secret);
        const payload = await readPayloadInput(ctx, opts.payload, opts.payloadFile);
        const signature = await computeWebhookSignature(payload, timestamp, secret);

        ctx.print({
          jsonValue: { signature, timestamp },
          quietValues: [signature],
          renderHuman: () =>
            renderKeyValue(
              [
                ['X-DartNode-Signature', signature],
                ['X-DartNode-Timestamp', timestamp],
              ],
              ctx.colors,
            ),
        });
      },
    );

  return webhooks;
}
