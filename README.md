# vouchington-tooling

Public tooling extracted from the Vouchington product monorepo. Two npm packages, one CLI.

| Package                                                             | What it is                                    |
| ------------------------------------------------------------------- | --------------------------------------------- |
| [`vouchington-tooling`](./packages/vouchington-tooling)             | Libraries plus the `vouchington` CLI          |
| [`eslint-plugin-vouchington`](./packages/eslint-plugin-vouchington) | Non-generic Vouchington ESLint / Oxlint rules |

Both packages are published to npm. Releases go through the `Release` workflow (`workflow_dispatch`) using npm trusted publishing (OIDC). Do not publish from a laptop.

## Agent journaling

Agents journal and coordinate through [`agent-blackboard`](https://www.npmjs.com/package/agent-blackboard)
and the agent-journaling skills. This repository publishes only the two npm packages above.

## GitHub Actions

Pin composite actions by commit SHA and keep a trailing `# vX.Y.Z` comment.
Git tags are `vouchington-tooling/vX.Y.Z` (slash-separated) so Dependabot can
parse them. Hyphenated `vouchington-tooling-vX.Y.Z` tags from before v0.6.2 are
historical. The `Backfill slash release tags` workflow aliases those hyphen tags
onto the same commits without creating GitHub Releases or publishing to npm.

### Setup and coverage actions

Pin these composite actions the same way as the others (full commit SHA, trailing `# vX.Y.Z`).

- `setup-node-pnpm` runs `actions/setup-node` from `node-version-file` (default `.nvmrc`), then
  `resolve-pnpm-version` (which retries a timed-out lookup or a 408/429/5xx registry response),
  then downloads that pnpm version's native binary, and runs a frozen install with no pnpm store
  cache. `install-scripts: 'false'` adds `--ignore-scripts`.
  When the mise config named by `bun-version-file` (default `.mise.toml`) pins `bun` in `[tools]`,
  the action also downloads that Bun release from the npm registry, under the same deadline, and
  puts it on `PATH`, so Bun's built-in tools need no package dependency.
  The caller runs `actions/checkout` first.
  By default the action installs the whole workspace. To limit every attempt to selected
  packages, set `install-filters` to one pnpm selector per line. Append `...` to include
  workspace dependencies. Include any tooling workspace the job needs. Blank lines are
  ignored. Selectors cannot start with a dash or contain whitespace.

  ```yaml
  with:
    install-filters: |
      @vouchington/web...
      tooling...
  ```

  With filters set, the action passes `--fail-if-no-match`. pnpm 12 fails if no projects
  match, but a match for one selector can hide a typo in another.

  Downloads and install share `deadline-seconds` (270 by default). On upgrade,
  `install-attempt-timeout-seconds` changes from an 80-second fixed limit to a 15-second
  inactivity limit. Existing overrides now measure inactivity. Each attempt streams append-only
  info logs. Output or observed byte growth resets the idle timer. Every three seconds or
  less, the action samples pnpm's TCP traffic and writes on Linux (`ss` and /proc) or
  TCP traffic and node_modules size on macOS (`nettop` and `du`). If a counter is
  unavailable, the other signals still apply. Increase the idle limit for quiet scripts.
  A stall or network failure can trigger another attempt
  (up to `install-attempts`, default 3) only if `typical-install-seconds` (default 20)
  fits after one second of backoff and one second reserved for cleanup. Set it to your
  median install duration. Output never extends the shared deadline.

- `fetch-base-ref` fetches only the pull request base branch (`refs/remotes/origin/<base>`) and the
  checked-out commit's ancestry (`refs/remotes/origin/ci-head`), deepening a shallow clone, so
  merge-base and diff tools resolve them without pulling every branch. The optional `filter` input
  (for example `blob:none`) adds a partial-clone filter. Run it after `actions/checkout`.
- `upload-full-lcov` validates a lowercase hyphen-delimited `suite` and uploads `path` (default
  `coverage-full/lcov.info`) as the `lcov-full-<suite><name-suffix>` artifact, kept `retention-days`
  (default 1; public repositories may pass up to 7).
- `setup-aws` assumes an OIDC `role-arn` in `aws-region` (default `us-east-1`); the calling job needs
  `id-token: write`.
- `setup-playwright` restores `cache-path` (default `~/.cache/ms-playwright`), exports that
  directory as `PLAYWRIGHT_BROWSERS_PATH`, and installs `browser` (default `chromium`) under
  `timeout-seconds` and `attempts`. A relative `cache-path` is anchored at the workspace root. The
  cache key is the OS, architecture, Playwright version resolved from `pnpm-lock.yaml`, and browser,
  so a lockfile-only change still hits. `restore-keys` is the OS, architecture, and version prefix,
  so an exact-key miss can reuse a browser cached for that version. Chrome
  and Edge install globally, so they skip that cache and, because their Linux installer runs apt
  as root, also skip the bounded download. `chrome-dev`, `chrome-canary`, and `msedge-canary` are
  rejected because Playwright provides no installer for them. Host packages are installed only when that browser
  fails to launch, and that apt step stays outside the download deadline. It supports Linux and
  macOS runners. Give the calling step its own `timeout-minutes`.

### Reusable workflows

Pin these with `uses: vouchington/vouchington-tooling/.github/workflows/<name>.yml@<40-character-sha>`.
The caller chooses the trigger, including any schedule. Caller jobs need `contents: read` (a called
workflow cannot exceed the caller's permissions). The `actionlint` workflow installs tools from the
caller's `.mise.toml`, which must pin both `actionlint` and `zizmor`.

- `actionlint` runs `actionlint`, then `zizmor --offline` at `min-severity` and `min-confidence`
  (both default `high`).
- `gitleaks` runs `gitleaks git` over the caller pull request, merge group, or a full history on
  `workflow_dispatch`. `version` defaults to `8.30.1` and `config` defaults to `.gitleaks.toml`. On failure it uploads a redacted
  report kept `retention-days` (default 1; public repositories may pass up to 7).
  This is separate from `gitleaks-directory-scan`.
- `lint-links` installs lychee `lychee-version` (default `0.24.2`) and checks tracked Markdown.
  `config` defaults to `lychee.toml`. Pass `excluded-urls` and `checked-urls` to probe that config
  before the scan; leave them empty to skip the probe.
- `label-pr` applies `actions/labeler` using `configuration-path` (default `.github/labeler.yml`).
  The caller job needs `contents: read`, `issues: write` (to create missing labels), and
  `pull-requests: write`.

### Maintenance and merge-queue workflows

These are reusable `workflow_call` workflows. The caller owns the schedule or the merge-queue
event. Pin them by full commit SHA. Do not pass `secrets: inherit`.

- `pnpm-dedupe` checks out the caller with credentials disabled, installs from `node-version-file`
  (default `.nvmrc`) and pnpm 12 (at least seven days old), then runs `pnpm dedupe`. When `pnpm-lock.yaml` changes
  it force-pushes `branch` (default `chore/pnpm-dedupe`) and opens a pull request against `base`
  (default `main`) with `title` and `label`. Forward `PUSH_TOKEN` by name. That token needs
  contents and pull-request write, and it is used only for the push and the pull request.
- `cleanup-artifacts` checks out the caller patterns file and this repository at `job.workflow_sha`,
  builds the CLI, and runs `vouchington gha-artifacts-cleanup sweep`. `patterns-file` is required.
  `older-than-hours` defaults to `6`. The caller workflow needs `actions: write` and `contents: read`,
  because a called workflow can only narrow the caller's token. The sweep step continues on error so
  a later schedule retries a failed lookup.
- `cancel-dequeued-merge-group-runs` cancels active merge-group runs for a dequeued pull request.
  Call it from `pull_request` `dequeued`, not `pull_request_target`. `queue-base` (default `main`) is the single branch
  name in `gh-readonly-queue/<queue-base>/pr-<number>-`. The job needs `actions: write` and
  `pull-requests: read` from the caller.
- `cancel-replaced-merge-group-runs` cancels older merge-group runs when a replacement entry's
  checks are requested. Call it from `merge_group` `checks_requested`. The queue ref is read from
  the caller event. The job needs `actions: write` from the caller.

Neither cancel workflow checks out repository code, and neither should be a required check.

### Required-result gate

Pin `ci-required-result-gate` by its full 40-character commit SHA to give a required fan-in job a strict, compact
dependency-result contract. The action accepts only a non-empty JSON object whose entries contain
exactly a `result` of `success` or `skipped`; failures, cancellations, missing `result` fields, and
malformed input fail the gate. It is dependency-free and resolves its checked-in shell script from
`GITHUB_ACTION_PATH`, so it does not require checkout or Node dependencies.

```yaml
- uses: vouchington/vouchington-tooling/.github/actions/ci-required-result-gate@<40-character-commit-sha> # vX.Y.Z
  with:
    results: >-
      {"tests":{"result":"${{ needs.tests.result }}"},"lint":{"result":"${{ needs.lint.result }}"}}
```

Keep the full commit SHA authoritative. The trailing comment must be this package's release
version (`# vX.Y.Z` for tag `vouchington-tooling/vX.Y.Z`) so Dependabot can compare it. An
action-local `# v1.0.0` looks newer than `0.y.z` package tags, so Dependabot never proposes a
bump. Build the compact object explicitly from each dependency's `result` instead of passing
`toJSON(needs)`, which may contain unsupported fields or exceed process environment limits.
The caller owns key-set completeness: keep a repository test that compares the explicit keys with
the fan-in job's declared `needs`. A second hand-built expected-key input would duplicate the same
contract and could drift independently.

Use `mode: build` only when preserving an existing build-gate name or message contract; it applies
the same `success`/`skipped` acceptance rule.

## CLI

```bash
vouchington --help
vouchington --version
vouchington runner-port-policy
vouchington runner-port-policy --reserved 2200
vouchington with-host-lock --name expensive-build --timeout-seconds 60 -- make build
vouchington gha-runtime-audit --pr-workflow CI --push-workflow '/^Main CI \\(.+\\)$/'
vouchington ast-grep-pack
vouchington gha-output name
vouchington gha-needs-results
vouchington download-with-diagnostics <url> <destination>
vouchington allocate-browser-safe-ports 2 --policy ./policy.json --forbidden-ports ./ports.json
vouchington prepare-trivy-db
vouchington gha-artifacts-cleanup run --run-id 123 --keep-pattern 'plan-*'
vouchington agent-issue-labels labels-from-paths --labeler .github/labeler.yml src/a.ts
vouchington agent-issue-labels ensure-labels --policy-file labels.json --repo owner/name bug
vouchington make-shard-matrix 4
vouchington install-github-release --repo lycheeverse/lychee --version 0.24.2 --asset 'lychee-{platform}.tar.gz' --bin lychee
vouchington run-with-timeout 120 10 docker push example
vouchington lint-links --offline
vouchington wait-for-apt-locks
vouchington ghcr-package-retention example%2Fapi
vouchington nuget-central-version trusted.props candidate.props metadata.json out.props
```

Machine-wide agent settings now belong to [vouchington-machines](https://github.com/vouchington/vouchington-machines/blob/main/docs/agent-config.md).
Use its `configure-agents.sh` and `diagnose-agents.sh`; see [the migration note](docs/agent-config.md).

## Packages

### `vouchington-tooling`

Subpath imports keep consumers off modules they do not need. Heavy parsers are optional:

```ts
import { isRunnerReservedPort, runnerPortPolicy } from 'vouchington-tooling/runner-port-policy'
import { initSqlAst, extractCreateTableMetadata } from 'vouchington-tooling/sql-ast'
import { readStringLiteral } from 'vouchington-tooling/sql-scanner'
import { auditCiJobRuntime } from 'vouchington-tooling/gha-runtime-audit'
import {
  buildSharedContext,
  installFakeGit,
  runNamedChecks,
} from 'vouchington-tooling/shared-context'
import { createArtifactClassifier, runCleanup } from 'vouchington-tooling/gha-artifacts-cleanup'
import { ensureLabels, labelsFromPaths, runBatchCli } from 'vouchington-tooling/agent-issue-labels'
// Batch issue preflight (read-only): `await runBatchCli({ allowedRepos: ['owner/name'] })` runs
// `preflight --session-dir <dir> --repo owner/name` against <dir>/manifest.json, writes
// <dir>/preflight-report.json, and sets the exit code; `labelerPath` defaults to .github/labeler.yml.
// Replay recorded raw `.http` responses through an SDK `fetch` or AWS SDK v3 `requestHandler`:
// const replay = createProviderReplay({ chunkBytes: 3 })
// replay.respondWith(loadRecordedResponse('ok.http', { fixtureRoot: new URL('./fixtures/', import.meta.url) }))
// new Sdk({ fetch: replay.fetch }) or new AwsClient({ requestHandler: createAwsReplayRequestHandler(replay) })
import {
  createAwsReplayRequestHandler,
  createProviderReplay,
  loadRecordedResponse,
} from '@vouchington/server-utils/provider-replay'
import { checkSccComplexity } from 'vouchington-tooling/scc-complexity'
import { runCiLocal } from 'vouchington-tooling/ci-local'
import { checkGhaWorkspacePolicy } from 'vouchington-tooling/gha-workspace-policy'
import { checkPublicSourceLiterals } from 'vouchington-tooling/public-source-literals'
import { runAstGrepExamples } from 'vouchington-tooling/ast-grep-examples'
import { astGrepPackPaths } from 'vouchington-tooling/ast-grep-pack'
import { validateNugetUpdate } from 'vouchington-tooling/nuget-central-version'
import { isSwiftCodeOffset } from 'vouchington-tooling/swift-source-offset'
import { validateResolvedPinDelta } from 'vouchington-tooling/swift-resolved-pin-delta'
import { runGh, runGit } from 'vouchington-tooling/gh-cli'
```

`vouchington-tooling/gh-cli` also parses pull request body references.
`parseClosingIssueReferences` finds GitHub closing keywords (`close`/`closes`/`closed`,
`fix`/`fixes`/`fixed`, `resolve`/`resolves`/`resolved`) followed by `#N`, `owner/repo#N` or an issue
URL, deduplicated by key (`#N` or lowercased `owner/repo#N`).
`parseNonClosingRefs` collects `Ref`, `Refs` and `Part of` keys from text the caller has already
scoped, such as a "Related issues" section.

`sql-ast` requires the optional dependency `@libpg-query/parser`. `sql-scanner` does not.

Security-sensitive helpers are provider-neutral and fail closed on malformed artifacts. Product policy, credentials, and network transport remain in
the consuming repository.

### `eslint-plugin-vouchington`

House-style rules shared across Vouchington repositories. Rule routing:

1. **Generic** (any TypeScript/JavaScript repo) → [`eslint-plugin-no-mistakes`](https://github.com/jonathanong/no-mistakes)
2. **Vouchington convention** with no product nouns → this plugin
3. **Single-repo product coupling** → stays in the product monorepo

The plugin ships `serial-cursor-drains` and `banned-member-read`. Callers configure module specifiers and members. Product paths stay in the consuming repository.

## Development

Requires Node 24+ and pnpm 12. The repository does not pin pnpm: no manifest declares
`packageManager`, and local work uses whichever pnpm 12 is installed. CI asks `pnpm/setup` for
the resolved pnpm 12 version after `actions/setup-node`, so it runs the newest pnpm 12 release that is at least seven days
old: the `resolve-pnpm-version` action reads the npm publish times and passes the chosen exact
version to `pnpm/setup`, which applies no cutoff of its own. New 12.x releases reach CI without a PR; moving to pnpm 13 needs one.
`pnpm-setup-policy.test.mts` enforces that shape.

```bash
pnpm install
pnpm run lint
pnpm run typecheck
pnpm run build
pnpm test
```

`pnpm run lint` includes the [jscpd clone-size gate](docs/jscpd.md) and the
[scc complexity ceiling](docs/scc-complexity.md). Both match the Vouchington product repository:
any clone of 200 lines or more fails at 85% similarity, and `scc` 3.7.0 fails a counted file
whose complexity is over 50.

Run the local CLI after a build:

```bash
node packages/vouchington-tooling/dist/cli/index.mjs --help
```
