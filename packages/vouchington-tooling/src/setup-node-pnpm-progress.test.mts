import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const dir = join(
  resolve(dirname(fileURLToPath(import.meta.url)), '../../..'),
  '.github/actions/setup-node-pnpm',
)
const { watchSlowDownload } = (await import(join(dir, 'install-slow.mjs'))) as {
  watchSlowDownload: (
    windowMs: number,
    canRetry: () => boolean,
    stop: () => void,
  ) => {
    output: () => void
    progress: (source: string, bytes: number) => void
    clear: () => void
  }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

// Five three-second samples fill the 15-second window.
function run(source: string, bytesPerSample: number, outputEvery = Infinity, canRetry = true) {
  const stop = vi.fn()
  const slow = watchSlowDownload(15_000, () => canRetry, stop)
  for (let sample = 1; sample <= 6; sample++) {
    vi.advanceTimersByTime(2999)
    slow.progress(source, bytesPerSample)
    if (sample % outputEvery === 0) slow.output()
    vi.advanceTimersByTime(1)
  }
  slow.clear()
  return stop
}

describe('setup-node-pnpm slow download watch', () => {
  it('stops a silent attempt at the rate seen in the CI stalls', () => {
    expect(run('TCP received', 2_336_208)).toHaveBeenCalledTimes(1)
  })

  it('keeps a silent attempt just above the minimum rate', () => {
    expect(run('TCP received', 3_100_000)).not.toHaveBeenCalled()
  })

  it('keeps a slow attempt that still prints progress', () => {
    expect(run('TCP received', 1000, 2)).not.toHaveBeenCalled()
  })

  it('keeps a silent attempt that only writes files', () => {
    expect(run('files written', 1000)).not.toHaveBeenCalled()
  })

  it('stops a slow download even while it unpacks many bytes', () => {
    const stop = vi.fn()
    const slow = watchSlowDownload(15_000, () => true, stop)
    vi.advanceTimersByTime(4000)
    slow.progress('TCP received', 1)
    vi.advanceTimersByTime(10_000)
    slow.progress('TCP received', 7_000_000)
    slow.progress('files written', 40_000_000)
    vi.advanceTimersByTime(1000)
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('keeps a silent attempt whose download has ended', () => {
    const stop = vi.fn()
    const slow = watchSlowDownload(15_000, () => true, stop)
    slow.progress('TCP received', 1000)
    vi.advanceTimersByTime(6000)
    slow.progress('TCP received', 1000)
    vi.advanceTimersByTime(9000)
    expect(stop).not.toHaveBeenCalled()
    slow.clear()
  })

  it('keeps a slow attempt when no retry fits', () => {
    expect(run('TCP received', 1000, Infinity, false)).not.toHaveBeenCalled()
  })

  it('judges each window on its own bytes', () => {
    const stop = vi.fn()
    const slow = watchSlowDownload(15_000, () => true, stop)
    for (const bytes of [40_000_000, 1000]) {
      expect(stop).not.toHaveBeenCalled()
      slow.progress('TCP received', bytes)
      vi.advanceTimersByTime(14_000)
      slow.progress('TCP received', bytes)
      vi.advanceTimersByTime(1000)
    }
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('measures the rate only over the time its samples cover', () => {
    const stop = vi.fn()
    const slow = watchSlowDownload(15_000, () => true, stop)
    // The counters start late, so 1.2 MB per second adds up to under 15 MB in this window.
    vi.advanceTimersByTime(6000)
    for (let sample = 0; sample < 3; sample++) {
      slow.progress('TCP received', 3_600_000)
      vi.advanceTimersByTime(3000)
    }
    expect(stop).not.toHaveBeenCalled()
    slow.clear()
  })
})

describe('pnpm TCP progress', () => {
  it('skips missing macOS counters instead of replacing the baseline with NaN', async () => {
    const { nettopBytes } = (await import(join(dir, 'install-counters.mjs'))) as {
      nettopBytes: (output: string, pid: number) => Map<string, number> | undefined
    }
    expect(nettopBytes('pnpm.7,8192,', 7)?.get('nettop')).toBe(8192)
    expect(nettopBytes('pnpm.8,4096,', 7)).toBeUndefined()
    expect(nettopBytes('pnpm.7,,', 7)).toBeUndefined()
  })

  it('detects growth on a surviving socket when a larger socket closes', async () => {
    const { socketBytes, growthBytes } = (await import(join(dir, 'install-counters.mjs'))) as {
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
