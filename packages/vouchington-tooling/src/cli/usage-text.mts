import { POLICY_COMMANDS, POLICY_USAGE } from './usage-text-policy.mts'

export const USAGE = `Usage: vouchington <command> [options]

Commands:
  runner-port-policy   Print or validate a runner port policy
  with-host-lock       Run a command under a host-wide lock
  host-storage         Check free space on caller-supplied paths
  gha-runtime-audit             Audit successful GitHub Actions job runtimes
  require-up-to-date            Require HEAD to include a fetched remote branch
  fresh-base                    Classify the worktree against a remote base branch
  gitleaks-directory-scan       Scan a directory with Gitleaks
  ast-grep-examples             Run AST-grep rule examples
  ast-grep-pack                 Print shipped unconditional AST-grep pack paths as JSON
  gha-workspace-policy          Check GitHub Actions workspace safety policy
  gha-output                    Write a collision-safe multiline GITHUB_OUTPUT record
  gha-needs-results             Fail if required GitHub Actions job results failed
  download-with-diagnostics     Download a URL and report HTTP status on failure
  allocate-browser-safe-ports   Allocate Fetch-safe localhost ports
  prepare-trivy-db              Download the Trivy vulnerability database
  gha-artifacts-cleanup         Delete classified GitHub Actions artifacts
  agent-issue-labels            Map changed paths to labels; create missing repository labels
  make-shard-matrix             Emit a [1..N] GitHub Actions shard matrix
  install-github-release        Download a checksum-verified GitHub Release binary
  run-with-timeout              Run a command with GNU timeout or a Perl fallback
  lint-links                    Two-pass lychee: internal links fail, external warn
  wait-for-apt-locks            Wait until apt/dpkg lock files are free
  ghcr-package-retention        Delete old GHCR package versions (KEEP_MIN or --main-history)
  nuget-central-version         Validate a Directory.Packages.props PackageVersion delta
  verify-workflow-secrets       Check a secret inventory against live repository and environment secrets
  runner-policy                 Check workflow runner labels and jobs against a config
  dead-code                     Gate unused code against a committed jscpd baseline
  link-skill                    Link one repository-local skill into an explicit consumer directory
  worktree                      Reclaim finished git worktrees (dry run unless --yes)
  story-coverage                Check component exports are imported by stories
  cloc                          Count tracked lines of code by category and service with scc
${POLICY_COMMANDS}  storybook-browser-runner      Run the Storybook Vitest browser project with cache, retry and watchdog

Options:
  -h, --help       Show this help
  -v, --version    Print the package version

runner-port-policy
  (no args)              Print the shipped policy as JSON
  --file <path>          Validate and print a policy file
  --reserved <port>      Print true if the port is reserved

with-host-lock
  --name <family>
  [--slots <n>]
  --timeout-seconds <n>
  [--command-timeout-seconds <n>]
  [--failure-diagnostics <absolute-script>]
  [--on-acquire-timeout fail|run-unlocked]
  -- <command> [args...]

host-storage --path <path> [--path <path>...] [--minimum-free-bytes <bytes>] [--pnpm-store] [--docker-root] [--docker-desktop-path <path>] [--discovery-timeout-ms <ms>]

gha-runtime-audit
  [--repository owner/name]   Default GITHUB_REPOSITORY
  [--branch main]
  [--median-threshold-floor <seconds>]    Off unless set. Must be below the ceiling
  [--median-threshold-ceiling <seconds>]  Default 360. Flags a five-sample median above this
  --pr-workflow <name|/regex/>     Repeatable
  --push-workflow <name|/regex/>   Repeatable

require-up-to-date --remote <name> --branch <name>
fresh-base [--remote <name>] [--branch <name>] [--skip-fetch]
gitleaks-directory-scan --config <path> [--directory <path>]
ast-grep-examples --rules <directory> --config <path>
ast-grep-pack
gha-workspace-policy [--root <directory>] [--workflow-directory <directory>] [--action-directory <directory>]

gha-output <name>
gha-needs-results [label]
download-with-diagnostics <url> <destination> [-- curl-args...]
allocate-browser-safe-ports <count> [--policy path] [--forbidden-ports path]
prepare-trivy-db
gha-artifacts-cleanup run --run-id <id> [--keep-pattern glob] [--delete-pattern glob] [--patterns-file json]
gha-artifacts-cleanup sweep --older-than-hours <n> [--keep-pattern glob] [--delete-pattern glob] [--patterns-file json]
agent-issue-labels labels-from-paths [--labeler <path>] <path>...
agent-issue-labels ensure-labels [--repo owner/name] [--policy-file json] [--update] <label>...
make-shard-matrix <total>
install-github-release --repo owner/name --version X --asset 'name-{platform}.tar.gz' --bin name [--tag-prefix PREFIX] [--expected-sha256 SHA256] [--no-checksum] [--checksums-asset NAME] [--version-flag FLAG] [--bin-dir DIR]
run-with-timeout <timeout-seconds> <kill-after-seconds> <command...>
lint-links [--offline] [--config PATH] [--glob PATTERN] [files...]
wait-for-apt-locks
ghcr-package-retention [--main-history] [--apply|--dry-run] [<url-encoded-package>...]
nuget-central-version <trusted-props> <candidate-props> <metadata-json> <output-props>
verify-workflow-secrets [--repo OWNER/NAME] [--confirm NAME,...] [--inventory MODULE] [--export NAME] [--branch NAME]
runner-policy [--config FILE] [--root DIR]
dead-code --baseline PATH [--seed|--update] [--config PATH] [--binary PATH] [--repo-root PATH] [--entry GLOB]... [--snapshot-ignore GLOB]... [--exclude GLOB]...
link-skill <name> --source-root <skills-dir> --target-root <consumer-skills-dir>  Link a repository-local skill

worktree reclaim [--yes] [--json] [--max-worktrees N] [--timeout-ms N] [--pr-limit N] [--after PATH]
  Dry run by default. Removes clean, fully pushed worktrees whose same-repository PR for the
  branch is merged or closed at exactly HEAD, using git worktree remove (never forced).
  Skips the main checkout, the current worktree, and locked, bare or detached worktrees.

cloc --config <file> [--scc-bin <path>] [--json]
  Counts git-tracked lines with scc (SCC_BIN or --scc-bin, else "scc"), classified into
  source/tests/tooling and by service, and prints an aligned table (--json: rows). <file> is a .json
  file or a module whose default (or "config") export is the layout: services [{ name, match }],
  defaultService, categories, testPatterns, toolingPatterns, countedRoots, countedRootFiles,
  excludedDirs, ignoredDirs, sccBin, missingSccHint.
${POLICY_USAGE}storybook-browser-runner --project <name> [--command <cmd>] [--result-file <path>]... [--completion-file <path>] [--coverage-arg=<arg>]... [--optimize-deps-config <path>] [--env-prefix <PREFIX>] [--progress-prefix <text>] [-- <argv>...]
  Spawns <cmd> (default pnpm) in its own process group with <argv> (default "exec vitest run
  --project <name>") plus the coverage args (default --coverage) and supervises it: a Vite optimizer
  cache, retries on known Vite and browser start-up flakes, and stall, hang and session-budget
  watchdogs. --result-file paths are removed before each attempt and --completion-file is the one
  whose appearance is recorded. Tuned by <PREFIX>_STARTUP_ATTEMPTS, _OPTIMIZER_STALL_MS, _HANG_MS,
  _SESSION_BUDGET_MS, _DIAGNOSTICS_FILE, _PERSISTENT_CACHE, _PERSISTENT_CACHE_DIR and _COVERAGE
  (PREFIX defaults to STORYBOOK_BROWSER). Exits with the resolved test exit code.

story-coverage --root <dir> --component-root <rel> --story-root <rel> --source-extension <ext> --component-extension <ext> --marker <regex> --story-pattern <regex> [--alias <prefix>=<path>] [--exclusions <json>] [--exclusions-label <text>]
`
