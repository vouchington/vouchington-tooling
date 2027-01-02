# Changelog

## Unreleased

- **Breaking:** the test helpers that moved to `vouchington-platform` are removed. Import them from
  their new packages:

  | Removed subpath              | Use instead                                           |
  | ---------------------------- | ----------------------------------------------------- |
  | `playwright`                 | `@vouchington/playwright`                             |
  | `playwright-config`          | `@vouchington/playwright/config`                      |
  | `vitest-diagnostics`         | `@vouchington/vitest/diagnostics`                     |
  | `vitest-diagnostics/browser` | `@vouchington/vitest/diagnostics/browser`             |
  | `vitest-effective-timeout`   | `@vouchington/vitest/effective-timeout`               |
  | `fixture-deadline`           | `@vouchington/vitest/fixture-deadline`                |
  | `postgres-test-faults`       | `@vouchington/postgres-testing/faults`                |
  | `shared-db-scope-guard`      | `@vouchington/postgres-testing/shared-db-scope-guard` |

  `@playwright/test` is no longer a peer dependency.

- **Breaking:** the `scc-complexity` subpath is removed. Use the `complexity` rule from `no-mistakes`.
  Set its limits from McCabe scores: `scc` counts tokens, so its totals differ.

- **Breaking:** the `markdown-canonical-children` subpath is removed. For the link check, use the
  `markdown-child-links` rule from `no-mistakes`. The rule does not replace
  `readCanonicalMarkdownChildren`, which composed a split document.

- **Breaking:** `integration-test-helpers` no longer exports `FETCH_FORBIDDEN_PORTS`,
  `isFetchForbiddenPort`, `isFetchSafePort`, `listenOnFetchSafeEphemeralPort`,
  `listenOnFetchSafeLoopback`, or the `ListenOnLoopback` type. Import the functions and the list from
  `@vouchington/utils/fetch-ports`, where the list is an array and `isFetchSafePort(0)` is true. The
  listen helpers there take `{ reservedRanges, maxBindAttempts }` instead of a `listen` callback.

- `setup-node-pnpm` now interprets `install-attempt-timeout-seconds` as time without output or observed byte growth
  (default 15 seconds, previously 80 seconds of elapsed time). All attempts emit info logs.
  The new `typical-install-seconds` input defaults to 20 seconds and controls retry admission
  independently. Backoff and cleanup allowances drop from 5 and 10 seconds to 1 second each.
  The shared deadline is unchanged.

- `setup-node-pnpm` now retries an install that is waiting on a very slow download. Before, any received
  byte kept the first attempt running until the deadline, so the remaining attempts were never used.

- The reusable `gitleaks` workflow retries each of its two checkouts once. The first attempt stops after
  1 minute, so a hung `git fetch` no longer fails the scan on its own.
