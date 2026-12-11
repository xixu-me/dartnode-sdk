import { Command } from 'commander';
import {
  BILLING_CYCLES,
  type BillingCycle,
  type DartNode,
  type DeployEstimate,
  type DeployParams,
} from '@xixu-me/dartnode-sdk';
import { parseNonNegativeInt, parsePositiveInt, type CliContext } from '../context.js';
import { CliError, ExitCode } from '../errors.js';
import { formatStatus, renderKeyValue, renderTable } from '../output/format.js';
import { confirmDangerousAction } from '../prompts.js';

interface RawDeployFlags {
  plan?: string;
  region?: string;
  hostname?: string;
  os?: string;
  osVersion?: string;
  ipv4?: string;
  ipv6?: string;
  ddos?: boolean;
  backups?: boolean;
  cycle?: string;
}

function parseCycle(raw: string): BillingCycle {
  const n = parsePositiveInt(raw, 'cycle');
  if (!BILLING_CYCLES.includes(n as BillingCycle)) {
    throw new CliError(
      `Invalid billing cycle "${raw}". Expected one of: ${BILLING_CYCLES.join(', ')} months.`,
      ExitCode.USAGE,
    );
  }
  return n as BillingCycle;
}

async function resolveDeployParams(
  ctx: CliContext,
  client: DartNode,
  opts: RawDeployFlags,
): Promise<DeployParams> {
  const hasAllRequired =
    opts.plan !== undefined &&
    opts.region !== undefined &&
    opts.hostname !== undefined &&
    opts.os !== undefined &&
    opts.osVersion !== undefined;

  if (!hasAllRequired && !ctx.interactive) {
    const missing = [
      !opts.plan ? '--plan' : null,
      !opts.region ? '--region' : null,
      !opts.hostname ? '--hostname' : null,
      !opts.os ? '--os' : null,
      !opts.osVersion ? '--os-version' : null,
    ].filter(Boolean);
    throw new CliError(
      `Missing required options in non-interactive mode: ${missing.join(', ')}.`,
      ExitCode.USAGE,
      'Browse options with `dartnode deploy plans`, `regions`, and `os-templates`, or run interactively in a terminal.',
    );
  }

  let planId = opts.plan !== undefined ? parsePositiveInt(opts.plan, 'plan') : undefined;
  let region = opts.region?.trim();
  let hostname = opts.hostname?.trim();
  let os = opts.os !== undefined ? parsePositiveInt(opts.os, 'os') : undefined;
  let osVersion =
    opts.osVersion !== undefined ? parsePositiveInt(opts.osVersion, 'os-version') : undefined;

  if (!hasAllRequired) {
    const [plansRes, regionsRes, osRes] = await ctx.withSpinner('Loading deploy catalog…', () =>
      Promise.all([
        client.deploy.listPlans({ signal: ctx.signal }),
        client.deploy.listRegions({ signal: ctx.signal }),
        client.deploy.listOsTemplates({ signal: ctx.signal }),
      ]),
    );

    if (planId === undefined) {
      const availablePlans = plansRes.plans.filter((p) => p.in_stock);
      const list = availablePlans.length > 0 ? availablePlans : plansRes.plans;
      if (list.length === 0) {
        throw new CliError('No compute plans returned by the API.', ExitCode.ERROR);
      }
      planId = await ctx.prompts.select({
        message: 'Select a compute plan:',
        choices: list.map((p) => ({
          name: `${p.name} — ${p.vcpu} vCPU, ${p.memory_mb}MB RAM, ${p.storage_gb}GB Disk ($${p.monthly_price.toFixed(2)}/mo)`,
          value: p.id,
        })),
      });
    }

    if (!region) {
      const availableRegions = regionsRes.regions.filter((r) => r.available && !r.sold_out);
      const list = availableRegions.length > 0 ? availableRegions : regionsRes.regions;
      if (list.length === 0) {
        throw new CliError('No compute regions returned by the API.', ExitCode.ERROR);
      }
      region = await ctx.prompts.select({
        message: 'Select a compute region:',
        choices: list.map((r) => ({
          name: `${r.name} (${r.uuid})`,
          value: r.uuid,
        })),
      });
    }

    if (os === undefined) {
      if (osRes.os_categories.length === 0) {
        throw new CliError('No OS categories returned by the API.', ExitCode.ERROR);
      }
      os = await ctx.prompts.select({
        message: 'Select an OS category:',
        choices: osRes.os_categories.map((cat) => ({
          name: `${cat.name} (id=${cat.id})`,
          value: cat.id,
        })),
      });
    }

    if (osVersion === undefined) {
      const category = osRes.os_categories.find((c) => c.id === os);
      if (!category || category.templates.length === 0) {
        throw new CliError(`No OS templates found for OS category #${os}.`, ExitCode.USAGE);
      }
      osVersion = await ctx.prompts.select({
        message: `Select a ${category.name} template:`,
        choices: category.templates.map((t) => ({
          name: `${category.name} ${t.name} (id=${t.id})`,
          value: t.id,
        })),
      });
    }

    if (!hostname) {
      hostname = (
        await ctx.prompts.input({
          message: 'Server hostname (e.g. web-prod-01):',
          validate: (v) =>
            /^[A-Za-z0-9.-]{1,255}$/.test(v.trim())
              ? true
              : 'Use 1-255 alphanumeric characters, dots, or dashes.',
        })
      ).trim();
    }
  }

  return {
    plan_id: planId!,
    region: region!,
    hostname: hostname!,
    os: os!,
    os_version: osVersion!,
    ...(opts.ipv4 !== undefined ? { ipv4: parseNonNegativeInt(opts.ipv4, 'ipv4') } : {}),
    ...(opts.ipv6 !== undefined ? { ipv6: parseNonNegativeInt(opts.ipv6, 'ipv6') } : {}),
    ...(opts.ddos !== undefined ? { ddos: opts.ddos } : {}),
    ...(opts.backups !== undefined ? { backups: opts.backups } : {}),
    ...(opts.cycle !== undefined ? { cycle: parseCycle(opts.cycle) } : {}),
  };
}

