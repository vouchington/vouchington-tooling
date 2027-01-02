// Once one large package is left, pnpm prints nothing until it is complete. Slow CI downloads ran at
// about 0.7 MB per second. Faster ones can often finish within the deadline, so restarting them
// would only lose the bytes already received.
const MIN_BYTES_PER_SECOND = 1_000_000

// Watches for a silent attempt that still receives data, but too slowly to finish. The idle timer
// cannot stop it, because every received byte counts as progress. A new attempt keeps the packages
// already in the store and opens a new connection for the rest. Only received bytes set the rate:
// a package unpacks to several times its download size, so written bytes would hide a slow download.
export function watchSlowDownload(windowMs, canRetry, stop) {
  let received = 0
  let from
  let to
  const timer = setTimeout(check, windowMs)
  function check() {
    // No recent bytes means the download ended and pnpm is linking or running scripts.
    const downloading = received > 0 && Date.now() - to <= windowMs / 2
    const measured = to - from >= windowMs / 3
    const slow = received < (MIN_BYTES_PER_SECOND * (to - from)) / 1000
    if (downloading && measured && slow && canRetry()) return stop()
    restart()
  }
  function restart() {
    received = 0
    from = undefined
    timer.refresh()
  }
  return {
    output: restart,
    progress(source, bytes) {
      if (source !== 'TCP received') return
      to = Date.now()
      // The first sample only marks the start, so the rate covers exactly the time it was measured.
      if (from === undefined) from = to
      else received += bytes
    },
    clear: () => clearTimeout(timer),
  }
}
