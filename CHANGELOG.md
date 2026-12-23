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

- `setup-node-pnpm` now interprets `install-attempt-timeout-seconds` as time without output or observed byte growth
  (default 15 seconds, previously 80 seconds of elapsed time). All attempts emit info logs.
  The new `typical-install-seconds` input defaults to 20 seconds and controls retry admission
  independently. Backoff and cleanup allowances drop from 5 and 10 seconds to 1 second each.
  The shared deadline is unchanged.
