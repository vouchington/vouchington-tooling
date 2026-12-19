import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { promisify } from 'node:util'

import { grew, nettopBytes, socketBytes } from './install-counters.mjs'

const execute = promisify(execFile)

// A tarball can stay in memory until the last chunk. Count TCP payload received
// by pnpm itself, excluding other jobs and TCP keepalives on the runner.
async function received(pid, options) {
  if (process.platform === 'darwin') {
    const { stdout } = await execute(
      'nettop',
      ['-P', '-L', '1', '-x', '-p', String(pid), '-J', 'bytes_in'],
      options,
    )
    return nettopBytes(stdout, pid)
  }
  const { stdout } = await execute('ss', ['-HtineOp'], options)
  return socketBytes(stdout, pid)
}

async function written(pid, options, outputBytes) {
  if (process.platform === 'linux') {
    // Includes buffered writes to any configured store, before disk flush.
    const io = await readFile(`/proc/${pid}/io`, 'utf8')
    const bytes = Number(/^wchar:\s*(\d+)/mu.exec(io)?.[1])
    return new Map([['files', bytes - outputBytes()]])
  }
  const { stdout } = await execute('du', ['-sk', 'node_modules'], options)
  return new Map([['files', Number.parseInt(stdout, 10)]])
}

export function watchProgress(pid, windowMs, progress, outputBytes) {
  const controller = new AbortController()
  const interval = Math.min(3000, Math.ceil(windowMs / 4))
  const options = { signal: controller.signal, timeout: interval }
  const timers = []
  for (const sample of [received, written]) {
    let previous
    let busy = false
    async function poll() {
      if (busy) return
      busy = true
      try {
        const current = await sample(pid, options, outputBytes)
        if (!current) return
        if (!controller.signal.aborted && previous && grew(previous, current)) progress()
        previous = current
      } catch {
        // Minimal runners can lack a counter. Keep the other signals active.
      } finally {
        busy = false
      }
    }
    timers.push(setInterval(poll, interval))
  }
  return () => {
    controller.abort()
    for (const timer of timers) clearInterval(timer)
  }
}
