import { spawn } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

const script = join(
  resolve(dirname(fileURLToPath(import.meta.url)), '../../..'),
  '.github/actions/setup-node-pnpm/install.mjs',
)
const { buildArgs } = (await import(join(dirname(script), 'install-args.mjs'))) as {
  buildArgs: (ignoreScripts: boolean, filters?: string) => string[]
}
const { parseOptions, makeKiller, runAttempt, MAX_TIMER_MS } = (await import(script)) as {
  parseOptions: (env: Record<string, string | undefined>) => {
    timeoutSeconds: number
    attempts: number
    ignoreScripts: boolean
    graceMs: number
    backoffMs: number
  }
  makeKiller: (
    platform: string,
    run: (...args: unknown[]) => unknown,
  ) => (pid: number, signal: string) => void
  runAttempt: (
    args: string[],
    timeoutMs: number,
    graceMs: number,
    endMs: number,
    platform: string,
    kill: (pid: number, signal: string) => void,
  ) => Promise<{ timedOut: boolean; code: number; output: string }>
  MAX_TIMER_MS: number
}

// A fake pnpm that records its arguments and then acts out one behavior per call:
// ok, fail (exit 7), hang (sleep), or stubborn (ignore SIGTERM and sleep).
const fakePnpm = `#!/bin/sh
echo "$@" >> "$FAKE_LOG"
n=$(wc -l < "$FAKE_LOG" | tr -d ' ')
mode=$(echo "$FAKE_BEHAVIOR" | cut -d, -f"$n")
case "$mode" in
  download) echo $$ > "$FAKE_PID"; sleep 1.6; exit 0 ;;
  wakeups) for i in 1 2 3 4 5 6; do
      printf '12345678' > /dev/null
      sleep 0.25
    done
    exit 7 ;;
  silent) mkdir -p node_modules/.pnpm
    for i in 1 2 3 4 5 6; do
      printf '%8192s' x >> node_modules/.pnpm/partial.tgz
      sleep 0.4
    done
    exit 0 ;;
  progress) for i in 1 2 3 4; do echo downloading; sleep 0.4; done; exit 0 ;;
  ok) exit 0 ;;
  fail) exit 7 ;;
  net) echo "ERR_PNPM_META_FETCH_FAIL GET https://registry.npmjs.org/x: ETIMEDOUT" >&2; exit 1 ;;
  lock) echo "ERR_PNPM_OUTDATED_LOCKFILE ECONNRESET in a log line" >&2; exit 1 ;;
  notfound) echo "ERR_PNPM_FETCH_404 GET https://registry.npmjs.org/x: Not Found - 404" >&2; exit 1 ;;
  stubborn) trap '' TERM; while :; do sleep 1; done ;;
  *) sleep 30 & echo $! > "$FAKE_PID"; wait ;;
esac
`

async function install(behavior: string, env: Record<string, string | undefined> = {}) {
  const childEnv: NodeJS.ProcessEnv = {
    ...process.env,
    INSTALL_ATTEMPT_TIMEOUT_SECONDS: '1',
    INSTALL_RETRY_BACKOFF_MS: '10',
    ...env,
  }
  for (const [key, value] of Object.entries(env)) if (value === undefined) delete childEnv[key]
  const dir = mkdtempSync(join(tmpdir(), 'fake-pnpm-'))
  if (env.FAKE_MODULES) symlinkSync(env.FAKE_MODULES, join(dir, 'node_modules'))
  const log = join(dir, 'log')
  writeFileSync(log, '')
  writeFileSync(join(dir, 'pnpm'), fakePnpm)
  chmodSync(join(dir, 'pnpm'), 0o755)
  if (behavior.startsWith('download,')) {
    writeFileSync(
      join(dir, 'ss'),
      `#!/bin/sh
echo x >> samples
echo "pid=$(cat "$FAKE_PID"), sk:a bytes_received:$(wc -l < samples)"
`,
      { mode: 0o755 },
    )
  }
  const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>(
    (done) => {
      const child = spawn(process.execPath, [script], {
        cwd: dir,
        env: {
          ...childEnv,
          PATH: env.PATH ?? `${dir}${delimiter}${process.env.PATH}`,
          FAKE_LOG: log,
          FAKE_PID: join(dir, 'pid'),
          FAKE_BEHAVIOR: behavior,
        },
      })
      let stdout = ''
      let stderr = ''
      child.stdout.on('data', (chunk: Buffer) => (stdout += chunk))
      child.stderr.on('data', (chunk: Buffer) => (stderr += chunk))
      child.on('close', (code) => done({ code, stdout, stderr }))
    },
  )
  const calls = readFileSync(log, 'utf8').trim().split('\n').filter(Boolean)
  return { ...result, calls, pidFile: join(dir, 'pid') }
}

