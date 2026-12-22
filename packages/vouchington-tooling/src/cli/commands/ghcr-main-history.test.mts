import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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

const sha = (n: number) => String(n).padStart(40, '0')
const digest = (n: number) => `sha256:${String(n).padStart(64, '0')}`
const old = '2020-01-01T00:00:00Z'
const days = (n: number) =>
  new Date(Date.now() - n * 86_400_000).toISOString().replace(/\.\d+Z$/, 'Z')

interface Version {
  id: number
  name: string
  created_at: string
  updated_at: string
  metadata: { container: { tags: string[] } }
}

function version(id: number, tags: string[], created = old, updated = created): Version {
  return {
    id,
    name: digest(id),
    created_at: created,
    updated_at: updated,
    metadata: { container: { tags } },
  }
}

function shell(cwd: string, command: string, args: string[]) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8' })
  expect(result.status).toBe(0)
}

function setup(
  pages: Record<string, Version[] | string>,
  commits = 3,
  shallow = false,
  registry: Record<string, unknown> = {},
) {
  const root = mkdtempSync(join(tmpdir(), 'ghcr-history-'))
  temporaryDirectories.push(root)
  const repository = join(root, 'repo')
  mkdirSync(repository)
  shell(repository, 'git', ['init', '-q'])
  const revisions: string[] = []
  for (let index = 0; index < commits; index += 1) {
    shell(repository, 'git', [
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@example.com',
      'commit',
      '-q',
      '--allow-empty',
      '-m',
      `c${index}`,
    ])
    revisions.push(
      spawnSync('git', ['rev-parse', 'HEAD'], { cwd: repository, encoding: 'utf8' }).stdout.trim(),
    )
  }
  if (shallow) {
    writeFileSync(join(repository, '.git', 'shallow'), `${revisions[0]}\n`)
  }
  const bin = join(root, 'bin')
  mkdirSync(bin)
  const deletes = join(root, 'deletes')
  writeFileSync(deletes, '')
  writeFileSync(join(root, 'pages.json'), JSON.stringify(pages))
  writeFileSync(join(root, 'registry.json'), JSON.stringify(registry))
  const fetches = join(root, 'fetches')
  writeFileSync(fetches, '')
  writeFileSync(
    join(bin, 'gh'),
    `#!/usr/bin/env bash
set -euo pipefail
if [ "$1" = auth ]; then [ -z "\${FAKE_NO_AUTH:-}" ] || exit 1; echo test-token; exit 0; fi
if [ "$1" = api ] && [ "$2" = user ]; then echo octocat; exit 0; fi
once() { [ -n "\${!1:-}" ] && [ ! -e "${root}/$1" ] && touch "${root}/$1"; }
if [ "$1" = api ] && [ "$2" = --method ]; then
  if [ -e "${root}/FAKE_DELETE_502" ]; then echo 'HTTP 404: Not Found (HTTP 404)' >&2; exit 1; fi
  echo "$4" >> "${deletes}"
  if once FAKE_DELETE_502; then echo 'HTTP 502: Bad Gateway (HTTP 502)' >&2; exit 1; fi
  exit 0
fi
if once FAKE_LIST_502; then echo 'HTTP 502: Bad Gateway (HTTP 502)' >&2; exit 1; fi
path=\${!#}
path=\${path%%\\?*}
package=$(basename "$(dirname "$path")")
jq -r --arg package "$package" '.[$package] | if type == "string" then . else "[" + (map(tojson) | join(",")) + "]" end' "${join(root, 'pages.json')}" |
  { read -r first || true; case "$first" in HTTP*) echo "$first" >&2; exit 1 ;; *) echo "$first" ;; esac; }
`,
  )
  chmodSync(join(bin, 'gh'), 0o755)
  writeFileSync(
    join(bin, 'curl'),
    `#!/usr/bin/env bash
set -euo pipefail
config=$(cat)
url=\${!#}
key=$(basename "$url")
case "$url" in
  */token\\?*)
    key=__token
    case "$config" in
      'user = "'*:*'"') echo "$url basic-user=\${config%%:*}" >> "${fetches}" ;;
      *) echo 'token request without basic auth' >&2; exit 22 ;;
    esac
    default='{"token":"reg-token"}'
    ;;
  *)
    case "$config" in
      *'Bearer reg-token'*) echo "$url" >> "${fetches}" ;;
      *) echo 'manifest request without the exchanged bearer token' >&2; exit 22 ;;
    esac
    default='{}'
    ;;
esac
out="${join(root, 'manifest.out')}.$$"
jq -e --arg key "$key" --argjson default "$default" '.[$key] // $default' "${join(root, 'registry.json')}" > "$out"
if jq -e 'type == "string"' "$out" > /dev/null; then
  case "$(jq -r . "$out")" in
    RAW:*) jq -r . "$out" | cut -c5- ;;
    *) jq -r . "$out" >&2; exit 22 ;;
  esac
  exit 0
fi
cat "$out"
`,
  )
  chmodSync(join(bin, 'curl'), 0o755)
  return { repository, bin, deletes, fetches, revisions }
}

