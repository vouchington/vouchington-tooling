# Changelog

## Unreleased

- `setup-node-pnpm` downloads Bun when the caller's mise config pins one (`bun = "<version>"` in
  `[tools]` of `bun-version-file`, default `.mise.toml`), from the npm registry under the same
  deadline, idle timeout and integrity check as pnpm, and puts it on `PATH`. Without that file or
  pin nothing changes.
- `setup-node-pnpm` now interprets `install-attempt-timeout-seconds` as time without output or observed byte growth
  (default 15 seconds, previously 80 seconds of elapsed time). All attempts emit info logs.
  The new `typical-install-seconds` input defaults to 20 seconds and controls retry admission
  independently. Backoff and cleanup allowances drop from 5 and 10 seconds to 1 second each.
  The shared deadline is unchanged.
