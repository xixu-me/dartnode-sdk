import {
  AuthenticationError,
  BadRequestError,
  ConflictError,
  DartNodeAbortError,
  DartNodeAPIError,
  DartNodeConfigError,
  DartNodeConnectionError,
  DartNodeError,
  DartNodeRateLimitThrottleError,
  DartNodeTimeoutError,
  DartNodeValidationError,
  InternalServerError,
  NotFoundError,
  OAuthCallbackError,
  PaymentRequiredError,
  PermissionDeniedError,
  RateLimitError,
  WaitTimeoutError,
  WebhookVerificationError,
} from '@xixu-me/dartnode-sdk';

/** Standardized CLI exit codes for shell scripting and CI automation. */
export const ExitCode = Object.freeze({
  SUCCESS: 0,
  ERROR: 1,
  USAGE: 2,
  AUTH: 3,
  NOT_FOUND: 4,
  CONFLICT: 5,
  RATE_LIMIT: 6,
  INTERRUPTED: 130,
} as const);

export type ExitCodeValue = (typeof ExitCode)[keyof typeof ExitCode];

/** CLI-specific error (usage, missing required flag, cancelled prompt, etc.). */
export class CliError extends Error {
  readonly exitCode: ExitCodeValue;
  readonly hint: string | undefined;

  constructor(message: string, exitCode: ExitCodeValue = ExitCode.ERROR, hint?: string) {
    super(message);
    this.name = 'CliError';
    this.exitCode = exitCode;
    this.hint = hint;
  }
}

export interface NormalizedError {
  name: string;
  message: string;
  exitCode: ExitCodeValue;
  status?: number | undefined;
  code?: number | string | undefined;
  hint?: string | undefined;
}

/** Classifies any thrown error (SDK, CLI, prompt cancel, or runtime) into a clean CLI report. */
export function normalizeError(error: unknown): NormalizedError {
  if (error instanceof CliError) {
    return {
      name: error.name,
      message: error.message,
      exitCode: error.exitCode,
      hint: error.hint,
    };
  }

  // @inquirer/prompts throws ExitPromptError on Ctrl+C
  if (
    error instanceof Error &&
    (error.name === 'ExitPromptError' || error.name === 'CancelPromptError')
  ) {
    return {
      name: 'InterruptedError',
      message: 'Operation cancelled.',
      exitCode: ExitCode.INTERRUPTED,
    };
  }

  if (error instanceof DartNodeAbortError) {
    return {
      name: error.name,
      message: error.message,
      exitCode: ExitCode.INTERRUPTED,
    };
  }

  if (error instanceof DartNodeConfigError) {
    return {
      name: error.name,
      message: error.message,
      exitCode: ExitCode.USAGE,
      hint: 'Run `dartnode auth login` or set the DARTNODE_API_TOKEN environment variable.',
    };
  }

  if (error instanceof DartNodeValidationError) {
    return {
      name: error.name,
      message: error.message,
      exitCode: ExitCode.USAGE,
      hint: 'Run the command with `--help` to inspect valid parameter values.',
    };
  }

  if (error instanceof AuthenticationError) {
    return {
      name: error.name,
      message: error.message,
      exitCode: ExitCode.AUTH,
      status: error.effectiveStatus,
      code: error.code,
      hint: 'Check your token with `dartnode auth status` or re-authenticate with `dartnode auth login`.',
    };
  }

  if (error instanceof PermissionDeniedError) {
    return {
      name: error.name,
      message: error.message,
      exitCode: ExitCode.AUTH,
      status: error.effectiveStatus,
      code: error.code,
      hint: 'Your token lacks the required scope for this endpoint. Create a token with the needed scope in DartNode Settings -> API Keys.',
    };
  }

  if (error instanceof NotFoundError) {
    return {
      name: error.name,
      message: error.message,
      exitCode: ExitCode.NOT_FOUND,
      status: error.effectiveStatus,
      code: error.code,
    };
  }

  if (error instanceof PaymentRequiredError) {
    return {
      name: error.name,
      message: error.message,
      exitCode: ExitCode.CONFLICT,
      status: error.effectiveStatus,
      code: error.code,
      hint: 'Insufficient account credit. Check your balance with `dartnode billing balance`.',
    };
  }

  if (error instanceof ConflictError) {
    return {
      name: error.name,
      message: error.message,
      exitCode: ExitCode.CONFLICT,
      status: error.effectiveStatus,
      code: error.code,
      hint: 'The resource state currently prevents this action.',
    };
  }

  if (error instanceof RateLimitError) {
    const resetHint = error.retryAt
      ? `Rate limit window resets at ${new Date(error.retryAt).toISOString()}.`
      : 'Wait a moment and try again.';
    return {
      name: error.name,
      message: error.message,
      exitCode: ExitCode.RATE_LIMIT,
      status: error.effectiveStatus,
      code: error.code,
      hint: resetHint,
    };
  }

  if (error instanceof DartNodeRateLimitThrottleError) {
    return {
      name: error.name,
      message: error.message,
      exitCode: ExitCode.RATE_LIMIT,
      hint: `Retry after ${new Date(error.retryAt).toISOString()}.`,
    };
  }

  if (error instanceof BadRequestError) {
    return {
      name: error.name,
      message: error.message,
      exitCode: ExitCode.USAGE,
      status: error.effectiveStatus,
      code: error.code,
    };
  }

  if (error instanceof InternalServerError) {
    return {
      name: error.name,
      message: error.message,
      exitCode: ExitCode.ERROR,
      status: error.effectiveStatus,
      code: error.code,
      hint: 'This is a server-side DartNode error. Retry in a moment or check DartNode system status.',
    };
  }

  if (error instanceof DartNodeAPIError) {
    return {
      name: error.name,
      message: error.message,
      exitCode: ExitCode.ERROR,
      status: error.effectiveStatus,
      code: error.code,
    };
  }

  if (error instanceof DartNodeTimeoutError) {
    return {
      name: error.name,
      message: error.message,
      exitCode: ExitCode.ERROR,
      hint: 'Increase the timeout with `--timeout <ms>` or check network connectivity.',
    };
  }

  if (error instanceof DartNodeConnectionError) {
    return {
      name: error.name,
      message: error.message,
      exitCode: ExitCode.ERROR,
      hint: 'Verify internet connectivity and `--base-url` configuration.',
    };
  }

  if (error instanceof WaitTimeoutError) {
    return {
      name: error.name,
      message: error.message,
      exitCode: ExitCode.ERROR,
      hint: 'Inspect current instance state with `dartnode compute get <sid>`.',
    };
  }

  if (error instanceof WebhookVerificationError || error instanceof OAuthCallbackError) {
    return {
      name: error.name,
      message: error.message,
      exitCode: ExitCode.USAGE,
    };
  }

  if (error instanceof DartNodeError) {
    return {
      name: error.name,
      message: error.message,
      exitCode: ExitCode.ERROR,
    };
  }

  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
      exitCode: ExitCode.ERROR,
    };
  }

  return {
    name: 'Error',
    message: String(error),
    exitCode: ExitCode.ERROR,
  };
}
