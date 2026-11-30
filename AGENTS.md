# Development

pnpm workspace. Node >= 24. Two published packages live under `packages/`.

pnpm 12 is required but never pinned: no `packageManager` or `devEngines.packageManager` field,
no Corepack, and every `pnpm/setup` step in a workflow takes only the resolved `version` after
`actions/setup-node`, with `install: false` and `node-version-file: false` so it installs neither
dependencies nor a second Node. The `setup-node-pnpm` action does not use `pnpm/setup`, because
composite steps do not honour `timeout-minutes` and `pnpm/setup` has no wall-clock limit: its
`download-pnpm.mjs` fetches the resolved version's native `@pnpm/exe.<platform>` binary from the
npm registry under the remaining part of one total `deadline-seconds` (default 270) that also
bounds `pnpm install`. The version is never a literal: it comes from the
`resolve-pnpm-version` action, which picks the highest stable pnpm 12 release whose npm publish time
is at least 7 days (168 hours) old, the same age as `minimumReleaseAge` and the Dependabot cooldown. CI therefore runs the newest pnpm 12 release that is at least seven days old:
12.x releases reach CI without a PR, and moving to pnpm 13 needs one.
`packages/vouchington-tooling/src/pnpm-setup-policy.test.mts` enforces this.

## Commands

```bash
pnpm install
pnpm run lint
pnpm run typecheck
pnpm run build
pnpm test
pnpm run test:coverage
```

`oxlint` is type-aware and denies warnings. Source files are capped at 200 lines; tests at 500.

## Packages

- `vouchington-tooling` — CLI (`vouchington`) and subpath libraries
- `eslint-plugin-vouchington` — non-generic Vouchington lint rules

## Scope

This repo is a grab bag of Vouchington dev and CI tooling, and it is allowed to be messy: CLI
commands, CI scripts, composite actions, reusable workflows, lint rules, policy checks and
one-consumer test helpers that `vouchington*` repos run while developing, testing or shipping.
Modules with a stable library API that several repositories import, test helpers included, belong in
`vouchington-platform`. Anything
generic enough to work outside Vouchington belongs upstream in a `jongleberry/*` or `jonathanong/*`
repo, such as generic ESLint/Oxlint rules in `jongleberry/no-mistakes`. This workspace is too small
for `no-mistakes` test planning; keep generic rules upstream.

Delete a subpath export, CLI command, script or action once no `vouchington*` repo uses it.

## Pull requests

Use `pr-shepherd` (not `gh pr checks`) to iterate pull requests.

## Agent journaling

Journal and coordinate through `agent-blackboard` and the agent-journaling skills. Follow the
journaling policy those skills define; this repository adds none of its own.

## Extracted modules

Extracted code must contain no product identifiers. Repo-specific values are parameters, flags, or env vars (`HOST_LOCK_*`, not product-prefixed names).

Record the source SHA and path list in the commit body when copying from the product monorepo.

## Publishing

Do not publish from a laptop. The `Release` workflow is `workflow_dispatch` and publishes with npm trusted publishing (OIDC). `RELEASE_TOKEN` needs Contents Read & Write on this repository for the version-bump push and GitHub release. There is no `NPM_TOKEN` on purpose.
