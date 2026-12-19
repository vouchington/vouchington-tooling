import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import { deadlineMessage, parseDeadline, registryHost } from './deadline.mjs'
import { networkFailureReason } from './network-errors.mjs'

// pnpm 12 accepts only --fetch-timeout as a flag; the retry settings go through --config.*.
export const FETCH_FLAGS = [
  '--fetch-timeout=15000',
  '--config.fetch-retries=3',
  '--config.fetch-retry-mintimeout=1000',
  '--config.fetch-retry-maxtimeout=5000',
]

// setTimeout fires immediately for delays above this.
export const MAX_TIMER_MS = 2_147_483_647

function positiveInteger(name, raw, fallback, max = Number.MAX_SAFE_INTEGER) {
  const text = (raw ?? '').trim() || fallback
  if (!/^[1-9]\d*$/u.test(text)) {
    throw new Error(`${name} must be a positive integer, got "${raw}"`)
  }
  const value = Number(text)
  if (value > max) throw new Error(`${name} must be at most ${max}, got "${raw}"`)
  return value
}

export function parseOptions(env) {
  return {
    timeoutSeconds: positiveInteger(
      'install-attempt-timeout-seconds',
      env.INSTALL_ATTEMPT_TIMEOUT_SECONDS,
      '15',
      Math.floor(MAX_TIMER_MS / 1000),
    ),
    typicalSeconds: positiveInteger('typical-install-seconds', env.TYPICAL_INSTALL_SECONDS, '20'),
    attempts: positiveInteger('install-attempts', env.INSTALL_ATTEMPTS, '3'),
    ignoreScripts: env.INSTALL_IGNORE_SCRIPTS === 'true',
    graceMs: positiveInteger('kill grace ms', env.INSTALL_KILL_GRACE_MS, '1000', MAX_TIMER_MS),
    backoffMs: positiveInteger(
      'retry backoff ms',
      env.INSTALL_RETRY_BACKOFF_MS,
      '1000',
      MAX_TIMER_MS,
    ),
  }
}

// Progress lines are the heartbeat, including on the first attempt.
export function buildArgs(ignoreScripts) {
  return [
    'install',
    '--frozen-lockfile',
    ...(ignoreScripts ? ['--ignore-scripts'] : []),
    ...FETCH_FLAGS,
    '--reporter=append-only',
    '--loglevel=info',
  ]
}

// Terminates the whole process tree: taskkill on Windows, the process group elsewhere.
export function makeKiller(platform = process.platform, run = spawnSync) {
  return (pid, signal) => {
    try {
      if (platform === 'win32') {
        run('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' })
      } else {
        process.kill(-pid, signal)
      }
    } catch {
      // The process or group is already gone.
    }
  }
}

const OUTPUT_TAIL_CHARS = 65_536

export function runAttempt(
  args,
  timeoutMs,
  graceMs,
  endMs,
  platform = process.platform,
  kill = makeKiller(platform),
) {
  return new Promise((resolve) => {
    // detached opens a new console on Windows; elsewhere it makes a killable process group.
    const child = spawn('pnpm', args, {
      stdio: ['inherit', 'pipe', 'pipe'],
      detached: platform !== 'win32',
    })
    // Forward pnpm's output unchanged and keep only its tail to classify a failure.
    let output = ''
    for (const [stream, sink] of [
      [child.stdout, process.stdout],
      [child.stderr, process.stderr],
    ]) {
      stream.on('data', (chunk) => {
        if (!timedOut) idle.refresh()
        sink.write(chunk)
        output = (output + chunk).slice(-OUTPUT_TAIL_CHARS)
      })
    }
    let timedOut = false
    let killTimer
    function stop() {
      if (timedOut) return
      timedOut = true
      kill(child.pid, 'SIGTERM')
      killTimer = setTimeout(
        () => kill(child.pid, 'SIGKILL'),
        Math.min(graceMs, endMs - Date.now()),
      )
    }
    const idle = setTimeout(stop, timeoutMs)
    const hard = setTimeout(stop, endMs - Date.now() - graceMs)
    function clearTimers() {
      clearTimeout(idle)
      clearTimeout(hard)
      clearTimeout(killTimer)
    }
    child.on('error', (error) => {
      clearTimers()
      console.error(`::error::Could not start pnpm: ${error.message}`)
      resolve({ timedOut: false, code: 127, output: '' })
    })
    child.on('close', (code, signal) => {
      clearTimers()
      if (timedOut) kill(child.pid, 'SIGKILL')
      resolve({ timedOut, code: code ?? (signal ? 1 : 0), output })
    })
  })
}

// Output can extend an attempt up to this bound, leaving room for process cleanup.
export function attemptLimitMs(options, deadline, now) {
  return deadline.endMs - now - options.graceMs
}

const pause = (ms) => new Promise((done) => setTimeout(done, ms))

export async function main(env = process.env, clock = Date.now, run = runAttempt, sleep = pause) {
  let options
  let deadline
  try {
    options = parseOptions(env)
    deadline = parseDeadline(env, clock())
  } catch (error) {
    console.error(`::error::${error.message}`)
    return 1
  }
  const host = registryHost(env)
  const expired = () => {
    console.error(`::error::${deadlineMessage(deadline.seconds, 'pnpm install', host)}`)
    return 1
  }
  const typicalMs = options.typicalSeconds * 1000
  const noRoom = () => {
    console.error(
      `::error::setup-node-pnpm: deadline ${deadline.seconds}s cannot fit a ${options.typicalSeconds}s pnpm install retry (${host})`,
    )
    return 1
  }
  for (let attempt = 1; attempt <= options.attempts; attempt++) {
    const started = clock()
    const limitMs = attemptLimitMs(options, deadline, started)
    if (limitMs <= 0) return expired()
    if (attempt > 1 && limitMs < typicalMs) return noRoom()
    const result = await run(
      buildArgs(options.ignoreScripts),
      Math.min(limitMs, options.timeoutSeconds * 1000),
      options.graceMs,
      deadline.endMs,
    )
    if (clock() >= deadline.endMs || (result.timedOut && clock() >= started + limitMs))
      return expired()
    if (!result.timedOut && result.code === 0) return 0
    let reason
    if (result.timedOut) {
      reason = `timed out after ${Math.round((clock() - started) / 1000)}s`
    } else {
      const code = networkFailureReason(result.output ?? '')
      if (code === undefined) return result.code
      reason = `failed with ${code}`
    }
    const note = `pnpm install attempt ${attempt}/${options.attempts} ${reason} (${host})`
    if (attempt === options.attempts) {
      console.error(`::error::${note}; giving up`)
      return result.timedOut ? 1 : result.code
    }
    if (attemptLimitMs(options, deadline, clock()) < typicalMs + options.backoffMs) return noRoom()
    console.log(`::warning::${note}; retrying in ${options.backoffMs / 1000}s`)
    await sleep(options.backoffMs)
  }
  return 1
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = await main()