describe('setup-node-pnpm install options', () => {
  it('defaults to an 15s idle limit, 20s retry minimum, 3 attempts, a 1s backoff, and scripts enabled', () => {
    expect(parseOptions({})).toEqual({
      timeoutSeconds: 15,
      typicalSeconds: 20,
      attempts: 3,
      ignoreScripts: false,
      graceMs: 1000,
      backoffMs: 1000,
    })
    expect(parseOptions({ INSTALL_ATTEMPTS: ' ', INSTALL_IGNORE_SCRIPTS: 'true' })).toMatchObject({
      attempts: 3,
      ignoreScripts: true,
    })
  }, 30_000)

  it.each(['0', '-1', '1.5', 'abc', '1e3'])('rejects %s as a positive integer', (value) => {
    expect(() => parseOptions({ INSTALL_ATTEMPTS: value })).toThrow(/install-attempts/u)
    expect(() => parseOptions({ INSTALL_ATTEMPT_TIMEOUT_SECONDS: value })).toThrow(
      /install-attempt-timeout-seconds/u,
    )
  })

  it('rejects delays beyond the setTimeout maximum', () => {
    const seconds = Math.floor(MAX_TIMER_MS / 1000)
    expect(parseOptions({ INSTALL_ATTEMPT_TIMEOUT_SECONDS: String(seconds) }).timeoutSeconds).toBe(
      seconds,
    )
    expect(() => parseOptions({ INSTALL_ATTEMPT_TIMEOUT_SECONDS: String(seconds + 1) })).toThrow(
      /at most/u,
    )
    expect(parseOptions({ INSTALL_KILL_GRACE_MS: String(MAX_TIMER_MS) }).graceMs).toBe(MAX_TIMER_MS)
    expect(() => parseOptions({ INSTALL_KILL_GRACE_MS: String(MAX_TIMER_MS + 1) })).toThrow(
      /at most/u,
    )
  }, 30_000)

  it('builds append-only info args for progress detection', () => {
    expect(buildArgs(false)).toEqual([
      'install',
      '--frozen-lockfile',
      '--fetch-timeout=15000',
      '--config.fetch-retries=3',
      '--config.fetch-retry-mintimeout=1000',
      '--config.fetch-retry-maxtimeout=5000',
      '--reporter=append-only',
      '--loglevel=info',
    ])
    expect(buildArgs(false, 'web...\ntooling...')).toEqual([
      ...buildArgs(false),
      '--fail-if-no-match',
      '--filter',
      'web...',
      '--filter',
      'tooling...',
    ])
    expect(buildArgs(true)).toContain('--ignore-scripts')
    expect(buildArgs(false)).not.toContain('--ignore-scripts')
  }, 30_000)

  it('requires a match even for a single selector', () => {
    expect(buildArgs(false, 'web')).toContain('--fail-if-no-match')
  })
})

