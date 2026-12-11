/**
 * Programmatic entry point for `@xixu-me/dartnode-cli`.
 *
 * @packageDocumentation
 */
export { CLI_VERSION } from './version.js';
export { createProgram, runCli } from './program.js';
export {
  CliContext,
  type CliRuntimeDeps,
  type GlobalOptions,
  type ReadableStdinLike,
  type ResolvedAuth,
  type TokenSource,
} from './context.js';
export {
  ConfigStore,
  CONFIG_SETTABLE_KEYS,
  DEFAULT_PROFILE,
  assertValidProfileName,
  parseConfigSetting,
  redactConfig,
  resolveConfigPath,
  validateBaseUrl,
  type CliConfigFile,
  type ConfigSettableKey,
  type OAuthProfileConfig,
  type OutputFormat,
  type ProfileConfig,
} from './config/store.js';
export {
  CliError,
  ExitCode,
  normalizeError,
  type ExitCodeValue,
  type NormalizedError,
} from './errors.js';
export {
  Spinner,
  createColorizer,
  displayWidth,
  emitOutput,
  formatBalanceSummary,
  formatOs,
  formatStatus,
  renderKeyValue,
  renderTable,
  stripAnsi,
  type Colorizer,
  type TableColumn,
  type WritableStreamLike,
} from './output/format.js';
export {
  confirmDangerousAction,
  type DangerousConfirmationOptions,
  type PromptAdapter,
  type SelectChoice,
} from './prompts.js';
export {
  SUPPORTED_SHELLS,
  generateCompletionScript,
  type ShellType,
} from './commands/completion.js';
