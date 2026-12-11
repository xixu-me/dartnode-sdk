import { Command } from 'commander';
import {
  CONFIG_SETTABLE_KEYS,
  configKeyToField,
  parseConfigSetting,
  redactConfig,
} from '../config/store.js';
import type { CliContext } from '../context.js';
import { renderKeyValue } from '../output/format.js';

export function createConfigCommand(ctx: CliContext): Command {
  const cfg = new Command('config').description('Inspect and modify CLI profile settings');

  cfg
    .command('path')
    .description('Print the active configuration file path')
    .action(() => {
      ctx.print({
        jsonValue: { path: ctx.configStore.filePath, exists: ctx.configStore.exists() },
        quietValues: [ctx.configStore.filePath],
        renderHuman: () => ctx.configStore.filePath,
      });
    });

  cfg
    .command('show')
    .description('Display configuration with all secrets redacted')
    .action(() => {
      const redacted = redactConfig(ctx.configStore.load());
      ctx.print({
        jsonValue: redacted,
        quietValues: [ctx.configStore.filePath],
        renderHuman: () => JSON.stringify(redacted, null, 2),
      });
    });

  cfg
    .command('set <key> <value>')
    .description(`Set a profile setting (${CONFIG_SETTABLE_KEYS.join(', ')})`)
    .action((key: string, value: string) => {
      const profileName = ctx.getActiveProfileName();
      const patch = parseConfigSetting(key, value);
      const field = configKeyToField(key);
      const normalized = patch[field];
      ctx.configStore.upsertProfile(profileName, patch);

      ctx.print({
        jsonValue: { profile: profileName, key, value: normalized },
        quietValues: [String(normalized)],
        renderHuman: () =>
          `${ctx.colors.green('✓')} Set ${ctx.colors.bold(key)} = ${String(normalized)} on profile "${profileName}".`,
      });
    });

  cfg
    .command('get <key>')
    .description(`Get a profile setting (${CONFIG_SETTABLE_KEYS.join(', ')})`)
    .action((key: string) => {
      const field = configKeyToField(key);
      const { name, profile } = ctx.getActiveProfile();
      const value = profile[field];

      ctx.print({
        jsonValue: { profile: name, key, value: value ?? null },
        quietValues: value === undefined ? [] : [String(value)],
        renderHuman: () =>
          renderKeyValue(
            [
              ['Profile', name],
              [key, value === undefined ? ctx.colors.dim('(unset)') : String(value)],
            ],
            ctx.colors,
          ),
      });
    });

  cfg
    .command('unset <key>')
    .description(`Unset a profile setting (${CONFIG_SETTABLE_KEYS.join(', ')})`)
    .action((key: string) => {
      const field = configKeyToField(key);
      const profileName = ctx.getActiveProfileName();
      ctx.configStore.upsertProfile(profileName, { [field]: undefined });

      ctx.print({
        jsonValue: { profile: profileName, key, unset: true },
        quietValues: [key],
        renderHuman: () =>
          `${ctx.colors.green('✓')} Unset ${ctx.colors.bold(key)} on profile "${profileName}".`,
      });
    });

  return cfg;
}
