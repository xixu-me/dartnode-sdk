import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FetchLike } from '@xixu-me/dartnode-sdk';
import { ConfigStore } from '../src/config/store.js';
import type { PromptAdapter } from '../src/prompts.js';
import { runCli } from '../src/program.js';

export interface BufferStream {
  output: string;
  isTTY?: boolean | undefined;
  write(chunk: string): boolean;
}

export function createBufferStream(isTTY = false): BufferStream {
  const stream: BufferStream = {
    output: '',
    isTTY,
    write(chunk: string) {
      stream.output += chunk;
      return true;
    },
  };
  return stream;
}

export interface CapturedHttp {
  url: string;
  method: string;
  headers: Headers;
  body: string | null;
  json: unknown;
}

export function okJson(data: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ success: true, data }), {
    status: 200,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

export function errJson(message: string, status: number): Response {
  return new Response(JSON.stringify({ success: false, message }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export function createMockFetch(
  responses: Array<Response | ((req: CapturedHttp) => Response | Promise<Response>)>,
): { fetch: FetchLike; calls: CapturedHttp[] } {
  const calls: CapturedHttp[] = [];
  let idx = 0;

  const fetch: FetchLike = async (input, init) => {
    const body = typeof init.body === 'string' ? init.body : null;
    let json: unknown = undefined;
    if (body) {
      try {
        json = JSON.parse(body) as unknown;
      } catch {
        json = undefined;
      }
    }
    const req: CapturedHttp = {
      url: input,
      method: (init.method ?? 'GET').toUpperCase(),
      headers: new Headers(init.headers),
      body,
      json,
    };
    calls.push(req);
    const handler = responses[Math.min(idx, responses.length - 1)];
    idx += 1;
    if (!handler) throw new Error('No mock response registered');
    if (typeof handler === 'function') return handler(req);
    return handler.clone();
  };

  return { fetch, calls };
}

export function createTempStore(): { dir: string; store: ConfigStore; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'dartnode-cli-test-'));
  const store = new ConfigStore(join(dir, 'config.json'));
  return {
    dir,
    store,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

export function createScriptedPrompts(script: {
  inputs?: string[];
  passwords?: string[];
  confirms?: boolean[];
  selects?: unknown[];
  checkboxes?: unknown[][];
}): PromptAdapter {
  const inputs = [...(script.inputs ?? [])];
  const passwords = [...(script.passwords ?? [])];
  const confirms = [...(script.confirms ?? [])];
  const selects = [...(script.selects ?? [])];
  const checkboxes = [...(script.checkboxes ?? [])];

  return {
    input: async () => {
      const next = inputs.shift();
      if (next === undefined) throw new Error('Unexpected input prompt');
      return next;
    },
    password: async () => {
      const next = passwords.shift();
      if (next === undefined) throw new Error('Unexpected password prompt');
      return next;
    },
    confirm: async () => {
      const next = confirms.shift();
      if (next === undefined) throw new Error('Unexpected confirm prompt');
      return next;
    },
    select: async <T>() => {
      const next = selects.shift();
      if (next === undefined) throw new Error('Unexpected select prompt');
      return next as T;
    },
    checkbox: async <T>() => {
      const next = checkboxes.shift();
      if (next === undefined) throw new Error('Unexpected checkbox prompt');
      return next as T[];
    },
  };
}

export async function execCli(
  argv: string[],
  options: {
    store?: ConfigStore;
    fetch?: FetchLike;
    env?: NodeJS.ProcessEnv;
    interactive?: boolean;
    prompts?: PromptAdapter;
    signal?: AbortSignal;
    readStdin?: () => Promise<Uint8Array>;
  } = {},
) {
  const stdout = createBufferStream(Boolean(options.interactive));
  const stderr = createBufferStream(Boolean(options.interactive));
  const code = await runCli(argv, {
    stdin: { isTTY: Boolean(options.interactive) },
    stdout,
    stderr,
    env: options.env ?? {},
    configStore: options.store,
    fetch: options.fetch,
    prompts: options.prompts,
    signal: options.signal,
    readStdin: options.readStdin,
  });
  return { code, stdout: stdout.output, stderr: stderr.output };
}
