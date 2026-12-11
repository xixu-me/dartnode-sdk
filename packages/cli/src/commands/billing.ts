import { Command } from 'commander';
import {
  INVOICE_STATUS_FILTERS,
  type Invoice,
  type InvoiceStatusFilter,
} from '@xixu-me/dartnode-sdk';
import { parsePositiveInt, type CliContext } from '../context.js';
import { CliError, ExitCode } from '../errors.js';
import {
  formatBalanceSummary,
  formatStatus,
  renderKeyValue,
  renderTable,
} from '../output/format.js';

export function createBillingCommand(ctx: CliContext): Command {
  const billing = new Command('billing').description(
    'Inspect account credit balance and billing invoices',
  );

  billing
    .command('balance')
    .description('Show current account balance (negative balance means available credit)')
    .action(async () => {
      const client = ctx.createClient();
      const balance = await ctx.withSpinner('Fetching account balance…', () =>
        client.billing.getBalance({ signal: ctx.signal }),
      );

      ctx.print({
        jsonValue: balance,
        quietValues: [balance.balance],
        renderHuman: () =>
          renderKeyValue(
            [
              ['Balance', formatBalanceSummary(balance.balance, balance.currency, ctx.colors)],
              ['Currency', balance.currency],
            ],
            ctx.colors,
          ),
      });
    });

  billing
    .command('invoices')
    .alias('ls')
    .description('List billing invoices')
    .option('--status <status>', `Filter by status (${INVOICE_STATUS_FILTERS.join(', ')})`)
    .option('--page <n>', 'Page number (default: 1)')
    .option('--per-page <n>', 'Results per page, max 100 (default: 25)')
    .option('--all', 'Automatically fetch all pages')
    .action(async (opts: { status?: string; page?: string; perPage?: string; all?: boolean }) => {
      if (
        opts.status !== undefined &&
        !INVOICE_STATUS_FILTERS.includes(opts.status as InvoiceStatusFilter)
      ) {
        throw new CliError(
          `Invalid invoice status "${opts.status}". Expected one of: ${INVOICE_STATUS_FILTERS.join(', ')}.`,
          ExitCode.USAGE,
        );
      }

      const client = ctx.createClient();
      const pageNum = opts.page !== undefined ? parsePositiveInt(opts.page, 'page') : undefined;
      const perPage =
        opts.perPage !== undefined ? parsePositiveInt(opts.perPage, 'per-page') : undefined;
      const params = {
        ...(opts.status ? { status: opts.status as InvoiceStatusFilter } : {}),
        ...(pageNum !== undefined ? { page: pageNum } : {}),
        ...(perPage !== undefined ? { per_page: perPage } : {}),
      };

      let items: Invoice[];
      let jsonValue: unknown;

      if (opts.all) {
        items = await ctx.withSpinner('Fetching all invoices…', () =>
          client.billing.invoices.list(params, { signal: ctx.signal }).toArray(),
        );
        jsonValue = { invoices: items, total: items.length };
      } else {
        const page = await ctx.withSpinner('Fetching invoices…', () =>
          client.billing.invoices.list(params, { signal: ctx.signal }),
        );
        items = page.items;
        jsonValue = page.raw;
      }

      ctx.print({
        jsonValue,
        quietValues: items.map((inv) => inv.id),
        renderHuman: () =>
          renderTable(
            [
              { key: 'id', header: 'ID', align: 'right' },
              { key: 'status', header: 'STATUS' },
              { key: 'total', header: 'TOTAL', align: 'right' },
              { key: 'description', header: 'DESCRIPTION' },
              { key: 'due_at', header: 'DUE' },
              { key: 'paid_at', header: 'PAID' },
            ],
            items.map((inv) => ({
              id: String(inv.id),
              status: formatStatus(inv.status, ctx.colors),
              total: `$${inv.total.toFixed(2)}`,
              description: inv.description,
              due_at: inv.due_at ? inv.due_at.slice(0, 10) : '-',
              paid_at: inv.paid_at ? inv.paid_at.slice(0, 10) : '-',
            })),
            ctx.colors,
          ),
      });
    });

  billing
    .command('invoice <id>')
    .description('Get full invoice details including line items')
    .action(async (idRaw: string) => {
      const id = parsePositiveInt(idRaw, 'id');
      const client = ctx.createClient();
      const inv = await ctx.withSpinner(`Fetching invoice #${id}…`, () =>
        client.billing.invoices.get(id, { signal: ctx.signal }),
      );

      ctx.print({
        jsonValue: inv,
        quietValues: [inv.id],
        renderHuman: () => {
          const c = ctx.colors;
          const summary = renderKeyValue(
            [
              ['Invoice ID', String(inv.id)],
              ['Status', formatStatus(inv.status, c)],
              ['Description', inv.description],
              ['Total', `$${inv.total.toFixed(2)}`],
              ['Credit Applied', `$${inv.credit_applied.toFixed(2)}`],
              ['Due At', inv.due_at ?? '-'],
              ['Paid At', inv.paid_at ?? '-'],
              ['Created At', inv.created_at],
            ],
            c,
          );
          const lineTable = renderTable(
            [
              { key: 'id', header: 'ITEM', align: 'right' },
              { key: 'description', header: 'DESCRIPTION' },
              { key: 'qty', header: 'QTY', align: 'right' },
              { key: 'amount', header: 'UNIT', align: 'right' },
              { key: 'total', header: 'TOTAL', align: 'right' },
            ],
            inv.items.map((item) => ({
              id: String(item.id),
              description: item.description,
              qty: String(item.quantity),
              amount: `$${item.amount.toFixed(2)}`,
              total: `$${item.total.toFixed(2)}`,
            })),
            c,
          );
          return `${summary}\n\n${lineTable}`;
        },
      });
    });

  return billing;
}
