import { Command } from 'commander';
import type { HttpMethod, QueryParams } from '@xixu-me/dartnode-sdk';
import type { CliContext } from '../context.js';
import { CliError, ExitCode } from '../errors.js';

const METHODS: readonly HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

function parseKeyValuePairs(pairs: string[], label: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx <= 0) {
      throw new CliError(`Invalid ${label} "${pair}". Expected key=value format.`, ExitCode.USAGE);
    }
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1);
    if (!key) {
      throw new CliError(`Invalid ${label} "${pair}". Key cannot be empty.`, ExitCode.USAGE);
    }
    out[key] = val;
  }
  return out;
}

export function createApiCommand(ctx: CliContext): Command {
  return new Command('api')
    .description(
      'Make an authenticated request via the SDK transport (`client.request`) to any v1 path',
    )
    .argument('<method>', `HTTP method (${METHODS.join(', ')})`)
    .argument('<path>', 'Relative API path under /v1 (e.g. /account or /compute/123)')
    .option(
      '-q, --query <key=value>',
      'Query parameter (repeatable)',
      (v, prev: string[]) => [...prev, v],
      [] as string[],
    )
    .option(
      '-H, --header <key=value>',
      'Additional request header (repeatable)',
      (v, prev: string[]) => [...prev, v],
      [] as string[],
    )
    .option('-d, --data <json>', 'JSON request body')
    .action(
      async (
        methodRaw: string,
        apiPath: string,
        opts: { query: string[]; header: string[]; data?: string },
      ) => {
        const method = methodRaw.toUpperCase() as HttpMethod;
        if (!METHODS.includes(method)) {
          throw new CliError(
            `Unsupported HTTP method "${methodRaw}". Expected one of: ${METHODS.join(', ')}.`,
            ExitCode.USAGE,
          );
        }

        const query: QueryParams | undefined =
          opts.query.length > 0 ? parseKeyValuePairs(opts.query, 'query parameter') : undefined;
        const headers =
          opts.header.length > 0 ? parseKeyValuePairs(opts.header, 'header') : undefined;

        let body: unknown;
        if (opts.data !== undefined) {
          try {
            body = JSON.parse(opts.data) as unknown;
          } catch {
            throw new CliError('Invalid JSON passed to `--data`.', ExitCode.USAGE);
          }
        }

        const client = ctx.createClient();
        const res = await ctx.withSpinner(`${method} ${apiPath}…`, () =>
          client
            .request(method, apiPath, {
              ...(query ? { query } : {}),
              ...(headers ? { headers } : {}),
              ...(body !== undefined ? { body } : {}),
              signal: ctx.signal,
            })
            .withResponse(),
        );

        ctx.print({
          jsonValue: res.data,
          quietValues: [String(res.status)],
          renderHuman: () => JSON.stringify(res.data, null, 2),
        });
      },
    );
}
