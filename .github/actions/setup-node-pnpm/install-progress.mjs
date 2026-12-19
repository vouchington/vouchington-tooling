import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { promisify } from 'node:util'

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
    const row = stdout.split('\n').find((line) => line.includes(`.${pid},`))
    return Number(row?.split(',')[1])
  }
  const { stdout } = await execute('ss', ['-HtinOp'], options)
  let bytes = 0
  for (const line of stdout.split('\n')) {
    if (line.includes(`pid=${pid},`)) bytes += Number(/bytes_received:(\d+)/u.exec(line)?.[1] ?? 0)
  }
  return bytes
}

async function written(pid, options) {
  if (process.platform === 'linux') {
    // Includes buffered writes to any configured store, before disk flush.
    const io = await readFile(`/proc/${pid}/io`, 'utf8')
    return Number(/^wchar:\s*(\d+)/mu.exec(io)?.[1])
  }
  const { stdout } = await execute('du', ['-sk', 'node_modules'], options)
  return Number.parseInt(stdout, 10)
}

export function watchProgress(pid, windowMs, progress) {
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
        const current = await sample(pid, options)
        if (!controller.signal.aborted && current > previous) progress()
        if (Number.isFinite(current)) previous = current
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
