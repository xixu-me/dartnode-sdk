import { Command } from 'commander';
import {
  POWER_ACTIONS,
  type ComputeInstanceSummary,
  type PowerAction,
} from '@xixu-me/dartnode-sdk';
import { parsePositiveInt, type CliContext } from '../context.js';
import { CliError, ExitCode } from '../errors.js';
import { formatOs, formatStatus, renderKeyValue, renderTable } from '../output/format.js';
import { confirmDangerousAction } from '../prompts.js';

export function createComputeCommand(ctx: CliContext): Command {
  const compute = new Command('compute')
    .alias('vm')
    .description('Manage cloud compute instances (VMs), power, console, and configuration');

  compute
    .command('list')
    .alias('ls')
    .description('List compute instances')
    .option('--status <status>', 'Filter by status (running, stopped, active, suspended, ...)')
    .option('--page <n>', 'Page number (default: 1)')
    .option('--per-page <n>', 'Results per page, max 100 (default: 25)')
    .option('--all', 'Automatically fetch all pages')
    .action(async (opts: { status?: string; page?: string; perPage?: string; all?: boolean }) => {
      const client = ctx.createClient();
      const pageNum = opts.page !== undefined ? parsePositiveInt(opts.page, 'page') : undefined;
      const perPage =
        opts.perPage !== undefined ? parsePositiveInt(opts.perPage, 'per-page') : undefined;
      const params = {
        ...(opts.status !== undefined ? { status: opts.status } : {}),
        ...(pageNum !== undefined ? { page: pageNum } : {}),
        ...(perPage !== undefined ? { per_page: perPage } : {}),
      };

      let items: ComputeInstanceSummary[];
      let jsonValue: unknown;

      if (opts.all) {
        items = await ctx.withSpinner('Fetching all compute instances…', () =>
          client.compute.list(params, { signal: ctx.signal }).toArray(),
        );
        jsonValue = { services: items, total: items.length };
      } else {
        const page = await ctx.withSpinner('Fetching compute instances…', () =>
          client.compute.list(params, { signal: ctx.signal }),
        );
        items = page.items;
        jsonValue = page.raw;
      }

      ctx.print({
        jsonValue,
        quietValues: items.map((vm) => vm.id),
        renderHuman: () =>
          renderTable(
            [
              { key: 'id', header: 'ID', align: 'right' },
              { key: 'hostname', header: 'HOSTNAME' },
              { key: 'status', header: 'POWER' },
              { key: 'service_status', header: 'BILLING' },
              { key: 'ip', header: 'PRIMARY IP' },
              { key: 'specs', header: 'SPECS' },
              { key: 'region', header: 'REGION' },
            ],
            items.map((vm) => ({
              id: String(vm.id),
              hostname: vm.hostname,
              status: formatStatus(vm.status, ctx.colors),
              service_status: formatStatus(vm.service_status, ctx.colors),
              ip: vm.primary_ip ?? '-',
              specs: `${vm.cpu.cores}c / ${vm.memory.total_mb}MB / ${vm.disk_gb}GB`,
              region: vm.region,
            })),
            ctx.colors,
          ),
      });
    });

  compute
    .command('get <sid>')
    .alias('show')
    .description('Get full details for a single compute instance')
    .action(async (sidRaw: string) => {
      const sid = parsePositiveInt(sidRaw, 'sid');
      const client = ctx.createClient();
      const vm = await ctx.withSpinner(`Fetching instance #${sid}…`, () =>
        client.compute.get(sid, { signal: ctx.signal }),
      );

      ctx.print({
        jsonValue: vm,
        quietValues: [vm.id],
        renderHuman: () => {
          const c = ctx.colors;
          const ipList =
            vm.ips.length > 0
              ? vm.ips
                  .map(
                    (ip) =>
                      `${ip.address} (${ip.type}${ip.is_primary ? ', primary' : ''}${ip.ptr ? `, ptr=${ip.ptr}` : ''})`,
                  )
                  .join('\n')
              : '-';

          return renderKeyValue(
            [
              ['ID', String(vm.id)],
              ['Hostname', c.bold(vm.hostname)],
              ['Power State', formatStatus(vm.status, c)],
              ['Service Status', formatStatus(vm.service_status, c)],
              ['Region', vm.region],
              ['OS', formatOs(vm.os)],
              ['CPU', `${vm.cpu.cores} cores (${vm.cpu.usage_percent}% used)`],
              [
                'Memory',
                `${vm.memory.used_mb}MB / ${vm.memory.total_mb}MB (${vm.memory.usage_percent}%)`,
              ],
              ['Disk', `${vm.disk_gb} GB`],
              [
                'Billing',
                `$${vm.billing.amount} / ${vm.billing.term_months}mo (next: ${vm.billing.next_payment})`,
              ],
              ['Created', vm.created_at],
              ['IPs', ipList],
            ],
            c,
          );
        },
      });
    });

  const runPowerAction = async (sidRaw: string, action: PowerAction): Promise<void> => {
    const sid = parsePositiveInt(sidRaw, 'sid');
    if (action === 'off' || action === 'reset') {
      const warning =
        action === 'off'
          ? `WARNING: "off" cuts power immediately (like pulling the plug) on instance #${sid} and may cause data loss. Consider \`dartnode compute shutdown ${sid}\` instead.`
          : `WARNING: "reset" performs a hard power cycle without graceful shutdown on instance #${sid}.`;
      await confirmDangerousAction({
        warning,
        prompt: `Send "${action}" to instance #${sid}?`,
        yes: ctx.yes,
        interactive: ctx.interactive,
        prompts: ctx.prompts,
        onWarning: (m) => ctx.warn(m),
      });
    }

    const client = ctx.createClient();
    const res = await ctx.withSpinner(`Sending "${action}" to instance #${sid}…`, () =>
      client.compute.power(sid, { action }, { signal: ctx.signal }),
    );

    ctx.print({
      jsonValue: res,
      quietValues: [res.action],
      renderHuman: () => `${ctx.colors.green('✓')} [${res.action}] ${res.message}`,
    });
  };

  compute
    .command('power <sid> <action>')
    .description(`Control instance power state (${POWER_ACTIONS.join(', ')})`)
    .action(async (sidRaw: string, actionRaw: string) => {
      if (!POWER_ACTIONS.includes(actionRaw as PowerAction)) {
        throw new CliError(
          `Invalid power action "${actionRaw}". Expected one of: ${POWER_ACTIONS.join(', ')}.`,
          ExitCode.USAGE,
        );
      }
      await runPowerAction(sidRaw, actionRaw as PowerAction);
    });

  compute
    .command('start <sid>')
    .description('Power on an instance (shorthand for `power <sid> on`)')
    .action((sidRaw: string) => runPowerAction(sidRaw, 'on'));

  compute
    .command('shutdown <sid>')
    .description('Graceful ACPI shutdown (recommended; shorthand for `power <sid> shutdown`)')
    .action((sidRaw: string) => runPowerAction(sidRaw, 'shutdown'));

  compute
    .command('stop <sid>')
    .description('Immediate hard power off (shorthand for `power <sid> off`)')
    .action((sidRaw: string) => runPowerAction(sidRaw, 'off'));

  compute
    .command('reset <sid>')
    .description('Hard reset / power cycle (shorthand for `power <sid> reset`)')
    .action((sidRaw: string) => runPowerAction(sidRaw, 'reset'));

  compute
    .command('wait <sid>')
    .description('Poll an instance until its power state matches `--status`')
    .option('--status <state>', 'Target power state', 'running')
    .option('--interval <ms>', 'Poll interval in milliseconds', '5000')
    .option('--wait-timeout <ms>', 'Maximum wait time in milliseconds', '600000')
    .action(
      async (sidRaw: string, opts: { status: string; interval: string; waitTimeout: string }) => {
        const sid = parsePositiveInt(sidRaw, 'sid');
        const intervalMs = parsePositiveInt(opts.interval, 'interval');
        const timeoutMs = parsePositiveInt(opts.waitTimeout, 'wait-timeout');
        const targetStatus = opts.status.trim();

        const client = ctx.createClient();
        const spinner = ctx
          .createSpinner(`Waiting for instance #${sid} to reach "${targetStatus}"…`)
          .start();
        try {
          const instance = await client.compute.waitFor(
            sid,
            (vm) => {
              spinner.update(
                `Waiting for instance #${sid} to reach "${targetStatus}" (current: ${vm.status})…`,
              );
              return vm.status === targetStatus;
            },
            { intervalMs, timeoutMs, signal: ctx.signal },
          );
          spinner.stop();

          ctx.print({
            jsonValue: instance,
            quietValues: [instance.id],
            renderHuman: () =>
              `${ctx.colors.green('✓')} Instance #${instance.id} (${instance.hostname}) is now ${formatStatus(instance.status, ctx.colors)}.`,
          });
        } catch (error) {
          spinner.stop();
          throw error;
        }
      },
    );

  compute
    .command('console <sid>')
    .alias('vnc')
    .description('Create a time-limited WebSocket VNC console session')
    .action(async (sidRaw: string) => {
      const sid = parsePositiveInt(sidRaw, 'sid');
      const client = ctx.createClient();
      const session = await ctx.withSpinner(`Creating VNC console session for #${sid}…`, () =>
        client.compute.console.createVncSession(sid, { signal: ctx.signal }),
      );

      ctx.print({
        jsonValue: session,
        quietValues: [session.url],
        renderHuman: () =>
          renderKeyValue(
            [
              ['Instance', `#${sid}`],
              ['VNC URL', ctx.colors.cyan(session.url)],
              ['Token', session.token],
              ['Note', 'Token is time-limited — connect promptly.'],
            ],
            ctx.colors,
          ),
      });
    });

  compute
    .command('config <sid>')
    .description('View instance configuration and OS details')
    .action(async (sidRaw: string) => {
      const sid = parsePositiveInt(sidRaw, 'sid');
      const client = ctx.createClient();
      const cfg = await ctx.withSpinner(`Fetching config for instance #${sid}…`, () =>
        client.compute.getConfig(sid, { signal: ctx.signal }),
      );

      ctx.print({
        jsonValue: cfg,
        quietValues: [cfg.hostname],
        renderHuman: () =>
          renderKeyValue(
            [
              ['Hostname', ctx.colors.bold(cfg.hostname)],
              ['OS', formatOs(cfg.os)],
              ['OS Type', cfg.os_type],
              ['CPU', `${cfg.cpu} cores`],
              ['Memory', `${cfg.memory_mb} MB`],
              ['Disk', `${cfg.disk_gb} GB`],
              ['Root Password', cfg.has_root_password ? 'configured' : 'not set'],
            ],
            ctx.colors,
          ),
      });
    });

  compute
    .command('hostname <sid> <hostname>')
    .description('Update an instance hostname (1-255 chars, alphanumeric with dots/dashes)')
    .action(async (sidRaw: string, hostname: string) => {
      const sid = parsePositiveInt(sidRaw, 'sid');
      const client = ctx.createClient();
      const res = await ctx.withSpinner(`Updating hostname of #${sid}…`, () =>
        client.compute.updateHostname(sid, { hostname }, { signal: ctx.signal }),
      );

      ctx.print({
        jsonValue: res,
        quietValues: [hostname],
        renderHuman: () =>
          `${ctx.colors.green('✓')} Updated hostname of instance #${sid} to ${ctx.colors.bold(hostname)}.`,
      });
    });

  compute
    .command('reinstall <sid>')
    .description('DESTRUCTIVE: wipe all data and reinstall the OS on an instance')
    .option('--os <id>', 'OS template ID (interactive picker if omitted in TTY)')
    .action(async (sidRaw: string, opts: { os?: string }) => {
      const sid = parsePositiveInt(sidRaw, 'sid');
      const client = ctx.createClient();

      let osId: number;
      if (opts.os !== undefined) {
        osId = parsePositiveInt(opts.os, 'os');
      } else {
        if (!ctx.interactive) {
          throw new CliError(
            'Missing `--os <template-id>` in non-interactive mode.',
            ExitCode.USAGE,
            'Run `dartnode deploy os-templates` to list available OS template IDs.',
          );
        }
        const catalog = await ctx.withSpinner('Loading OS templates…', () =>
          client.deploy.listOsTemplates({ signal: ctx.signal }),
        );
        const choices = catalog.os_categories.flatMap((cat) =>
          cat.templates.map((tpl) => ({
            name: `${cat.name} ${tpl.name} (id=${tpl.id})`,
            value: tpl.id,
          })),
        );
        if (choices.length === 0) {
          throw new CliError('No OS templates returned by the API.', ExitCode.ERROR);
        }
        osId = await ctx.prompts.select({
          message: `Select OS template to reinstall on instance #${sid}:`,
          choices,
        });
      }

      await confirmDangerousAction({
        warning: `DESTRUCTIVE ACTION: Reinstalling OS (template #${osId}) will PERMANENTLY WIPE ALL DATA on instance #${sid}. This cannot be undone.`,
        prompt: `Confirm OS reinstall for instance #${sid}.`,
        requirePhrase: String(sid),
        yes: ctx.yes,
        interactive: ctx.interactive,
        prompts: ctx.prompts,
        onWarning: (m) => ctx.warn(m),
      });

      const job = await ctx.withSpinner(`Queuing OS reinstall for #${sid}…`, () =>
        client.compute.reinstall(sid, { os: osId }, { signal: ctx.signal }),
      );

      ctx.print({
        jsonValue: job,
        quietValues: [job.job_id],
        renderHuman: () =>
          renderKeyValue(
            [
              ['Status', ctx.colors.green('queued')],
              ['Job ID', job.job_id],
              ['Message', job.message],
            ],
            ctx.colors,
          ),
      });
    });

  compute
    .command('reset-password <sid>')
    .description('Queue a root password reset (new password delivered via email)')
    .action(async (sidRaw: string) => {
      const sid = parsePositiveInt(sidRaw, 'sid');
      await confirmDangerousAction({
        warning: `This will reset the root password on instance #${sid} and email the new credentials.`,
        prompt: `Reset root password on instance #${sid}?`,
        yes: ctx.yes,
        interactive: ctx.interactive,
        prompts: ctx.prompts,
        onWarning: (m) => ctx.warn(m),
      });

      const client = ctx.createClient();
      const job = await ctx.withSpinner(`Queuing root password reset for #${sid}…`, () =>
        client.compute.resetPassword(sid, { signal: ctx.signal }),
      );

      ctx.print({
        jsonValue: job,
        quietValues: [job.job_id],
        renderHuman: () =>
          renderKeyValue(
            [
              ['Status', ctx.colors.green('queued')],
              ['Job ID', job.job_id],
              ['Message', job.message],
            ],
            ctx.colors,
          ),
      });
    });

  return compute;
}