describe('setup-node-pnpm install.mjs', () => {
  it('runs once and passes the exit code through on success', async () => {
    const result = await install('ok', { INSTALL_IGNORE_SCRIPTS: 'true' })
    expect(result).toMatchObject({ code: 0 })
    expect(result.calls).toEqual([buildArgs(true).join(' ')])
  }, 30_000)

  it.each([true, false])(
    'reuses both filters on retry with ignoreScripts=%s',
    async (ignoreScripts) => {
      const result = await install('net,ok', {
        INSTALL_FILTERS: ' @vouchington/web... \r\n\n tooling... ',
        INSTALL_IGNORE_SCRIPTS: String(ignoreScripts),
      })
      const command = [
        ...buildArgs(ignoreScripts),
        '--fail-if-no-match',
        '--filter',
        '@vouchington/web...',
        '--filter',
        'tooling...',
      ].join(' ')
      expect(result.code).toBe(0)
      expect(result.calls).toEqual([command, command])
    },
  )

  it('keeps the full install for blank filters', async () => {
    const result = await install('ok', { INSTALL_FILTERS: ' \t\n ' })
    expect(result.calls).toEqual([buildArgs(false).join(' ')])
  })

  it.each(['web...\n --prod', '-r', 'web... --prod'])(
    'rejects invalid filters %j before spawning pnpm',
    async (filters) => {
      const result = await install('ok', { INSTALL_FILTERS: filters })
      expect(result.code).toBe(1)
      expect(result.stderr).toContain('install-filters')
      expect(result.calls).toEqual([])
    },
  )

  it('does not retry a non-timeout failure', async () => {
    const result = await install('fail,ok')
    expect(result.code).toBe(7)
    expect(result.calls).toHaveLength(1)
    expect(result.stdout).not.toContain('::warning::')
  }, 30_000)

  it.runIf(process.platform === 'linux')(
    'retries despite repeated eight-byte non-file writes',
    async () => {
      const result = await install('wakeups,ok')
      expect(result.code).toBe(0)
      expect(result.calls).toHaveLength(2)
      expect(result.stderr).toContain('(idle), last progress: none')
    },
  )

  it.runIf(process.platform === 'linux')(
    'keeps a silent download alive on one received byte per sample',
    async () => {
      const result = await install('download,fail')
      expect(result.code).toBe(0)
      expect(result.calls).toHaveLength(1)
    },
  )

  it.runIf(process.platform === 'linux')(
    'keeps a silent install alive as files grow on tmpfs',
    async () => {
      const modules = mkdtempSync('/dev/shm/pnpm-modules-')
      try {
        const result = await install('silent,fail', { FAKE_MODULES: modules })
        expect(result.code).toBe(0)
        expect(result.calls).toHaveLength(1)
      } finally {
        rmSync(modules, { recursive: true, force: true })
      }
    },
  )

  it('keeps a silent download alive while its file grows across idle windows', async () => {
    const result = await install('silent,fail')
    expect(result.code).toBe(0)
    expect(result.calls).toHaveLength(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toBe('')
  })

  it('lets output extend the attempt beyond the old fixed timeout', async () => {
    const result = await install('progress,fail')
    expect(result.code).toBe(0)
    expect(result.calls).toHaveLength(1)
  })

  it('stops even a progressing install at the shared deadline', async () => {
    const result = await install('progress,ok', { SETUP_NODE_PNPM_DEADLINE_SECONDS: '2' })
    expect(result.stderr).toContain('deadline 2s exceeded')
    expect(result.stderr).toMatch(/\(deadline\), last progress: stdout \+\d+ bytes/u)
    expect(result.calls).toHaveLength(1)
    expect(result.code).toBe(1)
  })

  it('counts backoff and cleanup before retrying a network failure', async () => {
    const result = await install('net,ok', {
      TYPICAL_INSTALL_SECONDS: '10',
      INSTALL_RETRY_BACKOFF_MS: '2000',
      SETUP_NODE_PNPM_DEADLINE_SECONDS: '12',
    })
    expect(result.code).toBe(1)
    expect(result.calls).toHaveLength(1)
    expect(result.stderr).toContain(
      'pnpm install attempt 1/3 failed with ERR_PNPM_META_FETCH_FAIL (registry.npmjs.org); deadline 12s cannot fit a 10s pnpm install retry',
    )
  })

  it('kills a hung attempt, warns, and retries with retry logging', async () => {
    const result = await install('hang,ok', {
      INSTALL_ATTEMPTS: '2',
      npm_config_registry: 'https://mirror.example:8443/npm/',
    })
    expect(result.code).toBe(0)
    expect(result.calls).toEqual([buildArgs(false).join(' '), buildArgs(false).join(' ')])
    expect(result.stdout).toMatch(
      /::warning::pnpm install attempt 1\/2 timed out after \d+s \(mirror\.example:8443\); retrying in 0\.01s/u,
    )
    const pid = Number(readFileSync(result.pidFile, 'utf8').trim())
    let alive = true
    for (let i = 0; i < 30 && alive; i++) {
      try {
        process.kill(pid, 0)
        await new Promise((done) => setTimeout(done, 100))
      } catch (error) {
        expect((error as NodeJS.ErrnoException).code).toBe('ESRCH')
        alive = false
      }
    }
    expect(alive).toBe(false)
  }, 30_000)

  it('fails with an error after the final attempt times out', async () => {
    const result = await install('hang,hang', { INSTALL_ATTEMPTS: '2' })
    expect(result.code).toBe(1)
    expect(result.calls).toHaveLength(2)
    expect(result.stderr).toMatch(
      /::error::pnpm install attempt 2\/2 timed out after \d+s \([^)]+\); giving up/u,
    )
  }, 30_000)

  it('does not retry a timed-out attempt when INSTALL_ATTEMPTS is 1', async () => {
    const result = await install('hang,ok', { INSTALL_ATTEMPTS: '1' })
    expect(result.code).toBe(1)
    expect(result.calls).toEqual([buildArgs(false).join(' ')])
    expect(result.stdout).not.toContain('::warning::')
    expect(result.stderr).toMatch(
      /::error::pnpm install attempt 1\/1 timed out after \d+s \([^)]+\); giving up/u,
    )
  }, 30_000)

  it('retries a network failure, logging its reason, and forwards pnpm output', async () => {
    const result = await install('net,net,ok')
    expect(result.code).toBe(0)
    expect(result.calls).toHaveLength(3)
    expect(result.stdout).toContain(
      '::warning::pnpm install attempt 1/3 failed with ERR_PNPM_META_FETCH_FAIL (registry.npmjs.org); retrying in 0.01s',
    )
    expect(result.stderr).toContain('ETIMEDOUT')
  }, 30_000)

  it("gives up with pnpm's exit code after the last network failure", async () => {
    const result = await install('net,net', { INSTALL_ATTEMPTS: '2' })
    expect(result.code).toBe(1)
    expect(result.calls).toHaveLength(2)
    expect(result.stderr).toMatch(
      /::error::pnpm install attempt 2\/2 failed with ERR_PNPM_META_FETCH_FAIL \([^)]+\); giving up/u,
    )
  }, 30_000)

  it.each(['lock', 'notfound'])(
    'does not retry a %s failure',
    async (mode) => {
      const result = await install(`${mode},ok`)
      expect(result.code).toBe(1)
      expect(result.calls).toHaveLength(1)
      expect(result.stdout).not.toContain('::warning::')
    },
    30_000,
  )

  it('names the configured registry host when the final attempt times out', async () => {
    const result = await install('hang', {
      INSTALL_ATTEMPTS: '1',
      npm_config_registry: 'https://mirror.example:8443/npm/',
    })
    expect(result.code).toBe(1)
    expect(result.stderr).toMatch(
      /::error::pnpm install attempt 1\/1 timed out after \d+s \(mirror\.example:8443\); giving up/u,
    )
  }, 30_000)

  it('names the default registry host when no registry is configured', async () => {
    const result = await install('hang', {
      INSTALL_ATTEMPTS: '1',
      npm_config_registry: undefined,
      NPM_CONFIG_REGISTRY: undefined,
    })
    expect(result.stderr).toContain('timed out after')
    expect(result.stderr).toMatch(/\(registry\.npmjs\.org\); giving up/u)
  }, 30_000)

  it('escalates to SIGKILL when pnpm ignores SIGTERM', async () => {
    const result = await install('stubborn', {
      INSTALL_ATTEMPTS: '1',
      INSTALL_KILL_GRACE_MS: '200',
    })
    expect(result.code).toBe(1)
    expect(result.calls).toHaveLength(1)
  }, 30_000)

  it('fails clearly on invalid input before running pnpm', async () => {
    const result = await install('ok', { INSTALL_ATTEMPTS: 'zero' })
    expect(result.code).toBe(1)
    expect(result.calls).toEqual([])
    expect(result.stderr).toContain('::error::install-attempts must be a positive integer')
  }, 30_000)

  it('reports a pnpm that cannot be started', async () => {
    const result = await install('ok', { PATH: '/nonexistent' })
    expect(result.code).toBe(127)
    expect(result.stderr).toContain('::error::Could not start pnpm')
  }, 30_000)
})

