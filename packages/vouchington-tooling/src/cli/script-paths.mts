import type { ScriptCommand } from './parsed-cli.mts'

export const SCRIPT_PATHS: Record<ScriptCommand, { command: string; path: string }> = {
  'gha-output': { command: 'bash', path: 'scripts/gha/write-github-multiline-output.sh' },
  'prepare-trivy-db': { command: 'bash', path: 'scripts/gha/prepare-trivy-db.sh' },
  'make-shard-matrix': { command: 'bash', path: 'scripts/gha/make-shard-matrix.sh' },
  'run-with-timeout': { command: 'bash', path: 'scripts/gha/run-with-timeout.sh' },
  'lint-links': { command: 'bash', path: 'scripts/gha/lint-links.sh' },
  'wait-for-apt-locks': { command: 'bash', path: 'scripts/gha/wait-for-apt-locks.sh' },
}
