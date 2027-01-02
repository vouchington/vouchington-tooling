import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import { deadlineMessage, parseDeadline, registryHost } from './deadline.mjs'
import { buildArgs } from './install-args.mjs'
import { parseOptions } from './install-options.mjs'
import { watchProgress } from './install-progress.mjs'
import { watchSlowDownload } from './install-slow.mjs'
import { networkFailureReason } from './network-errors.mjs'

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
  retryByMs,
  platform = process.platform,
  kill = makeKiller(platform),
) {
  return new Promise((resolve) => {
    const child = spawn('pnpm', args, {
      stdio: ['inherit', 'pipe', 'pipe'],
      detached: platform !== 'win32',
    })
    let output = ''
    let lastProgress = 'none'
    for (const [stream, sink] of [
      [child.stdout, process.stdout],
      [child.stderr, process.stderr],
    ]) {
      stream.on('data', (chunk) => {
        refresh(stream === child.stdout ? 'stdout' : 'stderr', chunk.length)
        slow.output()
        sink.write(chunk)
        output = (output + chunk).slice(-OUTPUT_TAIL_CHARS)
      })
    }
    let timedOut = false
    let slowStop = false
    let killTimer
    function stop(reason) {
      if (timedOut) return
      timedOut = true
      console.error(
        `setup-node-pnpm: stopping pnpm install (${reason}), last progress: ${lastProgress}`,
      )
      kill(child.pid, 'SIGTERM')
      killTimer = setTimeout(
        () => kill(child.pid, 'SIGKILL'),
        Math.min(graceMs, endMs - Date.now()),
      )
    }
    const idle = setTimeout(stop, timeoutMs, 'idle')
    const hard = setTimeout(stop, endMs - Date.now() - graceMs, 'deadline')
    const slow = watchSlowDownload(
      timeoutMs,
      () => Date.now() <= retryByMs,
      () => {
        slowStop = true
        stop('slow download')
      },
    )
    function refresh(source, bytes) {
      if (timedOut) return
      lastProgress = `${source} +${bytes} bytes`
      idle.refresh()
    }
    const unwatch = watchProgress(child.pid, timeoutMs, (source, bytes) => {
      refresh(source, bytes)
      slow.progress(source, bytes)
    })
    function clearTimers() {
      unwatch()
      slow.clear()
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
      resolve({ timedOut, slowStop, code: code ?? (signal ? 1 : 0), output })
    })
  })
}

export function attemptLimitMs(options, deadline, now) {
  return deadline.endMs - now - options.graceMs
}

const pause = (ms) => new Promise((done) => setTimeout(done, ms))

export async function main(env = process.env, clock = Date.now, run = runAttempt, sleep = pause) {
  let args
  let options
  let deadline
  try {
    options = parseOptions(env)
    args = buildArgs(options.ignoreScripts, env.INSTALL_FILTERS)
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
  // The latest stop that still leaves room for cleanup, backoff, and a typical install.
  let lastRetryMs = deadline.endMs - typicalMs - options.backoffMs - options.graceMs * 2
  let note
  const noRoom = () => {
    const reason = `deadline ${deadline.seconds}s cannot fit a ${options.typicalSeconds}s pnpm install retry`
    console.error(`::error::setup-node-pnpm: ${note}; ${reason}`)
    return 1
  }
  for (let attempt = 1; attempt <= options.attempts; attempt++) {
    const started = clock()
    const limitMs = attemptLimitMs(options, deadline, started)
    if (limitMs <= 0) return expired()
    if (attempt > 1 && limitMs < typicalMs) return noRoom()
    const result = await run(
      args,
      Math.min(limitMs, options.timeoutSeconds * 1000),
      options.graceMs,
      deadline.endMs,
      attempt < options.attempts ? lastRetryMs : 0,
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
    // Restart a slow download only once: on a link that stays slow, each restart loses its progress.
    if (result.slowStop) lastRetryMs = 0
    note = `pnpm install attempt ${attempt}/${options.attempts} ${reason} (${host})`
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
