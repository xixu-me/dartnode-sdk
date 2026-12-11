import pc from 'picocolors';
import type { OutputFormat } from '../config/store.js';

// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1B\[[0-9;]*m/g;

/** Removes ANSI escape codes to measure visible width. */
export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, '');
}

/**
 * Computes terminal column width for a string, handling ANSI codes, combining
 * marks (width 0), East Asian Wide/Fullwidth CJK glyphs (width 2), and astral
 * emoji (width 2).
 */
export function displayWidth(text: string): number {
  const clean = stripAnsi(text);
  let width = 0;
  for (const ch of clean) {
    const cp = ch.codePointAt(0);
    if (cp === undefined) continue;
    // Control chars & combining diacritical marks
    if (
      cp <= 0x1f ||
      (cp >= 0x7f && cp <= 0x9f) ||
      (cp >= 0x0300 && cp <= 0x036f) ||
      (cp >= 0x1ab0 && cp <= 0x1aff) ||
      (cp >= 0x1dc0 && cp <= 0x1dff) ||
      (cp >= 0x20d0 && cp <= 0x20ff) ||
      (cp >= 0xfe00 && cp <= 0xfe0f) ||
      (cp >= 0xfe20 && cp <= 0xfe2f) ||
      cp === 0x200d
    ) {
      continue;
    }
    if (isWideCodePoint(cp)) {
      width += 2;
    } else {
      width += 1;
    }
  }
  return width;
}

function isWideCodePoint(cp: number): boolean {
  return (
    cp >= 0x1100 &&
    (cp <= 0x115f ||
      cp === 0x2329 ||
      cp === 0x232a ||
      (cp >= 0x2e80 && cp <= 0x3247 && cp !== 0x303f) ||
      (cp >= 0x3250 && cp <= 0x4dbf) ||
      (cp >= 0x4e00 && cp <= 0xa4c6) ||
      (cp >= 0xa960 && cp <= 0xa97c) ||
      (cp >= 0xac00 && cp <= 0xd7a3) ||
      (cp >= 0xf900 && cp <= 0xfaff) ||
      (cp >= 0xfe10 && cp <= 0xfe19) ||
      (cp >= 0xfe30 && cp <= 0xfe6b) ||
      (cp >= 0xff01 && cp <= 0xff60) ||
      (cp >= 0xffe0 && cp <= 0xffe6) ||
      (cp >= 0x1f300 && cp <= 0x1faff) ||
      (cp >= 0x20000 && cp <= 0x3fffd))
  );
}

function sanitizeCell(value: string): string {
  return value.replace(/\r?\n/g, ' ');
}

export interface Colorizer {
  bold(s: string): string;
  dim(s: string): string;
  red(s: string): string;
  green(s: string): string;
  yellow(s: string): string;
  cyan(s: string): string;
  blue(s: string): string;
  gray(s: string): string;
}

const IDENTITY_COLORS: Colorizer = {
  bold: (s) => s,
  dim: (s) => s,
  red: (s) => s,
  green: (s) => s,
  yellow: (s) => s,
  cyan: (s) => s,
  blue: (s) => s,
  gray: (s) => s,
};

export function createColorizer(enabled: boolean): Colorizer {
  if (!enabled) return IDENTITY_COLORS;
  return {
    bold: pc.bold,
    dim: pc.dim,
    red: pc.red,
    green: pc.green,
    yellow: pc.yellow,
    cyan: pc.cyan,
    blue: pc.blue,
    gray: pc.gray,
  };
}

export interface TableColumn {
  key: string;
  header: string;
  align?: 'left' | 'right' | undefined;
}

/** Renders a clean borderless CLI table aligned by terminal display width. */
export function renderTable(
  columns: readonly TableColumn[],
  rows: readonly Record<string, string>[],
  colors: Colorizer,
): string {
  if (rows.length === 0) {
    return colors.dim('(no results)');
  }

  const sanitizedRows = rows.map((row) => {
    const out: Record<string, string> = {};
    for (const col of columns) {
      out[col.key] = sanitizeCell(row[col.key] ?? '');
    }
    return out;
  });

  const widths = columns.map((col) => {
    const headerLen = displayWidth(col.header);
    const maxCell = sanitizedRows.reduce((max, row) => {
      const len = displayWidth(row[col.key] ?? '');
      return Math.max(max, len);
    }, 0);
    return Math.max(headerLen, maxCell);
  });

  const pad = (val: string, width: number, align: 'left' | 'right' = 'left'): string => {
    const visible = displayWidth(val);
    const padding = ' '.repeat(Math.max(0, width - visible));
    return align === 'right' ? `${padding}${val}` : `${val}${padding}`;
  };

  const headerLine = columns
    .map((col, i) => colors.bold(pad(col.header, widths[i]!, col.align)))
    .join('  ');
  const separatorLine = columns.map((_col, i) => colors.dim('─'.repeat(widths[i]!))).join('  ');
  const bodyLines = sanitizedRows.map((row) =>
    columns
      .map((col, i) => pad(row[col.key] ?? '', widths[i]!, col.align))
      .join('  ')
      .trimEnd(),
  );

  return [headerLine, separatorLine, ...bodyLines].join('\n');
}