function renderEstimate(est: DeployEstimate, ctx: CliContext): string {
  const c = ctx.colors;
  const header = renderKeyValue(
    [
      ['Total Due Now', c.bold(`$${est.total_due_now.toFixed(2)}`)],
      ['Recurring', `$${est.recurring_amount.toFixed(2)} / ${est.billing_cycle_months}mo`],
      ['Next Due Date', est.next_due_date],
      ['Available Credit', `$${est.account_credit_available.toFixed(2)}`],
      ['Can Deploy', est.can_deploy ? formatStatus('ok', c) : c.red('insufficient credit')],
    ],
    c,
  );
  const items = renderTable(
    [
      { key: 'name', header: 'ITEM' },
      { key: 'desc', header: 'DETAILS' },
      { key: 'total', header: 'PRICE', align: 'right' },
    ],
    est.line_items.map((item) => ({
      name: item.name,
      desc: item.desc,
      total: `$${item.total.toFixed(2)}`,
    })),
    c,
  );
  return `${header}\n\n${items}`;
}

export function createDeployCommand(ctx: CliContext): Command {
  const deploy = new Command('deploy').description(
    'Browse plans/regions/OS templates, estimate pricing, and deploy new VMs',
  );

  deploy
    .command('plans')
    .description('List available compute plans')
    .option('--in-stock', 'Show only plans currently in stock')
    .action(async (opts: { inStock?: boolean }) => {
      const client = ctx.createClient();
      const res = await ctx.withSpinner('Fetching deploy plans…', () =>
        client.deploy.listPlans({ signal: ctx.signal }),
      );
      const plans = opts.inStock ? res.plans.filter((p) => p.in_stock) : res.plans;

      ctx.print({
        jsonValue: { plans },
        quietValues: plans.map((p) => p.id),
        renderHuman: () =>
          renderTable(
            [
              { key: 'id', header: 'ID', align: 'right' },
              { key: 'name', header: 'PLAN' },
              { key: 'type', header: 'TYPE' },
              { key: 'vcpu', header: 'vCPU', align: 'right' },
              { key: 'ram', header: 'RAM', align: 'right' },
              { key: 'disk', header: 'DISK', align: 'right' },
              { key: 'price', header: 'PRICE/MO', align: 'right' },
              { key: 'stock', header: 'STOCK' },
            ],
            plans.map((p) => ({
              id: String(p.id),
              name: p.name,
              type: p.type,
              vcpu: String(p.vcpu),
              ram: `${p.memory_mb}MB`,
              disk: `${p.storage_gb}GB`,
              price: `$${p.monthly_price.toFixed(2)}`,
              stock: p.in_stock
                ? formatStatus('in stock', ctx.colors)
                : formatStatus('sold out', ctx.colors),
            })),
            ctx.colors,
          ),
      });
    });

  deploy
    .command('regions')
    .description('List available compute regions')
    .option('--available', 'Show only available (not sold out) regions')
    .action(async (opts: { available?: boolean }) => {
      const client = ctx.createClient();
      const res = await ctx.withSpinner('Fetching compute regions…', () =>
        client.deploy.listRegions({ signal: ctx.signal }),
      );
      const regions = opts.available
        ? res.regions.filter((r) => r.available && !r.sold_out)
        : res.regions;

      ctx.print({
        jsonValue: { regions },
        quietValues: regions.map((r) => r.uuid),
        renderHuman: () =>
          renderTable(
            [
              { key: 'uuid', header: 'REGION CODE' },
              { key: 'name', header: 'NAME' },
              { key: 'status', header: 'STATUS' },
            ],
            regions.map((r) => ({
              uuid: r.uuid,
              name: r.name,
              status:
                r.available && !r.sold_out
                  ? formatStatus('available', ctx.colors)
                  : formatStatus('sold out', ctx.colors),
            })),
            ctx.colors,
          ),
      });
    });

  deploy
    .command('os-templates')
    .alias('os')
    .description('List available OS categories and template versions')
    .action(async () => {
      const client = ctx.createClient();
      const res = await ctx.withSpinner('Fetching OS templates…', () =>
        client.deploy.listOsTemplates({ signal: ctx.signal }),
      );

      const flatRows = res.os_categories.flatMap((cat) =>
        cat.templates.map((tpl) => ({
          os_id: String(cat.id),
          category: cat.name,
          version_id: String(tpl.id),
          version: tpl.name,
          image: tpl.os_image,
        })),
      );

      ctx.print({
        jsonValue: res,
        quietValues: flatRows.map((r) => `${r.os_id}:${r.version_id}`),
        renderHuman: () =>
          renderTable(
            [
              { key: 'os_id', header: 'OS ID', align: 'right' },
              { key: 'category', header: 'CATEGORY' },
              { key: 'version_id', header: 'TEMPLATE ID', align: 'right' },
              { key: 'version', header: 'VERSION' },
              { key: 'image', header: 'IMAGE' },
            ],
            flatRows,
            ctx.colors,
          ),
      });
    });

  const attachDeployOptions = (cmd: Command): Command =>
    cmd
      .option('--plan <id>', 'Plan ID (from `deploy plans`)')
      .option('--region <code>', 'Region code (from `deploy regions`)')
      .option('--hostname <name>', 'Server hostname')
      .option('--os <id>', 'OS category ID (from `deploy os-templates`)')
      .option('--os-version <id>', 'OS template ID (from `deploy os-templates`)')
      .option('--ipv4 <count>', 'Number of IPv4 addresses (default: 1)')
      .option('--ipv6 <count>', 'Number of IPv6 addresses (default: 1)')
      .option('--ddos', 'Enable DDoS protection ($2.95/mo)')
      .option('--no-ddos', 'Disable DDoS protection')
      .option('--backups', 'Enable cloud backups ($4.95/mo)')
      .option('--no-backups', 'Disable cloud backups')
      .option('--cycle <months>', 'Billing cycle in months: 1, 3, 6, or 12 (default: 1)');

  attachDeployOptions(
    deploy.command('estimate').description('Get a price breakdown before deploying a VM'),
  ).action(async (opts: RawDeployFlags) => {
    const client = ctx.createClient();
    const params = await resolveDeployParams(ctx, client, opts);
    const res = await ctx.withSpinner('Calculating deployment price estimate…', () =>
      client.deploy.estimate(params, { signal: ctx.signal }),
    );

    ctx.print({
      jsonValue: res,
      quietValues: [res.estimate.total_due_now],
      renderHuman: () => renderEstimate(res.estimate, ctx),
    });
  });

  attachDeployOptions(
    deploy
      .command('create')
      .description('Deploy a new VM using account credit (supports interactive wizard)')
      .option('--wait', 'Wait until the deployed VM reaches `running` state')
      .option('--wait-timeout <ms>', 'Wait timeout in milliseconds', '600000'),
  ).action(async (opts: RawDeployFlags & { wait?: boolean; waitTimeout: string }) => {
    // Validate `--wait-timeout` BEFORE charging account credit or calling deploy!
    const waitTimeoutMs = opts.wait
      ? parsePositiveInt(opts.waitTimeout, 'wait-timeout')
      : undefined;

    const client = ctx.createClient();
    const params = await resolveDeployParams(ctx, client, opts);

    let priceSummary = `plan #${params.plan_id} in ${params.region} (${params.hostname})`;
    if (!ctx.yes && ctx.interactive) {
      const estRes = await ctx.withSpinner('Estimating deployment cost…', () =>
        client.deploy.estimate(params, { signal: ctx.signal }),
      );
      ctx.stderr.write(`\n${renderEstimate(estRes.estimate, ctx)}\n\n`);
      priceSummary = `$${estRes.estimate.total_due_now.toFixed(2)} due now ($${estRes.estimate.recurring_amount.toFixed(2)} / ${estRes.estimate.billing_cycle_months}mo)`;
    }

    await confirmDangerousAction({
      warning: `Deploying a new VM charges your DartNode account credit (${priceSummary}).`,
      prompt: `Deploy "${params.hostname}" now?`,
      yes: ctx.yes,
      interactive: ctx.interactive,
      prompts: ctx.prompts,
      onWarning: (m) => ctx.warn(m),
    });

    const created = await ctx.withSpinner(`Deploying "${params.hostname}"…`, () =>
      client.deploy.create(params, { signal: ctx.signal }),
    );

    let readyInstance: unknown;
    if (opts.wait && waitTimeoutMs !== undefined) {
      const spinner = ctx
        .createSpinner(`Waiting for service #${created.deploy.service_id} to finish provisioning…`)
        .start();
      try {
        readyInstance = await client.compute.waitFor(
          created.deploy.service_id,
          (vm) => {
            spinner.update(
              `Waiting for service #${created.deploy.service_id} (status: ${vm.status})…`,
            );
            return vm.status === 'running';
          },
          { intervalMs: 5_000, timeoutMs: waitTimeoutMs, signal: ctx.signal },
        );
        spinner.stop();
      } catch (error) {
        spinner.stop();
        ctx.warn(
          `Deployment was initiated (service #${created.deploy.service_id}, order ${created.deploy.order_id}), but waiting did not complete.`,
        );
        throw error;
      }
    }

    ctx.print({
      jsonValue: readyInstance ? { ...created, instance: readyInstance } : created,
      quietValues: [created.deploy.service_id],
      renderHuman: () => {
        const d = created.deploy;
        const c = ctx.colors;
        return (
          `${c.green('✓')} ${created.message}\n\n` +
          renderKeyValue(
            [
              ['Service ID', String(d.service_id)],
              ['Order ID', d.order_id],
              ['Hostname', c.bold(d.hostname)],
              ['Status', formatStatus(readyInstance ? 'running' : d.status, c)],
              [
                'Plan',
                `${d.plan.name} (${d.plan.vcpu} vCPU, ${d.plan.memory_mb}MB, ${d.plan.storage_gb}GB)`,
              ],
              ['Region', d.region],
              ['OS', `${d.os.category} — ${d.os.template}`],
              [
                'Charged',
                `$${d.amount_charged.toFixed(2)} (recurring $${d.recurring_amount.toFixed(2)} / ${d.billing_cycle_months}mo)`,
              ],
              ['Invoice ID', String(d.invoice_id)],
            ],
            c,
          )
        );
      },
    });
  });

  return deploy;
}
