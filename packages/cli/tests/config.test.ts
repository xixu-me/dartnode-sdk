import { statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  assertValidProfileName,
  CliError,
  ConfigStore,
  parseConfigSetting,
  redactConfig,
  resolveConfigPath,
} from '../src/index.js';
import { createTempStore } from './helpers.js';

describe('ConfigStore & path resolution', () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()!();
  });

  it('resolves cross-platform config paths (env override, POSIX XDG, macOS/Linux fallback, Windows APPDATA)', () => {
    expect(resolveConfigPath({ DARTNODE_CONFIG: '/custom/dn.json' }, 'linux', '/home/u')).toBe(
      '/custom/dn.json',
    );
    expect(resolveConfigPath({ XDG_CONFIG_HOME: '/xdg' }, 'linux', '/home/u')).toBe(
      join('/xdg', 'dartnode', 'config.json'),
    );
    expect(resolveConfigPath({}, 'darwin', '/Users/u')).toBe(
      join('/Users/u', '.config', 'dartnode', 'config.json'),
    );
    expect(
      resolveConfigPath({ APPDATA: 'C:\\Users\\u\\AppData\\Roaming' }, 'win32', 'C:\\Users\\u'),
    ).toBe(join('C:\\Users\\u\\AppData\\Roaming', 'dartnode', 'config.json'));
  });

  it('stores multi-profile config with 0o600 permissions on POSIX and redacts secrets', () => {
    const tmp = createTempStore();
    cleanups.push(tmp.cleanup);

    tmp.store.upsertProfile('prod', { token: 'dnt_prod_secret_token_9999' }, { setActive: true });
    tmp.store.upsertProfile(
      'staging',
      {
        baseUrl: 'https://staging.dartnode.net/v1',
        oauth: {
          clientId: 'dna_123',
          clientSecret: 'dns_super_secret_4444',
          accessToken: 'dno_access_token_1111',
          refreshToken: 'dnr_refresh_token_2222',
          expiresAt: Date.UTC(2027, 0, 1),
          tokenType: 'Bearer',
        },
      },
      { setActive: false },
    );

    if (process.platform !== 'win32') {
      const mode = statSync(tmp.store.filePath).mode & 0o777;
      expect(mode).toBe(0o600);
    }

    const loaded = tmp.store.load();
    expect(loaded.activeProfile).toBe('prod');
    expect(Object.keys(loaded.profiles).sort()).toEqual(['prod', 'staging']);

    const redacted = redactConfig(loaded);
    const json = JSON.stringify(redacted);
    expect(json).not.toContain('dnt_prod_secret_token_9999');
    expect(json).not.toContain('dns_super_secret_4444');
    expect(json).not.toContain('dno_access_token_1111');
    expect(json).not.toContain('dnr_refresh_token_2222');
    expect(json).toContain('dnt_…9999');

    tmp.store.switchProfile('staging');
    expect(tmp.store.load().activeProfile).toBe('staging');

    const { deleted, config } = tmp.store.deleteProfile('staging');
    expect(deleted).toBe(true);
    expect(config.activeProfile).toBe('prod');
  });

  it('validates profile names (blocking prototype keys), config settings, and corrupt config JSON', () => {
    expect(() => assertValidProfileName('prod-us_1.0')).not.toThrow();
    expect(() => assertValidProfileName('bad profile!')).toThrow(CliError);
    for (const forbidden of ['__proto__', 'constructor', 'prototype', 'toString', '.', '..']) {
      expect(() => assertValidProfileName(forbidden)).toThrow(CliError);
    }

    expect(parseConfigSetting('base_url', 'https://api.dartnode.net/v1/')).toEqual({
      baseUrl: 'https://api.dartnode.net/v1',
    });
    expect(parseConfigSetting('output', 'json')).toEqual({ output: 'json' });
    expect(parseConfigSetting('timeout', '15000')).toEqual({ timeout: 15000 });
    expect(parseConfigSetting('max_retries', '3')).toEqual({ maxRetries: 3 });
    expect(parseConfigSetting('rate_limit_strategy', 'throw')).toEqual({
      rateLimitStrategy: 'throw',
    });

    expect(() => parseConfigSetting('base_url', 'ftp://bad')).toThrow(CliError);
    expect(() => parseConfigSetting('output', 'xml')).toThrow(CliError);
    expect(() => parseConfigSetting('timeout', '0')).toThrow(CliError);
    expect(() => parseConfigSetting('timeout', '0.1')).toThrow(CliError);
    expect(() => parseConfigSetting('max_retries', '')).toThrow(CliError);
    expect(() => parseConfigSetting('max_retries', '-1')).toThrow(CliError);
    expect(() => parseConfigSetting('rate_limit_strategy', 'invalid')).toThrow(CliError);
    expect(() => parseConfigSetting('token', 'dnt_x')).toThrow(CliError);

    const tmp = createTempStore();
    cleanups.push(tmp.cleanup);
    writeFileSync(tmp.store.filePath, '{corrupt', 'utf8');
    expect(() => new ConfigStore(tmp.store.filePath).load()).toThrow(CliError);

    writeFileSync(tmp.store.filePath, JSON.stringify({ version: 1, profiles: [] }), 'utf8');
    expect(() => new ConfigStore(tmp.store.filePath).load()).toThrow(CliError);

    // Malformed hand-edited oauth.expiresAt does not crash redactConfig
    const redacted = redactConfig({
      version: 1,
      activeProfile: 'default',
      profiles: {
        default: {
          oauth: {
            clientId: 'dna_1',
            accessToken: 'dno_1234567890',
            refreshToken: 'dnr_1234567890',
            expiresAt: Number.NaN,
            tokenType: 'Bearer',
          },
        },
      },
    });
    expect(JSON.stringify(redacted)).toContain('"expiresAt":"invalid"');
  });
});
