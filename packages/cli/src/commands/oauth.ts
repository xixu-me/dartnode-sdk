import { Command } from 'commander';
import {
  ALTERNATE_AUTHORIZE_URL,
  DartNodeOAuth,
  DEFAULT_AUTHORIZE_URL,
  redactToken,
  SCOPES,
} from '@xixu-me/dartnode-sdk';
import { assertValidProfileName } from '../config/store.js';
import type { CliContext } from '../context.js';
import { CliError, ExitCode } from '../errors.js';
import { renderKeyValue, renderTable } from '../output/format.js';

async function resolveSecretArg(
  ctx: CliContext,
  flagValue: string | undefined,
  envVar: string,
  label: string,
  flagName: string,
): Promise<string> {
  const fromFlag = flagValue?.trim();
  if (fromFlag) return fromFlag;
  const fromEnv = ctx.env[envVar]?.trim();
  if (fromEnv) return fromEnv;
  if (!ctx.interactive) {
    throw new CliError(
      `Missing ${label}.`,
      ExitCode.USAGE,
      `Pass \`${flagName} <value>\` or set the ${envVar} environment variable.`,
    );
  }
  return (
    await ctx.prompts.password({
      message: `Enter ${label}:`,
      validate: (v) => (v.trim() ? true : `${label} cannot be empty.`),
    })
  ).trim();
}

