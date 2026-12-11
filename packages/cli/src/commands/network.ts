import { Command } from 'commander';
import type { CliContext } from '../context.js';
import { formatStatus, renderKeyValue, renderTable } from '../output/format.js';
import { confirmDangerousAction } from '../prompts.js';

export function createNetworkCommand(ctx: CliContext): Command {
  const network = new Command('network')
    .alias('net')
    .description('Manage assigned IP addresses and reverse DNS (rDNS)');

  network
    .command('ips')
    .description('List all IP addresses assigned to your services')
    .action(async () => {
      const client = ctx.createClient();
      const res = await ctx.withSpinner('Fetching IP addresses…', () =>
        client.network.ips.list({ signal: ctx.signal }),
      );

      ctx.print({
        jsonValue: res,
        quietValues: res.ips.map((ip) => ip.address),
        renderHuman: () =>
          renderTable(
            [
              { key: 'address', header: 'ADDRESS' },
              { key: 'type', header: 'TYPE' },
              { key: 'ptr', header: 'PTR (rDNS)' },
              { key: 'ddos', header: 'DDOS' },
              { key: 'attached', header: 'ATTACHED TO' },
            ],
            res.ips.map((ip) => ({
              address: ip.address,
              type: ip.type,
              ptr: ip.ptr ?? ctx.colors.dim('-'),
              ddos: ip.has_ddos_protection
                ? formatStatus('enabled', ctx.colors)
                : ctx.colors.dim('off'),
              attached: ip.attached_to
                ? `#${ip.attached_to.id} (${ip.attached_to.hostname})`
                : ctx.colors.dim('unattached'),
            })),
            ctx.colors,
          ),
      });
    });

  network
    .command('ip <address>')
    .description('Inspect details and rDNS for a single IP address')
    .action(async (address: string) => {
      const client = ctx.createClient();
      const ip = await ctx.withSpinner(`Fetching IP ${address}…`, () =>
        client.network.ips.get(address, { signal: ctx.signal }),
      );

      ctx.print({
        jsonValue: ip,
        quietValues: [ip.address],
        renderHuman: () =>
          renderKeyValue(
            [
              ['Address', ctx.colors.bold(ip.address)],
              ['Type', ip.type],
              ['Subnet Block', ip.block ?? '-'],
              ['Configured PTR', ip.ptr ?? '-'],
              ['Resolved PTR', ip.resolved_ptr ?? '-'],
              [
                'DDoS Protection',
                ip.has_ddos_protection ? formatStatus('enabled', ctx.colors) : 'disabled',
              ],
              [
                'Attached To',
                ip.attached_to
                  ? `#${ip.attached_to.id} (${ip.attached_to.hostname})`
                  : 'unattached',
              ],
            ],
            ctx.colors,
          ),
      });
    });

  const rdns = network.command('rdns').description('Manage reverse DNS (PTR) records');

  rdns
    .command('set <ip> <fqdn>')
    .description('Create or update the reverse DNS record for an IP address')
    .action(async (ip: string, fqdn: string) => {
      const client = ctx.createClient();
      const res = await ctx.withSpinner(`Updating rDNS for ${ip}…`, () =>
        client.network.ips.setRdns(ip, { value: fqdn }, { signal: ctx.signal }),
      );

      ctx.print({
        jsonValue: res,
        quietValues: [fqdn],
        renderHuman: () =>
          `${ctx.colors.green('✓')} ${res.message || `Updated rDNS for ${ip} -> ${fqdn}`}`,
      });
    });

  rdns
    .command('clear <ip>')
    .description('Clear reverse DNS record and revert to the default ISP hostname')
    .action(async (ip: string) => {
      await confirmDangerousAction({
        warning: `Clearing rDNS for ${ip} reverts it to the default ISP hostname.`,
        prompt: `Clear reverse DNS for ${ip}?`,
        yes: ctx.yes,
        interactive: ctx.interactive,
        prompts: ctx.prompts,
        onWarning: (m) => ctx.warn(m),
      });

      const client = ctx.createClient();
      const res = await ctx.withSpinner(`Clearing rDNS for ${ip}…`, () =>
        client.network.ips.clearRdns(ip, { signal: ctx.signal }),
      );

      ctx.print({
        jsonValue: res ?? { cleared: true, ip },
        quietValues: [ip],
        renderHuman: () => `${ctx.colors.green('✓')} Cleared reverse DNS for ${ip}.`,
      });
    });

  return network;
}