describe('setup-node-pnpm install process-tree killer', () => {
  it('uses taskkill on the whole tree on win32 and ignores its failure', () => {
    const calls: unknown[][] = []
    const kill = makeKiller('win32', (...args: unknown[]) => {
      calls.push(args)
      throw new Error('taskkill failed')
    })
    expect(() => kill(42, 'SIGTERM')).not.toThrow()
    expect(calls).toEqual([['taskkill', ['/pid', '42', '/T', '/F'], { stdio: 'ignore' }]])
  }, 30_000)

  it('signals the process group elsewhere and ignores a missing group', () => {
    const run = (): never => {
      throw new Error('must not run taskkill')
    }
    expect(() => makeKiller('linux', run)(2_147_483_000, 'SIGTERM')).not.toThrow()
  }, 30_000)

  it('spawns attached on win32 and kills through the injected killer', async () => {
    const kills: Array<[number, string]> = []
    const dir = mkdtempSync(join(tmpdir(), 'fake-pnpm-'))
    const original = process.env.PATH
    writeFileSync(join(dir, 'pnpm'), '#!/bin/sh\nexec sleep 30\n')
    chmodSync(join(dir, 'pnpm'), 0o755)
    process.env.PATH = `${dir}${delimiter}${original}`
    try {
      const result = await runAttempt(
        ['install'],
        200,
        50,
        Date.now() + 5000,
        'win32',
        (pid, signal) => {
          kills.push([pid, signal])
          try {
            process.kill(pid, 'SIGKILL')
          } catch {
            // Already gone.
          }
        },
      )
      expect(result.timedOut).toBe(true)
      expect(kills[0]?.[1]).toBe('SIGTERM')
    } finally {
      process.env.PATH = original
    }
  }, 30_000)
})

