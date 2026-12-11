import { checkbox, confirm, input, password, select } from '@inquirer/prompts';
import { CliError, ExitCode } from './errors.js';

export interface SelectChoice<T> {
  name: string;
  value: T;
  description?: string | undefined;
}

/** Abstraction over interactive prompts so commands are 100% unit-testable. */
export interface PromptAdapter {
  input(options: {
    message: string;
    default?: string | undefined;
    validate?: ((v: string) => boolean | string) | undefined;
  }): Promise<string>;
  password(options: {
    message: string;
    mask?: string | undefined;
    validate?: ((v: string) => boolean | string) | undefined;
  }): Promise<string>;
  confirm(options: { message: string; default?: boolean | undefined }): Promise<boolean>;
  select<T>(options: { message: string; choices: readonly SelectChoice<T>[] }): Promise<T>;
  checkbox<T>(options: { message: string; choices: readonly SelectChoice<T>[] }): Promise<T[]>;
}

/** Production prompt adapter backed by `@inquirer/prompts`. */
export const inquirerPrompts: PromptAdapter = {
  input: (opts) =>
    input({
      message: opts.message,
      ...(opts.default !== undefined ? { default: opts.default } : {}),
      ...(opts.validate ? { validate: opts.validate } : {}),
    }),
  password: (opts) =>
    password({
      message: opts.message,
      mask: opts.mask ?? '*',
      ...(opts.validate ? { validate: opts.validate } : {}),
    }),
  confirm: (opts) =>
    confirm({
      message: opts.message,
      default: opts.default ?? false,
    }),
  select: <T>(opts: { message: string; choices: readonly SelectChoice<T>[] }) =>
    select<T>({
      message: opts.message,
      choices: opts.choices.map((c) => ({
        name: c.name,
        value: c.value,
        ...(c.description !== undefined ? { description: c.description } : {}),
      })),
    }),
  checkbox: <T>(opts: { message: string; choices: readonly SelectChoice<T>[] }) =>
    checkbox<T>({
      message: opts.message,
      choices: opts.choices.map((c) => ({
        name: c.name,
        value: c.value,
      })),
    }),
};

export interface DangerousConfirmationOptions {
  /** Human-readable warning shown before confirming. */
  warning: string;
  /** Prompt question (e.g. "Proceed with deleting webhook #10?"). */
  prompt: string;
  /**
   * Optional exact confirmation phrase required in interactive mode for
   * irreversible data-destroying actions (e.g. OS reinstall).
   */
  requirePhrase?: string | undefined;
  yes: boolean;
  interactive: boolean;
  prompts: PromptAdapter;
  onWarning: (msg: string) => void;
}

/**
 * Guards destructive or billing-impacting operations:
 * - If `--yes` is passed: proceeds immediately (automation/CI safe).
 * - If non-interactive without `--yes`: fails fast with ExitCode.USAGE and hint.
 * - If interactive: prints warning and requires explicit confirmation (or phrase).
 */
export async function confirmDangerousAction(options: DangerousConfirmationOptions): Promise<void> {
  if (options.yes) return;

  if (!options.interactive) {
    throw new CliError(
      'Confirmation required for this destructive/billable operation in non-interactive mode.',
      ExitCode.USAGE,
      'Re-run with `--yes` (`-y`) to confirm automatically.',
    );
  }

  options.onWarning(options.warning);

  if (options.requirePhrase) {
    const typed = await options.prompts.input({
      message: `${options.prompt} Type "${options.requirePhrase}" to confirm:`,
    });
    if (typed.trim() !== options.requirePhrase) {
      throw new CliError(
        'Confirmation text did not match. Operation aborted.',
        ExitCode.INTERRUPTED,
      );
    }
    return;
  }

  const confirmed = await options.prompts.confirm({
    message: options.prompt,
    default: false,
  });
  if (!confirmed) {
    throw new CliError('Operation cancelled by user.', ExitCode.INTERRUPTED);
  }
}
