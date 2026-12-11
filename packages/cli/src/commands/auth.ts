import { Command } from 'commander';
import { DEFAULT_BASE_URL, getTokenType, redactToken } from '@xixu-me/dartnode-sdk';
import { assertValidProfileName, validateBaseUrl } from '../config/store.js';
import type { CliContext } from '../context.js';
import { CliError, ExitCode } from '../errors.js';
import { formatStatus, renderKeyValue, renderTable } from '../output/format.js';
import { confirmDangerousAction } from '../prompts.js';

export function createAuthCommand(ctx: CliContext): Command {
  const auth = new Command('auth').description('Authenticate and manage DartNode API profiles');

  auth
    .command('login')
    .description(
      'Store and verify an API token (Service Key dnt_… or OAuth token dno_…; uses global --token / --base-url)',
    )
    .option('--no-verify', 'Skip live verification via GET /v1/account')
    .option('--no-activate', 'Save profile without making it the active profile')
    .action(async (opts: { verify: boolean; activate: boolean }) => {
      const profileName = ctx.getActiveProfileName();
      assertValidProfileName(profileName);

      let token = ctx.options.token?.trim();
      if (!token) {
        if (!ctx.interactive) {
          throw new CliError(
            'Missing `--token` in non-interactive mode.',
            ExitCode.USAGE,
            'Pass `--token <dnt_...>` or run `dartnode auth login` interactively in a terminal.',
          );
        }
        token = (
          await ctx.prompts.password({
            message: `Enter DartNode API token for profile "${profileName}" (dnt_… or dno_…):`,
            validate: (v) => (v.trim() ? true : 'Token cannot be empty.'),
          })
        ).trim();
      }

      const rawBaseUrl = ctx.options.baseUrl?.trim();
      const baseUrl = rawBaseUrl ? validateBaseUrl(rawBaseUrl) : undefined;
      const existingProfile = ctx.getActiveProfile().profile;
      const effectiveBaseUrl =
        baseUrl ?? existingProfile.baseUrl ?? ctx.env.DARTNODE_BASE_URL?.trim() ?? DEFAULT_BASE_URL;
      const tokenType = getTokenType(token) ?? 'unknown';

      let accountInfo: { id: number; email: string; name: string } | undefined;
      if (opts.verify) {
        const client = ctx.createClient({ token, baseUrl: effectiveBaseUrl });
        const account = await ctx.withSpinner('Verifying API token…', () =>
          client.account.get({ signal: ctx.signal }),
        );
        accountInfo = {
          id: account.id,
          email: account.email,
          name: `${account.first_name} ${account.last_name}`.trim(),
        };
      }

      ctx.configStore.upsertProfile(
        profileName,
        {
          token,
          oauth: undefined,
          ...(baseUrl ? { baseUrl } : {}),
        },
        { setActive: opts.activate },
      );

      ctx.print({
        jsonValue: {
          profile: profileName,
          active: opts.activate,
          token: redactToken(token),
          token_type: tokenType,
          base_url: effectiveBaseUrl,
          config_path: ctx.configStore.filePath,
          ...(accountInfo ? { account: accountInfo } : {}),
        },
        quietValues: [profileName],
        renderHuman: () => {
          const c = ctx.colors;
          const rows: Array<readonly [string, string]> = [
            ['Profile', c.bold(profileName) + (opts.activate ? c.green(' (active)') : '')],
            ['Token', `${redactToken(token)} (${tokenType})`],
            ['Base URL', effectiveBaseUrl],
            ['Config', ctx.configStore.filePath],
          ];
          if (accountInfo) {
            rows.push([
              'Account',
              `${accountInfo.name} <${accountInfo.email}> (#${accountInfo.id})`,
            ]);
          }
          return `${c.green('✓')} Authenticated successfully.\n\n${renderKeyValue(rows, c)}`;
        },
      });
    });

  auth
    .command('logout [profile]')
    .description('Remove stored credentials for a profile')
    .action(async (profileArg?: string) => {
      const target = profileArg ?? ctx.getActiveProfileName();
      assertValidProfileName(target);

      await confirmDangerousAction({
        warning: `This will remove stored credentials for profile "${target}" from ${ctx.configStore.filePath}.`,
        prompt: `Remove profile "${target}"?`,
        yes: ctx.yes,
        interactive: ctx.interactive,
        prompts: ctx.prompts,
        onWarning: (m) => ctx.warn(m),
      });

      const { deleted, config } = ctx.configStore.deleteProfile(target);
      if (!deleted) {
        throw new CliError(`Profile "${target}" is not configured.`, ExitCode.NOT_FOUND);
      }

      ctx.print({
        jsonValue: { removed: target, active_profile: config.activeProfile },
        quietValues: [target],
        renderHuman: () =>
          `${ctx.colors.green('✓')} Removed profile "${target}". Active profile: ${ctx.colors.bold(config.activeProfile)}`,
      });
    });

  auth
    .command('status')
    .description('Display active authentication source, profile, and live verification')
    .option('--offline', 'Do not verify token against the live API')
    .action(async (opts: { offline?: boolean }) => {
      const resolved = ctx.resolveAuth();
      const tokenType = resolved.token ? (getTokenType(resolved.token) ?? 'unknown') : 'none';
      let verified: { id: number; email: string; name: string } | undefined;

      if (!opts.offline && resolved.source !== 'none') {
        const client = ctx.createClient();
        const account = await ctx.withSpinner('Checking authentication…', () =>
          client.account.get({ signal: ctx.signal }),
        );
        verified = {
          id: account.id,
          email: account.email,
          name: `${account.first_name} ${account.last_name}`.trim(),
        };
      }

      ctx.print({
        jsonValue: {
          authenticated: resolved.source !== 'none',
          profile: resolved.profileName,
          source: resolved.source,
          token: resolved.token ? redactToken(resolved.token) : null,
          token_type: tokenType,
          base_url: resolved.baseUrl,
          config_path: ctx.configStore.filePath,
          ...(verified ? { account: verified } : {}),
        },
        quietValues: [resolved.profileName],
        renderHuman: () => {
          const c = ctx.colors;
          const entries: Array<readonly [string, string]> = [
            ['Profile', c.bold(resolved.profileName)],
            [
              'Status',
              resolved.source === 'none'
                ? formatStatus('unauthenticated', c)
                : formatStatus('ok', c),
            ],
            ['Source', resolved.source],
            [
              'Token',
              resolved.token ? `${redactToken(resolved.token)} (${tokenType})` : c.dim('(not set)'),
            ],
            ['Base URL', resolved.baseUrl],
            ['Config', ctx.configStore.filePath],
          ];
          if (verified) {
            entries.push(['Account', `${verified.name} <${verified.email}> (#${verified.id})`]);
          }
          return renderKeyValue(entries, c);
        },
      });
    });

  auth
    .command('profiles')
    .alias('list')
    .description('List all configured authentication profiles')
    .action(() => {
      const config = ctx.configStore.load();
      const names = Object.keys(config.profiles).sort();
      const items = names.map((name) => {
        const p = config.profiles[name]!;
        const authType = p.oauth ? 'oauth' : p.token ? (getTokenType(p.token) ?? 'token') : 'none';
        const masked = p.oauth
          ? redactToken(p.oauth.accessToken)
          : p.token
            ? redactToken(p.token)
            : '-';
        return {
          name,
          active: name === config.activeProfile,
          auth_type: authType,
          token: masked,
          base_url: p.baseUrl ?? DEFAULT_BASE_URL,
        };
      });

      ctx.print({
        jsonValue: { active_profile: config.activeProfile, profiles: items },
        quietValues: names,
        renderHuman: () =>
          renderTable(
            [
              { key: 'marker', header: '' },
              { key: 'name', header: 'PROFILE' },
              { key: 'auth_type', header: 'TYPE' },
              { key: 'token', header: 'TOKEN' },
              { key: 'base_url', header: 'BASE URL' },
            ],
            items.map((item) => ({
              marker: item.active ? ctx.colors.green('*') : ' ',
              name: item.active ? ctx.colors.bold(item.name) : item.name,
              auth_type: item.auth_type,
              token: item.token,
              base_url: item.base_url,
            })),
            ctx.colors,
          ),
      });
    });

  auth
    .command('switch [profile]')
    .alias('use')
    .description('Switch the active profile')
    .action(async (profileArg?: string) => {
      let target = profileArg?.trim();
      if (!target) {
        const config = ctx.configStore.load();
        const names = Object.keys(config.profiles).sort();
        if (names.length === 0) {
          throw new CliError(
            'No profiles configured yet.',
            ExitCode.USAGE,
            'Run `dartnode auth login` first.',
          );
        }
        if (!ctx.interactive) {
          throw new CliError(
            'Missing `<profile>` argument in non-interactive mode.',
            ExitCode.USAGE,
          );
        }
        target = await ctx.prompts.select({
          message: 'Select active DartNode profile:',
          choices: names.map((n) => ({
            name: n === config.activeProfile ? `${n} (current)` : n,
            value: n,
          })),
        });
      }

      ctx.configStore.switchProfile(target);
      ctx.print({
        jsonValue: { active_profile: target },
        quietValues: [target],
        renderHuman: () =>
          `${ctx.colors.green('✓')} Active profile switched to ${ctx.colors.bold(target)}.`,
      });
    });

  auth
    .command('whoami')
    .description('Print the currently authenticated DartNode account')
    .action(async () => {
      const client = ctx.createClient();
      const account = await ctx.withSpinner('Fetching account…', () =>
        client.account.get({ signal: ctx.signal }),
      );
      ctx.print({
        jsonValue: account,
        quietValues: [account.email],
        renderHuman: () =>
          `${ctx.colors.bold(`${account.first_name} ${account.last_name}`.trim())} <${account.email}> (id: ${account.id})`,
      });
    });

  return auth;
}
