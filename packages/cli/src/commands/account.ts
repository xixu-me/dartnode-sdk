import { Command } from 'commander';
import type { CliContext } from '../context.js';
import { formatStatus, renderKeyValue } from '../output/format.js';

export function createAccountCommand(ctx: CliContext): Command {
  const account = new Command('account').description('Inspect DartNode account profile');

  account
    .command('get')
    .alias('info')
    .description('Retrieve account profile, verification status, and organization details')
    .action(async () => {
      const client = ctx.createClient();
      const data = await ctx.withSpinner('Fetching account profile…', () =>
        client.account.get({ signal: ctx.signal }),
      );

      ctx.print({
        jsonValue: data,
        quietValues: [data.id],
        renderHuman: () => {
          const c = ctx.colors;
          const location = [data.account.city, data.account.state, data.account.country]
            .filter(Boolean)
            .join(', ');
          return renderKeyValue(
            [
              ['ID', String(data.id)],
              ['Name', `${data.first_name} ${data.last_name}`.trim()],
              ['Profile Name', data.profile_name],
              ['Email', data.email],
              ['Verified', data.is_verified ? formatStatus('ok', c) : c.yellow('unverified')],
              ['2FA', data.two_factor_enabled ? formatStatus('enabled', c) : c.yellow('disabled')],
              ['Organization', `${data.account.name} (#${data.account.id})`],
              ['Location', location || '-'],
              ['Created', data.created_at],
            ],
            c,
          );
        },
      });
    });

  return account;
}
