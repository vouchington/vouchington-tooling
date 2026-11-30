const FORWARDED = [
  'with-host-lock',
  'host-storage',
  'nuget-central-version',
  'verify-workflow-secrets',
  'runner-policy',
  'dead-code',
  'worktree',
  'cloc',
  'coverage-scope-check',
  'trivy-policy',
  'docker-image-mirror',
  'workspace-registry-check',
  'storybook-browser-runner',
] as const

type Name = (typeof FORWARDED)[number]
type ForwardedCommand = { [K in Name]: { kind: K; args: string[] } }[Name]

export function parseForwardedCommand(
  command: string | undefined,
  args: string[],
): ForwardedCommand | undefined {
  const kind = FORWARDED.find((name) => name === command)
  return kind === undefined ? undefined : ({ kind, args } as ForwardedCommand)
}
