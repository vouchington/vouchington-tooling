import type { ParsedGhaArtifactsCleanup } from './parse-gha-artifacts-cleanup.mts'
import type { ParsedStoryCoverage } from './parse-story-coverage.mts'

export type ParsedCli =
  | { kind: 'help' }
  | { kind: 'command-help'; command: string }
  | { kind: 'version' }
  | { kind: 'error'; message: string }
  | { kind: 'with-host-lock'; args: string[] }
  | { kind: 'host-storage'; args: string[] }
  | { kind: 'script'; command: ScriptCommand; args: string[] }
  | { kind: 'verify-workflow-secrets'; args: string[] }
  | { kind: 'dead-code'; args: string[] }
  | { kind: 'link-skill'; name: string; sourceRoot: string; targetRoot: string }
  | { kind: 'worktree'; args: string[] }
  | { kind: 'cloc'; args: string[] }
  | { kind: 'trivy-policy'; args: string[] }
  | { kind: 'docker-image-mirror'; args: string[] }
  | { kind: 'workspace-registry-check'; args: string[] }
  | { kind: 'storybook-browser-runner'; args: string[] }
  | { kind: 'require-up-to-date'; remote: string; branch: string }
  | { kind: 'fresh-base'; remote?: string; branch?: string; skipFetch: boolean }
  | { kind: 'gitleaks-directory-scan'; config: string; directory?: string }
  | { kind: 'ast-grep-examples'; rules: string; config: string }
  | {
      kind: 'gha-workspace-policy'
      root?: string
      workflowDirectories?: string[]
      actionDirectories?: string[]
    }
  | ParsedGhaArtifactsCleanup
  | ParsedStoryCoverage

export type ScriptCommand =
  | 'gha-output'
  | 'prepare-trivy-db'
  | 'make-shard-matrix'
  | 'run-with-timeout'
  | 'lint-links'
  | 'wait-for-apt-locks'