/** Renders aligned key-value detail rows, properly indenting multi-line values. */
export function renderKeyValue(
  entries: ReadonlyArray<readonly [string, string]>,
  colors: Colorizer,
): string {
  const maxKey = entries.reduce((max, [k]) => Math.max(max, displayWidth(k)), 0);
  const continuationIndent = ' '.repeat(maxKey + 3);
  return entries
    .map(([key, value]) => {
      const padding = ' '.repeat(Math.max(0, maxKey - displayWidth(key)));
      const lines = value.split(/\r?\n/);
      const first = `${colors.dim(`${key}:${padding}`)}  ${lines[0] ?? ''}`;
      if (lines.length === 1) return first;
      const rest = lines.slice(1).map((line) => `${continuationIndent}${line}`);
      return [first, ...rest].join('\n');
    })
    .join('\n');
}

/** Colorizes common DartNode status strings consistently. */
export function formatStatus(status: string, colors: Colorizer): string {
  switch (status.toLowerCase()) {
    case 'running':
    case 'active':
    case 'paid':
    case 'available':
    case 'in stock':
    case 'enabled':
    case 'valid':
    case 'ok':
      return colors.green(status);
    case 'provisioning':
    case 'pending':
    case 'unpaid':
      return colors.yellow(status);
    case 'stopped':
    case 'suspended':
    case 'terminated':
    case 'overdue':
    case 'sold out':
    case 'failed':
      return colors.red(status);
    default:
      return colors.cyan(status);
  }
}

/** Formats DartNode's OS field (documented string or live `{ img, version }` object). */
export function formatOs(os: string | { img: number; version: number } | undefined): string {
  if (os === undefined) return '-';
  if (typeof os === 'string') return os;
  return `img:${os.img} / ver:${os.version}`;
}

/** Formats DartNode's balance (negative = credit available). */
export function formatBalanceSummary(balance: number, currency: string, colors: Colorizer): string {
  if (balance < 0) {
    return `${colors.green(`$${Math.abs(balance).toFixed(2)} ${currency} credit`)} ${colors.dim(`(raw: ${balance.toFixed(2)})`)}`;
  }
  if (balance > 0) {
    return `${colors.red(`$${balance.toFixed(2)} ${currency} due`)} ${colors.dim(`(raw: ${balance.toFixed(2)})`)}`;
  }
  return `$0.00 ${currency}`;
}

export interface WritableStreamLike {
  write(chunk: string): boolean | void;
  isTTY?: boolean | undefined;
  columns?: number | undefined;
}

const BRAILLE_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'] as const;
const ASCII_FRAMES = ['-', '\\', '|', '/'] as const;

function truncateToWidth(text: string, maxCols: number): string {
  if (maxCols <= 1 || displayWidth(text) <= maxCols) return text;
  let out = '';
  let w = 0;
  for (const ch of stripAnsi(text)) {
    const cw = displayWidth(ch);
    if (w + cw > maxCols - 1) break;
    out += ch;
    w += cw;
  }
  return `${out}…`;
}

/** Lightweight, zero-dependency TTY spinner writing exclusively to stderr. */
export class Spinner {
  private timer: ReturnType<typeof setInterval> | undefined;
  private started = false;
  private frameIndex = 0;
  private message: string;
  private readonly frames: readonly string[];

  constructor(
    private readonly stream: WritableStreamLike,
    private readonly enabled: boolean,
    private readonly colors: Colorizer,
    initialMessage: string,
    asciiOnly = false,
  ) {
    this.message = initialMessage;
    this.frames = asciiOnly ? ASCII_FRAMES : BRAILLE_FRAMES;
  }

  start(): this {
    if (!this.enabled || this.timer) return this;
    this.started = true;
    this.render();
    this.timer = setInterval(() => {
      this.frameIndex = (this.frameIndex + 1) % this.frames.length;
      this.render();
    }, 80);
    this.timer.unref?.();
    return this;
  }

  update(message: string): void {
    this.message = message;
    if (this.enabled && this.started) this.render();
  }

  stop(finalLine?: string): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    if (this.enabled && this.started) {
      this.stream.write('\r\x1B[2K');
      this.started = false;
    }
    if (finalLine) {
      this.stream.write(`${finalLine}\n`);
    }
  }

  private render(): void {
    const frame = this.colors.cyan(this.frames[this.frameIndex]!);
    const maxCols = Math.max(20, (this.stream.columns ?? 80) - 3);
    const msg = truncateToWidth(sanitizeCell(this.message), maxCols);
    this.stream.write(`\r\x1B[2K${frame} ${msg}`);
  }
}

/** Prints JSON output (pretty in TTY, compact when piped). */
export function stringifyJson(value: unknown, pretty: boolean): string {
  return pretty ? JSON.stringify(value, null, 2) : JSON.stringify(value);
}

/** Helper to write a formatted payload respecting `table` / `json` / `quiet`. */
export function emitOutput(options: {
  format: OutputFormat;
  stdout: WritableStreamLike;
  jsonValue: unknown;
  quietValues?: readonly (string | number)[] | undefined;
  renderHuman: () => string;
}): void {
  if (options.format === 'json') {
    options.stdout.write(`${stringifyJson(options.jsonValue, Boolean(options.stdout.isTTY))}\n`);
    return;
  }
  if (options.format === 'quiet') {
    const lines = options.quietValues ?? [];
    if (lines.length > 0) {
      options.stdout.write(`${lines.join('\n')}\n`);
    }
    return;
  }
  const rendered = options.renderHuman();
  if (rendered !== '') {
    options.stdout.write(`${rendered}\n`);
  }
}
