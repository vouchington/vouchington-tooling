// Once one large package is left, pnpm prints nothing until it is complete. At this rate a 69 MB
// package needs about 35 seconds, roughly what a 60-second deadline leaves after a retry. Healthy
// runners download several times faster.
const MIN_BYTES_PER_SECOND = 2_000_000

// Watches for a silent attempt that still receives data, but too slowly to finish. The idle timer
// cannot stop it, because every received byte counts as progress. A new attempt keeps the packages
// already in the store and opens a new connection for the rest. Only received bytes set the rate:
// a package unpacks to several times its download size, so written bytes would hide a slow download.
export function watchSlowDownload(windowMs, canRetry, stop) {
  let received = 0
  let receivedAt = -Infinity
  const timer = setTimeout(check, windowMs)
  function check() {
    // No recent bytes means the download ended and pnpm is linking or running scripts.
    const downloading = Date.now() - receivedAt <= windowMs / 2
    const slow = received < (MIN_BYTES_PER_SECOND * windowMs) / 1000
    if (downloading && slow && canRetry()) return stop()
    restart()
  }
  function restart() {
    received = 0
    timer.refresh()
  }
  return {
    output: restart,
    progress(source, bytes) {
      if (source !== 'TCP received') return
      received += bytes
      receivedAt = Date.now()
    },
    clear: () => clearTimeout(timer),
  }
}