// Ambient CI variables the scripts read, which must not leak into a test unless it sets them.
const ambient = /^(GH_TOKEN|GITHUB_TOKEN|GITHUB_REPOSITORY_OWNER|GHCR_.*|KEEP_MIN|PROTECTED_.*)$/

function run(context: ReturnType<typeof setup>, args: string[], extraEnv: NodeJS.ProcessEnv = {}) {
  return spawnSync('bash', [script, '--main-history', ...args], {
    cwd: context.repository,
    encoding: 'utf8',
    env: {
      ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !ambient.test(name))),
      PATH: `${context.bin}:${process.env.PATH ?? ''}`,
      GHCR_OWNER_TYPE: 'org',
      GHCR_OWNER: 'acme',
      GHCR_API_RETRY_DELAY: '0',
      ...extraEnv,
    },
  })
}

function deleted(context: ReturnType<typeof setup>) {
  return readFileSync(context.deletes, 'utf8').trim().split('\n').filter(Boolean)
}

describe('ghcr-package-retention --main-history', { timeout: 60_000 }, () => {
  it('plans main, unmerged and orphan deletions as a dry run by default', () => {
    const context = setup({ api: [] })
    const [first, second, third] = context.revisions as [string, string, string]
    const pages = {
      api: [
        version(1, [`sha-${first}`], days(30)),
        version(2, [`sha-${second}`], days(20)),
        version(3, [`sha-${third}`], days(10)),
        version(4, [`sha-${sha(7)}`], days(10)),
        version(5, [`sha-${sha(8)}`], days(1)),
        version(6, [], days(40)),
        version(7, [`sha256-abc`], days(10)),
        version(8, ['latest'], days(10)),
      ],
    }
    writeFileSync(join(context.bin, '..', 'pages.json'), JSON.stringify(pages))
    const result = run(context, ['api'], { GHCR_KEEP_MAIN: '2' })
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('· api: 8 version(s)')
    expect(result.stdout).toContain('would delete 1 sha-' + first + ' (main)')
    expect(result.stdout).toContain('would delete 4 sha-' + sha(7) + ' (unmerged)')
    expect(result.stdout).toContain('would delete 6 <untagged> (orphan)')
    expect(result.stdout).not.toContain('delete 5 ')
    expect(result.stdout).not.toContain('delete 7 ')
    expect(result.stdout).toContain('Dry run: 3 version(s) would be deleted.')
    expect(deleted(context)).toEqual([])
  })

  it('deletes with --apply and reads packages from GHCR_PACKAGES', () => {
    const context = setup({ api: [], web: [] }, 2)
    const first = context.revisions[0]
    writeFileSync(
      join(context.bin, '..', 'pages.json'),
      JSON.stringify({
        api: [version(1, [`sha-${first}`], days(5)), version(2, [`sha-${context.revisions[1]}`])],
        web: [],
      }),
    )
    const result = run(context, ['--apply'], { GHCR_PACKAGES: 'api web', GHCR_KEEP_MAIN: '1' })
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('deleted 2')
    expect(result.stdout).toContain('Deleted 1 version(s).')
    expect(deleted(context)).toEqual(['orgs/acme/packages/container/api/versions/2'])
  })

  it('previews and applies the same oldest-first rounds under one limit', () => {
    const expired = (id: number, age: number) => version(id, [`sha-${sha(id)}`], days(age))
    const context = setup({
      api: [expired(3, 20), expired(1, 40), expired(2, 30)],
      web: [expired(4, 10)],
      empty: [],
    })
    const env = { GHCR_PACKAGES: 'web empty api api', GHCR_DELETE_LIMIT: '3' }
    const preview = run(context, ['--plan-only'], env)
    expect(preview.status).toBe(0)
    expect(preview.stdout.match(/\w+: would delete \d+/g)).toEqual([
      'api: would delete 1',
      'web: would delete 4',
      'api: would delete 2',
    ])
    expect(preview.stdout).toContain('api: 1 eligible version(s) remaining')
    expect(preview.stdout).toContain('web: 0 eligible version(s) remaining')
    expect(preview.stdout).toContain('empty: 0 eligible version(s) remaining')
    expect(deleted(context)).toEqual([])
    const applied = run(context, ['--apply'], env)
    expect(applied.status).toBe(0)
    expect(applied.stdout).toContain('api: 1 eligible version(s) remaining')
    expect(deleted(context)).toEqual([
      'orgs/acme/packages/container/api/versions/1',
      'orgs/acme/packages/container/web/versions/4',
      'orgs/acme/packages/container/api/versions/2',
    ])
  })

  it('charges mandatory pauses against the preview time budget', () => {
    const context = setup({
      api: Array.from({ length: 10 }, (_, id) => version(id, [`sha-${sha(id)}`])),
    })
    // Unsetting SECONDS removes Bash's timer behavior so only simulated pauses spend the budget.
    const clock = join(context.bin, 'clock.sh')
    writeFileSync(clock, 'unset SECONDS\nSECONDS=0\n')
    const result = run(context, ['--plan-only', 'api'], {
      BASH_ENV: clock,
      GHCR_DELETE_LIMIT: '10',
      GHCR_DELETE_BUDGET_SECONDS: '3',
    })
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('::notice::Stopped deleting')
    expect(result.stdout).toContain('api: 7 eligible version(s) remaining')
    expect(deleted(context)).toEqual([])
  })

  it('retains noncanonical tags, recently updated images and attachments within the margin', () => {
    const context = setup({
      api: [
        version(1, ['sha-abcd'], days(20)),
        version(2, [`sha-${sha(2)}`, 'latest'], days(20)),
        version(3, [`sha-${sha(3)}`], days(20), days(1)),
        version(4, [], days(21)),
        version(5, [], days(22)),
      ],
    })
    const result = run(context, ['--plan-only', 'api'])
    expect(result.status).toBe(0)
    expect(result.stdout.match(/would delete \d+/g)).toEqual(['would delete 5'])
    expect(deleted(context)).toEqual([])
  })

  it('rejects conflicting modes and invalid limits before deleting', () => {
    const context = setup({ api: [version(1, [`sha-${sha(1)}`])] })
    expect(run(context, ['--plan-only', '--apply', 'api']).status).toBe(2)
    for (const limit of ['0', '201', 'many']) {
      expect(run(context, ['--apply', 'api'], { GHCR_DELETE_LIMIT: limit }).status).toBe(2)
    }
    expect(deleted(context)).toEqual([])
  })

  it('skips missing packages and fails on other listing errors', () => {
    const context = setup({ gone: 'HTTP 404: Not Found (HTTP 404)', broken: 'HTTP 500 (HTTP 500)' })
    const skipped = run(context, ['gone'])
    expect(skipped.status).toBe(0)
    expect(skipped.stdout).toContain('· gone: no such package, skipping')
    const failed = run(context, ['broken'])
    expect(failed.status).toBe(1)
    expect(failed.stderr).toContain('::error::Could not list broken versions')
  })

  it('retries a 502 listing and counts a 404 after a 502 delete as deleted', () => {
    const context = setup({ api: [] }, 2)
    writeFileSync(
      join(context.bin, '..', 'pages.json'),
      JSON.stringify({
        api: [
          version(1, [`sha-${context.revisions[0]}`], days(5)),
          version(2, [`sha-${context.revisions[1]}`]),
        ],
      }),
    )
    const result = run(context, ['--apply', 'api'], {
      GHCR_KEEP_MAIN: '1',
      FAKE_LIST_502: '1',
      FAKE_DELETE_502: '1',
    })
    expect({ status: result.status, stderr: result.stderr }).toMatchObject({ status: 0 })
    expect(result.stderr.match(/retrying after 0s \(attempt 1\/4\): HTTP 502/g)).toHaveLength(2)
    expect(result.stdout).toContain('Deleted 1 version(s).')
    expect(deleted(context)).toEqual(['orgs/acme/packages/container/api/versions/2'])
  })

  it('stops at GHCR_DELETE_BUDGET_SECONDS and fails on a delete that keeps failing', () => {
    const context = setup({ api: [] }, 2)
    writeFileSync(
      join(context.bin, '..', 'pages.json'),
      JSON.stringify({
        api: [
          version(1, [`sha-${context.revisions[0]}`], days(5)),
          version(2, [`sha-${context.revisions[1]}`]),
        ],
      }),
    )
    const stopped = run(context, ['--apply', 'api'], {
      GHCR_KEEP_MAIN: '1',
      GHCR_DELETE_BUDGET_SECONDS: '1',
      FAKE_LIST_502: '1',
      GHCR_API_RETRY_DELAY: '1',
    })
    expect(stopped.status).toBe(0)
    expect(stopped.stdout).toContain('api: 1 eligible version(s) remaining')
    expect(stopped.stdout).toContain('Deleted 0 version(s).')
    expect(stopped.stdout).toContain('::notice::Stopped deleting')
    expect(deleted(context)).toEqual([])
    writeFileSync(join(context.bin, '..', 'FAKE_DELETE_502'), '')
    const failed = run(context, ['--apply', 'api'], { GHCR_KEEP_MAIN: '1' })
    expect(failed.status).toBe(1)
    expect(failed.stderr).toContain('::error::Could not delete api version 2: HTTP 404')
  })

  it('validates its inputs', () => {
    const context = setup({ api: [] })
    expect(run(context, ['api'], { GHCR_KEEP_MAIN: '0' }).stderr).toContain('GHCR_KEEP_MAIN')
    expect(run(context, ['api'], { GHCR_KEEP_MAIN: 'x' }).status).toBe(2)
    expect(run(context, ['api'], { GHCR_UNMERGED_MIN_AGE_DAYS: '-1' }).stderr).toContain(
      'GHCR_UNMERGED_MIN_AGE_DAYS',
    )
    expect(run(context, []).status).toBe(2)
    expect(run(context, ['--bogus']).stderr).toContain('unknown argument')
    const shallow = setup({ api: [] }, 2, true)
    expect(run(shallow, ['api']).stderr).toContain('full main history')
  })

  describe('referenced manifests', () => {
    // 1 is the old main image, 2 the kept one; 10 and 11 are its platform manifests, 12 is
    // referenced as a subject, and 13 is a true orphan. All attachments predate the kept image.
    const index = {
      [digest(2)]: { manifests: [{ digest: digest(10) }, { digest: digest(11) }] },
      [digest(10)]: { subject: { digest: digest(12) } },
    }

    function prepare(
      pages: string,
      registry: Record<string, unknown> = index,
    ): ReturnType<typeof setup> {
      const context = setup({ [pages]: [] }, 3, false, registry)
      const [first, second] = context.revisions as [string, string, string]
      writeFileSync(
        join(context.bin, '..', 'pages.json'),
        JSON.stringify({
          [pages]: [
            version(1, [`sha-${first}`], days(30)),
            version(2, [`sha-${second}`], days(20)),
            version(10, [], days(60)),
            version(11, [], days(60)),
            version(12, ['sha256-abc'], days(60)),
            version(13, [], days(60)),
          ],
        }),
      )
      return context
    }

    it('keeps platform manifests and subjects of a kept index but deletes true orphans', () => {
      const context = prepare('api')
      const result = run(context, ['api', '--apply'], { GHCR_KEEP_MAIN: '1' })
      expect(result.status).toBe(0)
      expect(deleted(context)).toEqual([
        'orgs/acme/packages/container/api/versions/1',
        'orgs/acme/packages/container/api/versions/13',
      ])
      expect(readFileSync(context.fetches, 'utf8')).toContain(
        `https://ghcr.io/v2/acme/api/manifests/${digest(10)}`,
      )
    })

    it('reports the same plan in a dry run without deleting', () => {
      const context = prepare('api')
      const result = run(context, ['api'], { GHCR_KEEP_MAIN: '1' })
      expect(result.stdout).toContain('would delete 13 <untagged> (orphan)')
      expect(result.stdout).not.toMatch(/delete 1[012] /)
      expect(result.stdout).toContain('Dry run: 2 version(s) would be deleted.')
      expect(deleted(context)).toEqual([])
    })

    it('exchanges the token once per package and uses the owner env for user packages', () => {
      const context = prepare('team%2Fapi')
      const result = run(context, ['team%2Fapi'], {
        GHCR_KEEP_MAIN: '1',
        GHCR_OWNER_TYPE: 'user',
        GHCR_OWNER: '',
        GITHUB_REPOSITORY_OWNER: 'octocat',
        GH_TOKEN: 'secret',
      })
      expect(result.status).toBe(0)
      const fetched = readFileSync(context.fetches, 'utf8')
      expect(fetched).toContain('/v2/octocat/team/api/manifests/')
      expect(fetched.match(/\/token\?scope=repository:octocat\/team\/api:pull/g)).toHaveLength(1)
      expect(fetched).toContain('basic-user=user = "octocat')
      expect(fetched).not.toContain('secret')
    })

    it('requires an owner', () => {
      const context = prepare('api')
      const result = run(context, ['api'], { GHCR_OWNER_TYPE: 'user', GHCR_OWNER: '' })
      expect(result.status).toBe(2)
      expect(result.stderr).toContain('::error::ghcr-package-retention: GHCR_OWNER is required')
    })

    it('deletes nothing when the token exchange fails or has no token', () => {
      for (const token of ['HTTP 401', { nothing: true }]) {
        const context = prepare('api', { __token: token })
        const result = run(context, ['api', '--apply'], { GHCR_KEEP_MAIN: '1' })
        expect(result.status).toBe(1)
        expect(result.stderr).toMatch(/Could not get a registry token|had no token/)
        expect(deleted(context)).toEqual([])
      }
    })

    it('falls back to gh auth token and fails when there is none', () => {
      const context = prepare('api')
      expect(
        run(context, ['api'], { GHCR_KEEP_MAIN: '1', GH_TOKEN: '', GITHUB_TOKEN: '' }).status,
      ).toBe(0)
      const result = run(context, ['api'], {
        GHCR_KEEP_MAIN: '1',
        GH_TOKEN: '',
        GITHUB_TOKEN: '',
        FAKE_NO_AUTH: '1',
      })
      expect(result.status).toBe(1)
      expect(result.stderr).toContain('gh auth token failed')
    })

    it('deletes nothing when a kept manifest is malformed JSON', () => {
      const context = prepare('api', { [digest(2)]: 'RAW:{not json' })
      const result = run(context, ['api', '--apply'], { GHCR_KEEP_MAIN: '1' })
      expect(result.status).toBe(1)
      expect(result.stderr).toContain('::error::Could not parse manifest')
      expect(deleted(context)).toEqual([])
    })

    it('deletes nothing when a kept manifest cannot be read', () => {
      const context = prepare('api', { [digest(2)]: 'HTTP 500' })
      const result = run(context, ['api', '--apply'], { GHCR_KEEP_MAIN: '1' })
      expect(result.status).toBe(1)
      expect(result.stderr).toContain('::error::Could not read manifest')
      expect(deleted(context)).toEqual([])
    })
  })
})