describe('pnpm TCP progress', () => {
  it('skips missing macOS counters instead of replacing the baseline with NaN', async () => {
    const { nettopBytes } = (await import(join(dirname(script), 'install-counters.mjs'))) as {
      nettopBytes: (output: string, pid: number) => Map<string, number> | undefined
    }
    expect(nettopBytes('pnpm.7,8192,', 7)?.get('nettop')).toBe(8192)
    expect(nettopBytes('pnpm.8,4096,', 7)).toBeUndefined()
    expect(nettopBytes('pnpm.7,,', 7)).toBeUndefined()
  })

  it('detects growth on a surviving socket when a larger socket closes', async () => {
    const { socketBytes, growthBytes } = (await import(
      join(dirname(script), 'install-counters.mjs')
    )) as {
      socketBytes: (output: string, pid: number) => Map<string, number>
      growthBytes: (before: Map<string, number>, after: Map<string, number>) => number
    }
    const before = socketBytes('pid=7, sk:a bytes_received:65536\npid=7, sk:b bytes_received:1', 7)
    const after = socketBytes('pid=7, sk:b bytes_received:8193', 7)
    expect(growthBytes(before, after)).toBe(8192)
    expect(
      growthBytes(
        before,
        socketBytes('pid=7, sk:b bytes_received:1\npid=71, sk:c bytes_received:99', 7),
      ),
    ).toBe(0)
  })
})
