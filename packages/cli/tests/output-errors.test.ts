import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  AuthenticationError,
  BadRequestError,
  ConflictError,
  DartNodeAbortError,
  DartNodeConfigError,
  DartNodeConnectionError,
  DartNodeRateLimitThrottleError,
  DartNodeTimeoutError,
  DartNodeValidationError,
  InternalServerError,
  NotFoundError,
  PaymentRequiredError,
  PermissionDeniedError,
  RateLimitError,
  WaitTimeoutError,
  WebhookVerificationError,
} from '@xixu-me/dartnode-sdk';
import {
  CLI_VERSION,
  CliContext,
  CliError,
  createColorizer,
  displayWidth,
  ExitCode,
  formatBalanceSummary,
  formatOs,
  formatStatus,
  normalizeError,
  renderKeyValue,
  renderTable,
  Spinner,
  stripAnsi,
} from '../src/index.js';
import { createBufferStream } from './helpers.js';

describe('Output formatting & error normalization', () => {
  it('keeps CLI_VERSION synchronized with package.json', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
      version: string;
    };
    expect(CLI_VERSION).toBe(pkg.version);
  });

  it('renders aligned tables, key-value pairs, OS, status, and balance', () => {
    const c = createColorizer(false);
    expect(renderTable([{ key: 'id', header: 'ID' }], [], c)).toBe('(no results)');

    const table = renderTable(
      [
        { key: 'id', header: 'ID', align: 'right' },
        { key: 'name', header: 'NAME' },
      ],
      [
        { id: '1', name: 'alpha' },
        { id: '100', name: 'beta' },
      ],
      c,
    );
    expect(table.split('\n')).toHaveLength(4);
    expect(table).toContain('100  beta');

    const kv = renderKeyValue(
      [
        ['ID', '123'],
        ['Hostname', 'web-1\nweb-2'],
      ],
      c,
    );
    expect(kv).toContain('ID:');
    expect(kv).toContain('Hostname:  web-1\n           web-2');

    // CJK wide characters measure width 2
    expect(displayWidth('中文')).toBe(4);
    expect(displayWidth('abc')).toBe(3);

    // FORCE_COLOR=0 disables color even in a TTY
    const ctxNoColor = new CliContext({
      stdout: createBufferStream(true),
      stderr: createBufferStream(true),
      env: { FORCE_COLOR: '0' },
    });
    expect(ctxNoColor.useColor).toBe(false);

    expect(formatOs('Ubuntu 24.04')).toBe('Ubuntu 24.04');
    expect(formatOs({ img: 6, version: 21 })).toBe('img:6 / ver:21');
    expect(formatOs(undefined)).toBe('-');

    expect(formatBalanceSummary(-25.5, 'USD', c)).toContain('$25.50 USD credit');
    expect(formatBalanceSummary(10, 'USD', c)).toContain('$10.00 USD due');
    expect(formatBalanceSummary(0, 'USD', c)).toBe('$0.00 USD');

    const ansiColors = createColorizer(true);
    expect(stripAnsi(formatStatus('running', ansiColors))).toBe('running');
  });

  it('starts, updates, and stops Spinner cleanly', () => {
    const stream = createBufferStream(true);
    const spinner = new Spinner(stream, true, createColorizer(false), 'Working…');
    spinner.start();
    spinner.update('Almost done…');
    spinner.stop('Done');
    expect(stream.output).toContain('Working…');
    expect(stream.output).toContain('Almost done…');
    expect(stream.output).toContain('Done\n');
  });

  it('maps SDK & CLI errors to standardized exit codes and actionable hints', () => {
    const apiInit = {
      status: 500,
      message: 'boom',
      body: null,
      headers: new Headers(),
      method: 'GET',
      url: 'https://api.dartnode.net/v1/x',
    };

    expect(normalizeError(new CliError('bad arg', ExitCode.USAGE, 'try --help'))).toMatchObject({
      exitCode: ExitCode.USAGE,
      hint: 'try --help',
    });
    expect(normalizeError(new DartNodeConfigError('missing'))).toMatchObject({
      exitCode: ExitCode.USAGE,
    });
    expect(normalizeError(new DartNodeValidationError('sid', 'bad'))).toMatchObject({
      exitCode: ExitCode.USAGE,
    });
    expect(normalizeError(new AuthenticationError({ ...apiInit, status: 401 }))).toMatchObject({
      exitCode: ExitCode.AUTH,
    });
    expect(normalizeError(new PermissionDeniedError({ ...apiInit, status: 403 }))).toMatchObject({
      exitCode: ExitCode.AUTH,
    });
    expect(normalizeError(new NotFoundError({ ...apiInit, status: 404 }))).toMatchObject({
      exitCode: ExitCode.NOT_FOUND,
    });
    expect(normalizeError(new PaymentRequiredError({ ...apiInit, status: 402 }))).toMatchObject({
      exitCode: ExitCode.CONFLICT,
    });
    expect(normalizeError(new ConflictError({ ...apiInit, status: 409 }))).toMatchObject({
      exitCode: ExitCode.CONFLICT,
    });
    expect(normalizeError(new RateLimitError({ ...apiInit, status: 429 }))).toMatchObject({
      exitCode: ExitCode.RATE_LIMIT,
    });
    expect(
      normalizeError(new DartNodeRateLimitThrottleError('write', Date.now() + 5000)),
    ).toMatchObject({
      exitCode: ExitCode.RATE_LIMIT,
    });
    expect(normalizeError(new BadRequestError({ ...apiInit, status: 400 }))).toMatchObject({
      exitCode: ExitCode.USAGE,
    });
    expect(normalizeError(new InternalServerError(apiInit))).toMatchObject({
      exitCode: ExitCode.ERROR,
    });
    expect(normalizeError(new DartNodeTimeoutError(5000))).toMatchObject({
      exitCode: ExitCode.ERROR,
    });
    expect(normalizeError(new DartNodeConnectionError('net down'))).toMatchObject({
      exitCode: ExitCode.ERROR,
    });
    expect(normalizeError(new WaitTimeoutError(1000, undefined))).toMatchObject({
      exitCode: ExitCode.ERROR,
    });
    expect(normalizeError(new WebhookVerificationError('bad sig'))).toMatchObject({
      exitCode: ExitCode.USAGE,
    });
    expect(normalizeError(new DartNodeAbortError())).toMatchObject({
      exitCode: ExitCode.INTERRUPTED,
    });

    const cancelErr = new Error('cancelled');
    cancelErr.name = 'ExitPromptError';
    expect(normalizeError(cancelErr)).toMatchObject({ exitCode: ExitCode.INTERRUPTED });
  });
});
