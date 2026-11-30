import { describe, expect, it, vi } from 'vitest'

vi.mock('./commands/cloc.mts', () => ({
  runClocCommand: vi.fn(async () => 0),
}))
vi.mock('./commands/coverage-scope-check.mts', () => ({
  runCoverageScopeCheckCommand: vi.fn(() => 0),
}))
vi.mock('./commands/trivy-policy.mts', () => ({
  runTrivyPolicyCommand: vi.fn(async () => 0),
}))
vi.mock('./commands/docker-image-mirror.mts', () => ({
  runDockerImageMirrorCommand: vi.fn(async () => 0),
}))
vi.mock('./commands/workspace-registry-check.mts', () => ({
  runWorkspaceRegistryCheckCommand: vi.fn(async () => 0),
}))
vi.mock('./commands/storybook-browser-runner.mts', () => ({
  runStorybookBrowserRunnerCommand: vi.fn(async () => 0),
}))
vi.mock('./commands/worktree.mts', () => ({
  runWorktreeCommand: vi.fn(() => 0),
}))

import { runCli } from './index.mts'
import { runWorktreeCommand } from './commands/worktree.mts'
import { runClocCommand } from './commands/cloc.mts'
import { runCoverageScopeCheckCommand } from './commands/coverage-scope-check.mts'
import { runTrivyPolicyCommand } from './commands/trivy-policy.mts'
import { runWorkspaceRegistryCheckCommand } from './commands/workspace-registry-check.mts'
import { runDockerImageMirrorCommand } from './commands/docker-image-mirror.mts'
import { runStorybookBrowserRunnerCommand } from './commands/storybook-browser-runner.mts'

describe('runCli extract command dispatch', () => {
  it('forwards the cloc subcommand and its arguments', async () => {
    await expect(runCli(['node', 'vouchington', 'cloc', '--config', 'c.json'])).resolves.toBe(0)
    expect(runClocCommand).toHaveBeenCalledWith(['--config', 'c.json'])
  })

  it('forwards the coverage-scope-check subcommand and its arguments', async () => {
    await expect(
      runCli(['node', 'vouchington', 'coverage-scope-check', '--include', '**/*.ts']),
    ).resolves.toBe(0)
    expect(runCoverageScopeCheckCommand).toHaveBeenCalledWith(['--include', '**/*.ts'])
  })

  it('forwards the trivy-policy and docker-image-mirror subcommands', async () => {
    await expect(runCli(['node', 'vouchington', 'trivy-policy', '--root', '.'])).resolves.toBe(0)
    expect(runTrivyPolicyCommand).toHaveBeenCalledWith(['--root', '.'])
    await expect(
      runCli(['node', 'vouchington', 'docker-image-mirror', '--mirror', 'm']),
    ).resolves.toBe(0)
    expect(runDockerImageMirrorCommand).toHaveBeenCalledWith(['--mirror', 'm'])
  })

  it('forwards the workspace-registry-check subcommand and its arguments', async () => {
    await expect(
      runCli(['node', 'vouchington', 'workspace-registry-check', '--tooling-group', 't']),
    ).resolves.toBe(0)
    expect(runWorkspaceRegistryCheckCommand).toHaveBeenCalledWith(['--tooling-group', 't'])
  })

  it('forwards the storybook-browser-runner subcommand and its arguments', async () => {
    await expect(
      runCli(['node', 'vouchington', 'storybook-browser-runner', '--project', 'p']),
    ).resolves.toBe(0)
    expect(runStorybookBrowserRunnerCommand).toHaveBeenCalledWith(['--project', 'p'])
  })

  it('forwards the worktree subcommand and its arguments', () => {
    expect(runCli(['node', 'vouchington', 'worktree', 'reclaim', '--yes'])).toBe(0)
    expect(runWorktreeCommand).toHaveBeenCalledWith(['reclaim', '--yes'])
  })
})
