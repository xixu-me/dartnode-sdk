import { Command, CommanderError } from 'commander';
import { createAccountCommand } from './commands/account.js';
import { createApiCommand } from './commands/api.js';
import { createAuthCommand } from './commands/auth.js';
import { createBillingCommand } from './commands/billing.js';
import { createCompletionCommand } from './commands/completion.js';
import { createComputeCommand } from './commands/compute.js';
import { createConfigCommand } from './commands/config.js';
import { createDeployCommand } from './commands/deploy.js';
import { createNetworkCommand } from './commands/network.js';
import { createOAuthCommand } from './commands/oauth.js';
import { createWebhooksCommand } from './commands/webhooks.js';
import type { OutputFormat } from './config/store.js';
import {
  CliContext,
  parseNonNegativeInt,
  parsePositiveInt,
  type CliRuntimeDeps,
  type GlobalOptions,
} from './context.js';
import { CliError, ExitCode, normalizeError, type ExitCodeValue } from './errors.js';
import { stringifyJson } from './output/format.js';
import { CLI_VERSION } from './version.js';

const OUTPUT_FORMATS: readonly OutputFormat[] = ['table', 'json', 'quiet'];

function parseOutputFormat(raw: string): OutputFormat {
  if (!OUTPUT_FORMATS.includes(raw as OutputFormat)) {
    throw new CliError(
      `Invalid output format "${raw}". Expected one of: ${OUTPUT_FORMATS.join(', ')}.`,
      ExitCode.USAGE,
    );
  }
  return raw as OutputFormat;
}

function applyRecursive(cmd: Command, fn: (c: Command) => void): void {
  fn(cmd);
  for (const child of cmd.commands) {
    applyRecursive(child, fn);
  }
}

/** Pre-scans argv for early display flags (`-o json`, `--no-color`, `-v`) before Commander parses. */
function detectEarlyGlobalOptions(argv: readonly string[]): Partial<GlobalOptions> {
  const early: Partial<GlobalOptions> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--') break;
    if (arg === '--no-color') early.color = false;
    else if (arg === '-v' || arg === '--verbose') early.verbose = true;
    else if (arg === '-o' || arg === '--output') {
      const next = argv[i + 1];
      if (next === 'table' || next === 'json' || next === 'quiet') {
        early.output = next;
      }
      i += 1;
    } else if (arg.startsWith('--output=') || arg.startsWith('-o=')) {
      const val = arg.slice(arg.indexOf('=') + 1);
      if (val === 'table' || val === 'json' || val === 'quiet') {
        early.output = val;
      }
    }
  }
  return early;
}

