export interface PnpmLicenseReportEntry {
  readonly name: string
  readonly versions?: readonly string[]
}

/** Shape emitted by `pnpm licenses list --json`. */
export type PnpmLicenseReport = Record<string, PnpmLicenseReportEntry[]>

export interface PnpmCommandResult {
  readonly error?: Error
  readonly status: number | null
  readonly stderr: string
  readonly stdout: string
}

export type PnpmExecutor = (
  command: string,
  args: readonly string[],
  options: { readonly cwd: string; readonly encoding: 'utf8'; readonly signal: AbortSignal },
) => PnpmCommandResult | Promise<PnpmCommandResult>
