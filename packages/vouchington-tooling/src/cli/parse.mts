import { parseGhaArtifactsCleanup } from './parse-gha-artifacts-cleanup.mts'
import { parseStoryCoverage } from './parse-story-coverage.mts'
import { parseForwardedCommand } from './parse-forwarded-commands.mts'
import { parseFreshBase } from './parse-fresh-base.mts'
import { commandNames } from './usage.mts'
import {
  parseAstGrepExamples,
  parseGhaWorkspacePolicy,
  parseGitleaksDirectoryScan,
  parseLinkSkill,
  parseRequireUpToDate,
} from './parse-options.mts'
import type { ParsedCli, ScriptCommand } from './parsed-cli.mts'

const SCRIPT_COMMANDS = new Set<ScriptCommand>([
  'gha-output',
  'prepare-trivy-db',
  'make-shard-matrix',
  'run-with-timeout',
  'lint-links',
  'wait-for-apt-locks',
])

export function parseCli(argv: readonly string[]): ParsedCli {
  const args = argv.slice(2)
  if (args.length === 0 || args[0] === '--help' || args[0] === '-h') return { kind: 'help' }
  if (args[0] === '--version' || args[0] === '-v') return { kind: 'version' }

  const [command, ...rest] = args
  const help = parseCommandHelp(command, rest)
  if (help) return help
  const forwarded = parseForwardedCommand(command, rest)
  if (forwarded) return forwarded
  if (command === 'link-skill') return parseLinkSkill(rest)
  if (command === 'require-up-to-date') return parseRequireUpToDate(rest)
  if (command === 'fresh-base') return parseFreshBase(rest)
  if (command === 'gitleaks-directory-scan') return parseGitleaksDirectoryScan(rest)
  if (command === 'ast-grep-examples') return parseAstGrepExamples(rest)
  if (command === 'gha-workspace-policy') return parseGhaWorkspacePolicy(rest)
  if (command === 'gha-artifacts-cleanup') return parseGhaArtifactsCleanup(rest)
  if (command === 'story-coverage') return parseStoryCoverage(rest)
  if (command !== undefined && SCRIPT_COMMANDS.has(command as ScriptCommand)) {
    return { kind: 'script', command: command as ScriptCommand, args: rest }
  }
  return { kind: 'error', message: `unknown command: ${command}` }
}

export function parseCommandHelp(
  command: string | undefined,
  rest: readonly string[],
): { kind: 'command-help'; command: string } | undefined {
  if (command === undefined || !commandNames().includes(command) || !helpBeforeSeparator(rest)) {
    return undefined
  }
  return { kind: 'command-help', command }
}

function helpBeforeSeparator(args: readonly string[]): boolean {
  const separator = args.indexOf('--')
  const options = separator === -1 ? args : args.slice(0, separator)
  return options.includes('--help') || options.includes('-h')
}