/** Builds the complete `dartnode` Commander program bound to `ctx`. */
export function createProgram(
  ctx: CliContext,
  options: { suppressParseErr?: boolean } = {},
): Command {
  const program = new Command();

  program
    .name('dartnode')
    .description(
      'Official-grade TypeScript CLI for DartNode Cloud (powered by @xixu-me/dartnode-sdk)',
    )
    .version(CLI_VERSION, '-V, --version', 'Display CLI version')
    .option('-p, --profile <name>', 'Configuration profile to use (env: DARTNODE_PROFILE)')
    .option('--token <token>', 'Override API Bearer token for this command')
    .option('--base-url <url>', 'Override API base URL (env: DARTNODE_BASE_URL)')
    .option('--timeout <ms>', 'Per-attempt request timeout in milliseconds')
    .option('--max-retries <n>', 'Maximum retry attempts on transient errors')
    .option('-o, --output <format>', 'Output format: table, json, quiet')
    .option('--no-color', 'Disable colored output (also respects NO_COLOR)')
    .option('-y, --yes', 'Skip confirmation prompts for destructive/billable operations')
    .option('--non-interactive', 'Disable all interactive prompts (fail fast if input needed)')
    .option('-v, --verbose', 'Print redacted HTTP request/response diagnostics to stderr')
    .hook('preAction', (thisCommand) => {
      const raw = thisCommand.optsWithGlobals<{
        profile?: string;
        token?: string;
        baseUrl?: string;
        timeout?: string;
        maxRetries?: string;
        output?: string;
        color?: boolean;
        yes?: boolean;
        nonInteractive?: boolean;
        verbose?: boolean;
      }>();

      // Apply display/logging options first so validation errors below honor `-o json` & `--no-color`.
      ctx.mergeGlobalOptions({
        profile: raw.profile,
        token: raw.token,
        baseUrl: raw.baseUrl,
        color: raw.color,
        yes: raw.yes,
        nonInteractive: raw.nonInteractive,
        verbose: raw.verbose,
      });

      const output = raw.output !== undefined ? parseOutputFormat(raw.output) : undefined;
      if (output !== undefined) ctx.mergeGlobalOptions({ output });

      const timeout =
        raw.timeout !== undefined ? parsePositiveInt(raw.timeout, 'timeout') : undefined;
      const maxRetries =
        raw.maxRetries !== undefined
          ? parseNonNegativeInt(raw.maxRetries, 'max-retries')
          : undefined;

      ctx.mergeGlobalOptions({ timeout, maxRetries });
    });

  program.addCommand(createAuthCommand(ctx));
  program.addCommand(createConfigCommand(ctx));
  program.addCommand(createAccountCommand(ctx));
  program.addCommand(createComputeCommand(ctx));
  program.addCommand(createNetworkCommand(ctx));
  program.addCommand(createBillingCommand(ctx));
  program.addCommand(createDeployCommand(ctx));
  program.addCommand(createWebhooksCommand(ctx));
  program.addCommand(createOAuthCommand(ctx));
  program.addCommand(createApiCommand(ctx));
  program.addCommand(createCompletionCommand(program, ctx));

  program.addHelpText(
    'after',
    `
Examples:
  $ dartnode auth login
  $ dartnode account get
  $ dartnode compute list --all
  $ dartnode compute shutdown 123
  $ dartnode deploy create --plan 1 --region us-south --hostname web-01 --os 6 --os-version 21 --yes --wait
  $ dartnode billing balance -o json
  $ eval "$(dartnode completion zsh)"
`,
  );

  // Propagate output configuration to all nested commands & subcommands.
  applyRecursive(program, (cmd) => {
    cmd.configureOutput({
      writeOut: (str) => {
        ctx.stdout.write(str);
      },
      writeErr: (str) => {
        if (!options.suppressParseErr) {
          ctx.stderr.write(str);
        }
      },
    });
  });

  return program;
}

/**
 * Executes the CLI for the given argv array and returns the exit code without
 * calling `process.exit()`, making the entire CLI cleanly testable in-process.
 */
export async function runCli(
  argv: readonly string[],
  deps: CliRuntimeDeps = {},
): Promise<ExitCodeValue> {
  const ctx = new CliContext(deps);
  const early = detectEarlyGlobalOptions(argv);
  ctx.mergeGlobalOptions(early);
  const jsonModeEarly = early.output === 'json' || ctx.outputFormat === 'json';

  const program = createProgram(ctx, { suppressParseErr: jsonModeEarly });
  applyRecursive(program, (cmd) => cmd.exitOverride());

  try {
    await program.parseAsync([...argv], { from: 'user' });
    return ExitCode.SUCCESS;
  } catch (error) {
    if (error instanceof CommanderError) {
      if (error.exitCode === 0) return ExitCode.SUCCESS;
      if (jsonModeEarly) {
        const cleanMsg = error.message.replace(/^error:\s*/i, '');
        ctx.stderr.write(
          `${stringifyJson(
            {
              error: {
                name: 'UsageError',
                message: cleanMsg,
                code: error.code,
              },
            },
            Boolean(ctx.stderr.isTTY),
          )}\n`,
        );
      }
      return ExitCode.USAGE;
    }

    const normalized = normalizeError(error);
    if (ctx.outputFormat === 'json') {
      ctx.stderr.write(
        `${stringifyJson(
          {
            error: {
              name: normalized.name,
              message: normalized.message,
              ...(normalized.status !== undefined ? { status: normalized.status } : {}),
              ...(normalized.code !== undefined ? { code: normalized.code } : {}),
              ...(normalized.hint !== undefined ? { hint: normalized.hint } : {}),
            },
          },
          Boolean(ctx.stderr.isTTY),
        )}\n`,
      );
    } else {
      const c = ctx.colors;
      const statusSuffix =
        normalized.status !== undefined ? c.dim(` [HTTP ${normalized.status}]`) : '';
      ctx.stderr.write(`${c.red('error')} ${normalized.message}${statusSuffix}\n`);
      if (normalized.hint) {
        ctx.stderr.write(`${c.dim('hint:')} ${normalized.hint}\n`);
      }
      if ((ctx.verbose || ctx.env.DEBUG === '1') && error instanceof Error && error.stack) {
        ctx.stderr.write(`${c.dim(error.stack)}\n`);
      }
    }
    return normalized.exitCode;
  }
}
