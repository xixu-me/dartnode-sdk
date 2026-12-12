import { Command } from 'commander';
import type { CliContext } from '../context.js';
import { CliError, ExitCode } from '../errors.js';

export type ShellType = 'bash' | 'zsh' | 'fish' | 'powershell';

export const SUPPORTED_SHELLS: readonly ShellType[] = Object.freeze([
  'bash',
  'zsh',
  'fish',
  'powershell',
]);

interface CommandNode {
  name: string;
  aliases: string[];
  description: string;
  options: string[];
  subcommands: CommandNode[];
}

function sanitizeIdentifier(value: string): string {
  return value.replace(/[^A-Za-z0-9._:-]/g, '');
}

function sanitizeDescription(value: string): string {
  return value
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapePosixSingle(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

function escapeZshDescribe(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/:/g, '\\:');
}

function escapeFishSingle(value: string): string {
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

function escapePowerShellSingle(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function collectCommandTree(cmd: Command): CommandNode {
  const options: string[] = [];
  for (const opt of cmd.options) {
    if (opt.long) options.push(sanitizeIdentifier(opt.long));
    if (opt.short) options.push(sanitizeIdentifier(opt.short));
  }
  return {
    name: sanitizeIdentifier(cmd.name()),
    aliases: cmd.aliases().map(sanitizeIdentifier).filter(Boolean),
    description: sanitizeDescription(cmd.description()),
    options,
    subcommands: cmd.commands.map(collectCommandTree),
  };
}

function expandNames(cmd: CommandNode): string[] {
  return [cmd.name, ...cmd.aliases];
}

function generateBash(root: CommandNode): string {
  const topNames = root.subcommands.flatMap(expandNames);
  const topWords = [...topNames, ...root.options].join(' ');
  const globalOpts = root.options.join(' ');

  const subCases = root.subcommands
    .map((cmd) => {
      const pattern = expandNames(cmd).map(escapePosixSingle).join('|');
      const subNames = cmd.subcommands.flatMap(expandNames);
      const words = [...subNames, ...cmd.options, globalOpts].filter(Boolean).join(' ');
      return `    ${pattern})\n      COMPREPLY=( $(compgen -W ${escapePosixSingle(words)} -- "$cur") )\n      return 0\n      ;;`;
    })
    .join('\n');

  const thirdCases = root.subcommands
    .flatMap((cmd) =>
      cmd.subcommands
        .filter((sub) => sub.subcommands.length > 0)
        .map((sub) => {
          const patterns = expandNames(cmd).flatMap((p) =>
            expandNames(sub).map((s) => escapePosixSingle(`${p}:${s}`)),
          );
          const nested = sub.subcommands.flatMap(expandNames).join(' ');
          return `    ${patterns.join('|')})\n      COMPREPLY=( $(compgen -W ${escapePosixSingle(nested)} -- "$cur") )\n      return 0\n      ;;`;
        }),
    )
    .join('\n');

  return `# Bash completion for dartnode
# Install: eval "$(dartnode completion bash)"
_dartnode_completions() {
  local cur cmd sub
  COMPREPLY=()
  cur="\${COMP_WORDS[COMP_CWORD]}"

  if [[ \${COMP_CWORD} -eq 1 ]]; then
    COMPREPLY=( $(compgen -W ${escapePosixSingle(topWords)} -- "$cur") )
    return 0
  fi

  cmd="\${COMP_WORDS[1]}"
  if [[ \${COMP_CWORD} -ge 3 ]]; then
    sub="\${COMP_WORDS[2]}"
    case "\${cmd}:\${sub}" in
${thirdCases}
    esac
  fi

  case "$cmd" in
${subCases}
  esac
}
complete -F _dartnode_completions dartnode
`;
}

function generateZsh(root: CommandNode): string {
  const topLines = root.subcommands
    .flatMap((c) =>
      expandNames(c).map(
        (name) => `    ${escapePosixSingle(`${name}:${escapeZshDescribe(c.description)}`)}`,
      ),
    )
    .join('\n');

  const subCases = root.subcommands
    .filter((cmd) => cmd.subcommands.length > 0)
    .map((cmd) => {
      const pattern = expandNames(cmd).map(escapePosixSingle).join('|');
      const subs = cmd.subcommands
        .flatMap((s) =>
          expandNames(s).map((name) =>
            escapePosixSingle(`${name}:${escapeZshDescribe(s.description)}`),
          ),
        )
        .join(' ');
      return `    ${pattern})\n      local -a subcmds=(${subs})\n      _describe 'subcommand' subcmds\n      ;;`;
    })
    .join('\n');

  const thirdCases = root.subcommands
    .flatMap((cmd) =>
      cmd.subcommands
        .filter((sub) => sub.subcommands.length > 0)
        .map((sub) => {
          const patterns = expandNames(cmd).flatMap((p) =>
            expandNames(sub).map((s) => escapePosixSingle(`${p}:${s}`)),
          );
          const nested = sub.subcommands
            .flatMap((n) =>
              expandNames(n).map((name) =>
                escapePosixSingle(`${name}:${escapeZshDescribe(n.description)}`),
              ),
            )
            .join(' ');
          return `    ${patterns.join('|')})\n      local -a leafcmds=(${nested})\n      _describe 'action' leafcmds\n      ;;`;
        }),
    )
    .join('\n');

  return `#compdef dartnode
# Zsh completion for dartnode
# Install: eval "$(dartnode completion zsh)"
_dartnode() {
  local -a commands=(
${topLines}
  )

  if (( CURRENT == 2 )); then
    _describe 'command' commands
    return
  fi

  if (( CURRENT == 4 )); then
    case "\${words[2]}:\${words[3]}" in
${thirdCases}
    esac
  fi

  if (( CURRENT == 3 )); then
    case "\${words[2]}" in
${subCases}
    esac
  fi
}
compdef _dartnode dartnode
`;
}

function generateFish(root: CommandNode): string {
  const lines: string[] = [
    '# Fish completion for dartnode',
    '# Install: dartnode completion fish | source',
  ];
  for (const cmd of root.subcommands) {
    const cmdNames = expandNames(cmd);
    for (const name of cmdNames) {
      lines.push(
        `complete -c dartnode -f -n '__fish_use_subcommand' -a ${escapeFishSingle(name)} -d ${escapeFishSingle(cmd.description)}`,
      );
    }

    const allChildNames = cmd.subcommands.flatMap(expandNames);
    const notSeenChild =
      allChildNames.length > 0
        ? `; and not __fish_seen_subcommand_from ${allChildNames.join(' ')}`
        : '';

    for (const sub of cmd.subcommands) {
      for (const subName of expandNames(sub)) {
        lines.push(
          `complete -c dartnode -f -n ${escapeFishSingle(`__fish_seen_subcommand_from ${cmdNames.join(' ')}${notSeenChild}`)} -a ${escapeFishSingle(subName)} -d ${escapeFishSingle(sub.description)}`,
        );
      }

      if (sub.subcommands.length > 0) {
        const subNames = expandNames(sub);
        const leafNames = sub.subcommands.flatMap(expandNames);
        const cond = `__fish_seen_subcommand_from ${cmdNames.join(' ')}; and __fish_seen_subcommand_from ${subNames.join(' ')}; and not __fish_seen_subcommand_from ${leafNames.join(' ')}`;
        for (const leaf of sub.subcommands) {
          for (const leafName of expandNames(leaf)) {
            lines.push(
              `complete -c dartnode -f -n ${escapeFishSingle(cond)} -a ${escapeFishSingle(leafName)} -d ${escapeFishSingle(leaf.description)}`,
            );
          }
        }
      }
    }
  }
  return `${lines.join('\n')}\n`;
}

function generatePowerShell(root: CommandNode): string {
  const topList = root.subcommands.flatMap(expandNames).map(escapePowerShellSingle).join(', ');
  const mapEntries = root.subcommands
    .flatMap((cmd) => {
      const subs = cmd.subcommands.flatMap(expandNames).map(escapePowerShellSingle).join(', ');
      return expandNames(cmd).map((name) => `    ${escapePowerShellSingle(name)} = @(${subs})`);
    })
    .join('\n');

  const thirdEntries = root.subcommands
    .flatMap((cmd) =>
      cmd.subcommands
        .filter((sub) => sub.subcommands.length > 0)
        .flatMap((sub) => {
          const leaves = sub.subcommands
            .flatMap(expandNames)
            .map(escapePowerShellSingle)
            .join(', ');
          return expandNames(cmd).flatMap((p) =>
            expandNames(sub).map(
              (s) => `    ${escapePowerShellSingle(`${p}:${s}`)} = @(${leaves})`,
            ),
          );
        }),
    )
    .join('\n');

  return `# PowerShell completion for dartnode
# Install: dartnode completion powershell | Out-String | Invoke-Expression
Register-ArgumentCompleter -Native -CommandName dartnode -ScriptBlock {
  param($wordToComplete, $commandAst, $cursorPosition)
  $tokens = $commandAst.CommandElements | ForEach-Object { $_.Extent.Text }
  $topCommands = @(${topList})
  $subMap = @{
${mapEntries}
  }
  $leafMap = @{
${thirdEntries}
  }

  if ($tokens.Count -eq 1 -or ($tokens.Count -eq 2 -and $wordToComplete -ne '')) {
    $topCommands | Where-Object { $_ -like "$wordToComplete*" } | ForEach-Object {
      [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_)
    }
    return
  }

  $cmd = $tokens[1]
  if ($tokens.Count -eq 2 -or ($tokens.Count -eq 3 -and $wordToComplete -ne '')) {
    if ($subMap.ContainsKey($cmd)) {
      $subMap[$cmd] | Where-Object { $_ -like "$wordToComplete*" } | ForEach-Object {
        [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_)
      }
    }
    return
  }

  $key = "$($tokens[1]):$($tokens[2])"
  if ($leafMap.ContainsKey($key)) {
    $leafMap[$key] | Where-Object { $_ -like "$wordToComplete*" } | ForEach-Object {
      [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_)
    }
  }
}
`;
}

/** Generates a shell completion script from the active Commander command tree. */
export function generateCompletionScript(program: Command, shell: ShellType): string {
  const tree = collectCommandTree(program);
  switch (shell) {
    case 'bash':
      return generateBash(tree);
    case 'zsh':
      return generateZsh(tree);
    case 'fish':
      return generateFish(tree);
    case 'powershell':
      return generatePowerShell(tree);
  }
}

export function createCompletionCommand(program: Command, ctx: CliContext): Command {
  return new Command('completion')
    .description(`Generate shell completion script (${SUPPORTED_SHELLS.join(', ')})`)
    .argument('<shell>', `Target shell: ${SUPPORTED_SHELLS.join(', ')}`)
    .action((shellRaw: string) => {
      const shell = shellRaw.toLowerCase() as ShellType;
      if (!SUPPORTED_SHELLS.includes(shell)) {
        throw new CliError(
          `Unsupported shell "${shellRaw}". Expected one of: ${SUPPORTED_SHELLS.join(', ')}.`,
          ExitCode.USAGE,
        );
      }
      const script = generateCompletionScript(program, shell);
      ctx.stdout.write(script);
    });
}
