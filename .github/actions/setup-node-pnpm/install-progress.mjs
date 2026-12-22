import { execFile } from 'node:child_process'
import { readFile, statfs } from 'node:fs/promises'
import { promisify } from 'node:util'

import { growthBytes, nettopBytes, socketBytes } from './install-counters.mjs'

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

async function written(pid, options) {
  if (process.platform === 'linux') {
    // wchar also counts wakeups and outgoing retries on a stalled connection.
    // write_bytes tracks pages dirtied for storage, even before flush.
    const io = await readFile(`/proc/${pid}/io`, 'utf8')
    const bytes = Number(/^write_bytes:\s*(\d+)/mu.exec(io)?.[1])
    return new Map([['files', bytes]])
  }
  const { stdout } = await execute('du', ['-sk', 'node_modules'], options)
  return new Map([['files', Number.parseInt(stdout, 10) * 1024]])
}

// Linux does not charge tmpfs or ramfs writes to /proc/<pid>/io write_bytes.
// Check the install directory itself (it can be a separate mount) before walking it.
const TMPFS_MAGIC = 0x01021994
const RAMFS_MAGIC = 0x858458f6

async function memoryFiles(_pid, options) {
  const { type } = await statfs('node_modules')
  if (type !== TMPFS_MAGIC && type !== RAMFS_MAGIC) return undefined
  const { stdout } = await execute('du', ['-sb', 'node_modules/'], options)
  return new Map([['size', Number.parseInt(stdout, 10)]])
}

export function watchProgress(pid, windowMs, progress) {
  const controller = new AbortController()
  const interval = Math.min(3000, Math.ceil(windowMs / 4))
  const options = { signal: controller.signal, timeout: interval }
  const timers = []
  const counters = [
    ['TCP received', received],
    ['files written', written],
  ]
  if (process.platform === 'linux') counters.push(['node_modules growth', memoryFiles])
  for (const [source, sample] of counters) {
    let previous
    let busy = false
    async function poll() {
      if (busy) return
      busy = true
      try {
        const current = await sample(pid, options)
        if (!current) return
        if (!controller.signal.aborted && previous) {
          const bytes = growthBytes(previous, current)
          if (bytes > 0) progress(source, bytes)
        }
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
