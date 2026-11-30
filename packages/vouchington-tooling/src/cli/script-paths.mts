import type { ScriptCommand } from './parse.mts'

export const SCRIPT_PATHS: Record<ScriptCommand, { command: string; path: string }> = {
  'gha-output': { command: 'bash', path: 'scripts/gha/write-github-multiline-output.sh' },
  'gha-needs-results': { command: 'bash', path: 'scripts/gha/check-needs-results.sh' },
  'download-with-diagnostics': {
    command: 'bash',
    path: 'scripts/gha/download-with-diagnostics.sh',
  },
  'allocate-browser-safe-ports': {
    command: 'python3',
    path: 'scripts/allocate-browser-safe-ports.py',
  },
  'prepare-trivy-db': { command: 'bash', path: 'scripts/gha/prepare-trivy-db.sh' },
  'make-shard-matrix': { command: 'bash', path: 'scripts/gha/make-shard-matrix.sh' },
  'install-github-release': { command: 'bash', path: 'scripts/gha/install-github-release.sh' },
  'run-with-timeout': { command: 'bash', path: 'scripts/gha/run-with-timeout.sh' },
  'lint-links': { command: 'bash', path: 'scripts/gha/lint-links.sh' },
  'wait-for-apt-locks': { command: 'bash', path: 'scripts/gha/wait-for-apt-locks.sh' },
  'ghcr-package-retention': { command: 'bash', path: 'scripts/gha/ghcr-package-retention.sh' },
}