export function createOAuthCommand(ctx: CliContext): Command {
  const oauth = new Command('oauth').description(
    'OAuth 2.0 Authorization Code helpers (build consent URLs, exchange/refresh tokens)',
  );

  oauth
    .command('scopes')
    .description('List all documented DartNode API scopes')
    .action(() => {
      const entries = Object.entries(SCOPES);
      ctx.print({
        jsonValue: { scopes: SCOPES },
        quietValues: entries.map(([k]) => k),
        renderHuman: () =>
          renderTable(
            [
              { key: 'scope', header: 'SCOPE' },
              { key: 'description', header: 'DESCRIPTION' },
            ],
            entries.map(([scope, description]) => ({ scope, description })),
            ctx.colors,
          ),
      });
    });

  oauth
    .command('authorize-url')
    .description('Generate an OAuth 2.0 authorization URL with a random CSRF state')
    .requiredOption('--client-id <id>', 'OAuth client_id (dna_…)')
    .requiredOption('--redirect-uri <uri>', 'Registered redirect URI')
    .option('--scope <scopes>', 'Space- or comma-separated scopes')
    .option('--state <token>', 'Custom CSRF state (auto-generated if omitted)')
    .option(
      '--alternate-endpoint',
      `Use ${ALTERNATE_AUTHORIZE_URL} instead of ${DEFAULT_AUTHORIZE_URL}`,
    )
    .action(
      (opts: {
        clientId: string;
        redirectUri: string;
        scope?: string;
        state?: string;
        alternateEndpoint?: boolean;
      }) => {
        const client = ctx.createOAuthClient({
          clientId: opts.clientId,
          redirectUri: opts.redirectUri,
          authorizeURL: opts.alternateEndpoint ? ALTERNATE_AUTHORIZE_URL : DEFAULT_AUTHORIZE_URL,
        });
        const state = opts.state ?? DartNodeOAuth.generateState();
        const scopes = opts.scope
          ? opts.scope
              .split(/[\s,]+/)
              .map((s) => s.trim())
              .filter(Boolean)
          : undefined;
        const url = client.getAuthorizationUrl({ scopes, state });

        ctx.print({
          jsonValue: { url, state, scopes: scopes ?? [] },
          quietValues: [url],
          renderHuman: () =>
            renderKeyValue(
              [
                ['Authorize URL', ctx.colors.cyan(url)],
                ['CSRF State', state],
              ],
              ctx.colors,
            ),
        });
      },
    );

  oauth
    .command('exchange')
    .description('Exchange an authorization code (dnc_…) for access & refresh tokens')
    .requiredOption('--code <code>', 'Authorization code (dnc_…)')
    .requiredOption('--client-id <id>', 'OAuth client_id (dna_…)')
    .option(
      '--client-secret <secret>',
      'OAuth client_secret (dns_…; or DARTNODE_OAUTH_CLIENT_SECRET)',
    )
    .requiredOption('--redirect-uri <uri>', 'Redirect URI matching Step 1')
    .option('--save-profile <name>', 'Save rotating OAuth tokens into a CLI profile')
    .option('--show-tokens', 'Print unredacted tokens even when `--save-profile` is set')
    .action(
      async (opts: {
        code: string;
        clientId: string;
        clientSecret?: string;
        redirectUri: string;
        saveProfile?: string;
        showTokens?: boolean;
      }) => {
        // Validate profile name BEFORE consuming the single-use authorization code!
        if (opts.saveProfile !== undefined) {
          assertValidProfileName(opts.saveProfile);
        }

        const clientSecret = await resolveSecretArg(
          ctx,
          opts.clientSecret,
          'DARTNODE_OAUTH_CLIENT_SECRET',
          'OAuth client_secret',
          '--client-secret',
        );

        const client = ctx.createOAuthClient({
          clientId: opts.clientId,
          clientSecret,
          redirectUri: opts.redirectUri,
        });

        const res = await ctx.withSpinner('Exchanging authorization code…', () =>
          client.exchangeCode({ code: opts.code }, { signal: ctx.signal }),
        );
        const tokens = DartNodeOAuth.toTokens(res);

        if (opts.saveProfile) {
          ctx.configStore.upsertProfile(
            opts.saveProfile,
            {
              token: undefined,
              oauth: {
                clientId: opts.clientId,
                clientSecret,
                ...tokens,
              },
            },
            { setActive: true },
          );
        }

        const redact = Boolean(opts.saveProfile && !opts.showTokens);
        const displayAccess = redact ? redactToken(res.access_token) : res.access_token;
        const displayRefresh = redact ? redactToken(res.refresh_token) : res.refresh_token;

        ctx.print({
          jsonValue: {
            access_token: displayAccess,
            refresh_token: displayRefresh,
            expires_in: res.expires_in,
            token_type: res.token_type,
            expires_at: new Date(tokens.expiresAt).toISOString(),
            ...(opts.saveProfile ? { saved_profile: opts.saveProfile } : {}),
          },
          quietValues: [opts.saveProfile && !opts.showTokens ? opts.saveProfile : res.access_token],
          renderHuman: () =>
            renderKeyValue(
              [
                ['Access Token', displayAccess],
                ['Refresh Token', displayRefresh],
                ['Expires In', `${res.expires_in}s (${new Date(tokens.expiresAt).toISOString()})`],
                ['Token Type', res.token_type],
                ...(opts.saveProfile ? [['Saved Profile', opts.saveProfile] as const] : []),
              ],
              ctx.colors,
            ),
        });
      },
    );

  oauth
    .command('refresh')
    .description('Refresh an OAuth access token using a refresh token (dnr_…)')
    .option('--refresh-token <token>', 'Refresh token (dnr_…; or DARTNODE_OAUTH_REFRESH_TOKEN)')
    .requiredOption('--client-id <id>', 'OAuth client_id (dna_…)')
    .option(
      '--client-secret <secret>',
      'OAuth client_secret (dns_…; or DARTNODE_OAUTH_CLIENT_SECRET)',
    )
    .option('--save-profile <name>', 'Persist rotated tokens into a CLI profile')
    .option('--show-tokens', 'Print unredacted tokens even when `--save-profile` is set')
    .action(
      async (opts: {
        refreshToken?: string;
        clientId: string;
        clientSecret?: string;
        saveProfile?: string;
        showTokens?: boolean;
      }) => {
        // Validate profile name BEFORE rotating/invalidating the refresh token!
        if (opts.saveProfile !== undefined) {
          assertValidProfileName(opts.saveProfile);
        }

        const refreshToken = await resolveSecretArg(
          ctx,
          opts.refreshToken,
          'DARTNODE_OAUTH_REFRESH_TOKEN',
          'OAuth refresh_token',
          '--refresh-token',
        );
        const clientSecret = await resolveSecretArg(
          ctx,
          opts.clientSecret,
          'DARTNODE_OAUTH_CLIENT_SECRET',
          'OAuth client_secret',
          '--client-secret',
        );

        const client = ctx.createOAuthClient({
          clientId: opts.clientId,
          clientSecret,
        });

        const res = await ctx.withSpinner('Refreshing OAuth token…', () =>
          client.refreshToken(refreshToken, { signal: ctx.signal }),
        );
        const tokens = DartNodeOAuth.toTokens(res);

        if (opts.saveProfile) {
          ctx.configStore.upsertProfile(opts.saveProfile, {
            token: undefined,
            oauth: {
              clientId: opts.clientId,
              clientSecret,
              ...tokens,
            },
          });
        }

        const redact = Boolean(opts.saveProfile && !opts.showTokens);
        const displayAccess = redact ? redactToken(res.access_token) : res.access_token;
        const displayRefresh = redact ? redactToken(res.refresh_token) : res.refresh_token;

        ctx.print({
          jsonValue: {
            access_token: displayAccess,
            refresh_token: displayRefresh,
            expires_in: res.expires_in,
            token_type: res.token_type,
            expires_at: new Date(tokens.expiresAt).toISOString(),
            ...(opts.saveProfile ? { saved_profile: opts.saveProfile } : {}),
          },
          quietValues: [opts.saveProfile && !opts.showTokens ? opts.saveProfile : res.access_token],
          renderHuman: () =>
            renderKeyValue(
              [
                ['Access Token', displayAccess],
                ['Refresh Token', displayRefresh],
                ['Expires In', `${res.expires_in}s (${new Date(tokens.expiresAt).toISOString()})`],
                ['Token Type', res.token_type],
                ...(opts.saveProfile ? [['Saved Profile', opts.saveProfile] as const] : []),
              ],
              ctx.colors,
            ),
        });
      },
    );

  return oauth;
}
