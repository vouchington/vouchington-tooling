import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const script = join(
  process.cwd(),
  'packages/vouchington-tooling/scripts/gha/ghcr-package-retention.sh',
)
const temporaryDirectories: string[] = []

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { force: true, recursive: true })
  }
})

function runRetention(args: string[], extraEnv: NodeJS.ProcessEnv = {}, ghBody: string) {
  const root = mkdtempSync(join(tmpdir(), 'ghcr-retention-'))
  temporaryDirectories.push(root)
  // FAKE_STATE lets a fake gh remember earlier calls, to fail the first attempt only.
  const state = join(root, 'state')
  mkdirSync(state)
  const fakeBin = join(root, 'bin')
  mkdirSync(fakeBin)
  writeFileSync(join(fakeBin, 'gh'), `#!/usr/bin/env bash\nset -euo pipefail\n${ghBody}\n`)
  chmodSync(join(fakeBin, 'gh'), 0o755)
  return spawnSync('bash', [script, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${fakeBin}:${process.env.PATH ?? ''}`,
      FAKE_STATE: state,
      GHCR_API_RETRY_DELAY: '0',
      GHCR_DELETE_BUDGET_SECONDS: '',
      ...extraEnv,
    },
  })
}

describe('ghcr-package-retention', () => {
  it('requires package names and a valid owner type', () => {
    expect(runRetention([], {}, 'exit 99').status).toBe(2)
    expect(runRetention(['pkg'], { GHCR_OWNER_TYPE: 'org' }, 'exit 99').stderr).toContain(
      'GHCR_OWNER',
    )
    expect(runRetention(['pkg'], { GHCR_OWNER_TYPE: 'team' }, 'exit 99').status).toBe(2)
    expect(runRetention(['pkg'], { KEEP_MIN: 'nope' }, 'exit 99').status).toBe(2)
  })

  it('supports --dry-run and GHCR_PACKAGES', () => {
    const result = runRetention(
      ['--dry-run'],
      { KEEP_MIN: '0', GHCR_PACKAGES: 'one two' },
      `
if [[ "$*" == *"--method DELETE"* ]]; then
  echo "unexpected delete" >&2
  exit 1
fi
printf '%s\\n' '{"id":9,"metadata":{"container":{"tags":["sha-cccc"]}}}'
`,
    )
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('=== Processing one ===')
    expect(result.stdout).toContain('=== Processing two ===')
    expect(result.stdout).toContain('would delete: version 9')
    expect(runRetention(['--nope'], {}, 'exit 99').stderr).toContain('unknown argument')
  })

  it('keeps protected and recent versions then deletes the rest', () => {
    const result = runRetention(
      ['example%2Fapi'],
      { KEEP_MIN: '1' },
      `
if [[ "$*" == *"--method DELETE"* ]]; then
  echo "deleted"
  exit 0
fi
printf '%s\\n' \\
  '{"id":1,"metadata":{"container":{"tags":["latest"]}}}' \\
  '{"id":2,"metadata":{"container":{"tags":["sha-aaaa"]}}}' \\
  '{"id":3,"metadata":{"container":{"tags":["sha-bbbb"]}}}'
`,
    )
    expect({ status: result.status, stderr: result.stderr, stdout: result.stdout }).toMatchObject({
      status: 0,
    })
    expect(result.stdout).toContain('keep (protected tag): version 1')
    expect(result.stdout).toContain('keep (recent 1/1): version 2')
    expect(result.stdout).toContain('delete: version 3')
  })

  const listing = `printf '%s\\n' \\
  '{"id":1,"metadata":{"container":{"tags":["sha-aaaa"]}}}' \\
  '{"id":2,"metadata":{"container":{"tags":["sha-bbbb"]}}}'`

  it('retries a 5xx listing and a 429 delete, and counts a 404 after a retry as deleted', () => {
    const result = runRetention(
      ['pkg'],
      { KEEP_MIN: '0' },
      `
once() { [ ! -e "$FAKE_STATE/$1" ] && touch "$FAKE_STATE/$1"; }
if [[ "$*" == *"--method DELETE"*"/versions/1" ]]; then
  if once delete-1; then echo 'HTTP 429: rate limited (HTTP 429)' >&2; exit 1; fi
  exit 0
fi
if [[ "$*" == *"--method DELETE"*"/versions/2" ]]; then
  if once delete-2; then echo 'HTTP 502: Bad Gateway (HTTP 502)' >&2; exit 1; fi
  echo 'HTTP 404: Not Found (HTTP 404)' >&2; exit 1
fi
if once list; then echo 'HTTP 503: Unavailable (HTTP 503)' >&2; exit 1; fi
if once list-html; then echo 'gh: HTTP 504' >&2; exit 1; fi
${listing}
`,
    )
    expect({ status: result.status, stderr: result.stderr }).toMatchObject({ status: 0 })
    expect(result.stderr).toContain('retrying after 0s (attempt 1/4): HTTP 503')
    expect(result.stderr).toContain('retrying after 0s (attempt 2/4): gh: HTTP 504')
    expect(result.stdout).toContain('delete: version 1')
    expect(result.stdout).toContain('delete: version 2')
    expect(result.stdout).toContain('Deleted 2 version(s); 0 failed.')
  })

  it('reports failed deletes and exits 1 after trying the rest', () => {
    const result = runRetention(
      ['pkg'],
      { KEEP_MIN: '0', GHCR_API_ATTEMPTS: '2' },
      `
if [[ "$*" == *"--method DELETE"*"/versions/1" ]]; then echo 'HTTP 403: Forbidden (HTTP 403)' >&2; exit 1; fi
if [[ "$*" == *"--method DELETE"* ]]; then exit 0; fi
${listing}
`,
    )
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('::warning::Could not delete pkg version 1: HTTP 403')
    expect(result.stderr).not.toContain('retrying')
    expect(result.stdout).toContain('delete: version 2')
    expect(result.stdout).toContain('Deleted 1 version(s); 1 failed.')
    expect(result.stderr).toContain('::error::Could not delete 1 version(s).')
  })

  it('gives up after GHCR_API_ATTEMPTS, skips a missing package and fails on a listing error', () => {
    const failing = runRetention(
      ['pkg'],
      { GHCR_API_ATTEMPTS: '2' },
      `echo x >> "$FAKE_STATE/calls"; echo 'HTTP 500 (HTTP 500)' >&2; exit 1`,
    )
    expect(failing.status).toBe(1)
    expect(failing.stderr).toContain('::error::Could not list pkg versions: HTTP 500')
    expect(failing.stderr.match(/retrying/g)).toHaveLength(1)
    const missing = runRetention(['gone'], {}, `echo 'Not Found (HTTP 404)' >&2; exit 1`)
    expect(missing.status).toBe(0)
    expect(missing.stdout).toContain('no such package, skipping')
  })

  // Bash's SECONDS counts whole seconds, so it can reach 1 a few milliseconds after the script
  // starts. A 2s budget leaves the first delete at least 1s; that delete's 2s sleep then spends it.
  it(
    'stops deleting once GHCR_DELETE_BUDGET_SECONDS have passed and validates it',
    { timeout: 15_000 },
    () => {
      const result = runRetention(
        ['pkg'],
        { KEEP_MIN: '0', GHCR_DELETE_BUDGET_SECONDS: '2' },
        `
if [[ "$*" == *"--method DELETE"* ]]; then sleep 2; exit 0; fi
${listing}
`,
      )
      expect(result.status).toBe(0)
      expect(result.stdout).toContain('delete: version 1')
      expect(result.stdout).not.toContain('version 2')
      expect(result.stdout).toContain('Deleted 1 version(s); 0 failed.')
      expect(result.stdout).toContain(
        '::notice::Stopped deleting after GHCR_DELETE_BUDGET_SECONDS=2',
      )
      const invalid = runRetention(['pkg'], { GHCR_DELETE_BUDGET_SECONDS: 'soon' }, 'exit 99')
      expect(invalid.status).toBe(2)
      expect(invalid.stderr).toContain('GHCR_DELETE_BUDGET_SECONDS must be a non-negative integer')
    },
  )
})
