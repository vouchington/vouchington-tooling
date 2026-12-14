#!/usr/bin/env bash
# Prune GHCR package versions. Two strategies:
#
# Default (recent): keep the most recent KEEP_MIN non-protected versions, plus any version whose
# tags match the protected prefix/contains rules. Deletes unless --dry-run is passed.
#
# --main-history: for images published as <package>:sha-<40 hex> by merge groups and main. Run from
# a full-history checkout. Each version is one of:
# - An image, with a tag other than sha256-*. Only an image whose single tag is sha-<40 hex> is
#   deleted: past the newest GHCR_KEEP_MAIN commits reachable from HEAD, or unreachable (an
#   ejected or failed merge group) once created and updated GHCR_UNMERGED_MIN_AGE_DAYS ago.
# - An attachment: untagged or tagged only sha256-*. Attestations and their referrer indexes are
#   pushed after their image, and platform manifests moments before it, so an attachment created
#   over a day before the oldest surviving image, and idle for the same age, belongs to none.
# Before deleting, the manifests of every surviving image are read from the registry (GH_TOKEN or
# GITHUB_TOKEN, else gh auth token) and anything they reference through manifests[] or subject is
# kept; if one cannot be read, the package is left untouched. The registry namespace is GHCR_OWNER,
# else GITHUB_REPOSITORY_OWNER (required for user-owned packages too).
# Packages that do not exist (HTTP 404) are skipped. Defaults to a dry run; pass --apply to delete.
#
# Both strategies retry GitHub API responses of HTTP 429 and 5xx (see ghcr-gh-api.sh). With
# GHCR_DELETE_BUDGET_SECONDS set, deleting stops once that many seconds have passed since the script
# started; the rest is left for the next run. A delete that still fails makes the run exit 1.
#
# Packages come from the arguments, or from GHCR_PACKAGES (space separated) when none are given.
set -euo pipefail

# shellcheck source=/dev/null
. "$(dirname "${BASH_SOURCE[0]}")/ghcr-gh-api.sh"

KEEP_MIN="${KEEP_MIN:-10}"
OWNER_TYPE="${GHCR_OWNER_TYPE:-user}"
OWNER="${GHCR_OWNER:-}"
PROTECTED_PREFIX="${PROTECTED_TAG_PREFIX:-latest}"
PROTECTED_CONTAINS="${PROTECTED_TAG_CONTAINS:-buildcache}"
keep_main="${GHCR_KEEP_MAIN:-30}"
min_age_days="${GHCR_UNMERGED_MIN_AGE_DAYS:-7}"
main_history=false
apply=''
plan_only=false
requested_apply=false

packages=()
for argument in "$@"; do
  case "$argument" in
    --apply) apply=true; requested_apply=true ;;
    --plan-only) plan_only=true ;;
    --dry-run) apply=false ;;
    --main-history) main_history=true ;;
    --*)
      echo "ghcr-package-retention: unknown argument: $argument" >&2
      exit 2
      ;;
    *) packages+=("$argument") ;;
  esac
done
if [ "${#packages[@]}" -eq 0 ] && [ -n "${GHCR_PACKAGES:-}" ]; then
  read -r -a packages <<< "$GHCR_PACKAGES"
fi
if [ "$plan_only" = true ] && { [ "$main_history" != true ] || [ "$requested_apply" = true ]; }; then
  echo 'ghcr-package-retention: --plan-only requires --main-history and excludes --apply' >&2
  exit 2
fi
if [ -z "$apply" ]; then
  if [ "$main_history" = true ]; then apply=false; else apply=true; fi
fi

for setting in "KEEP_MIN=$KEEP_MIN" "GHCR_DELETE_BUDGET_SECONDS=${GHCR_DELETE_BUDGET_SECONDS:-0}" \
  "GHCR_API_ATTEMPTS=${GHCR_API_ATTEMPTS:-4}" "GHCR_API_RETRY_DELAY=${GHCR_API_RETRY_DELAY:-2}"; do
  case "${setting#*=}" in
    *[!0-9]* | '')
      echo "ghcr-package-retention: ${setting%%=*} must be a non-negative integer" >&2
      exit 2
      ;;
  esac
done

case "$OWNER_TYPE" in
  user) package_root="user/packages/container" ;;
  org)
    [ -n "$OWNER" ] || {
      echo "ghcr-package-retention: GHCR_OWNER is required when GHCR_OWNER_TYPE=org" >&2
      exit 2
    }
    package_root="orgs/${OWNER}/packages/container"
    ;;
  *)
    echo "ghcr-package-retention: GHCR_OWNER_TYPE must be user or org" >&2
    exit 2
    ;;
esac

if [ "${#packages[@]}" -eq 0 ]; then
  echo "usage: ghcr-package-retention.sh [--main-history] [--apply|--dry-run|--plan-only] <url-encoded-package>..." >&2
  exit 2
fi

if [ "$main_history" = true ]; then
  # shellcheck source=/dev/null
  . "$(dirname "${BASH_SOURCE[0]}")/ghcr-main-history.sh"
  prune_main_history
  exit 0
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
deleted=0 failed=0 stopped=false
for pkg in "${packages[@]}"; do
  echo "=== Processing $pkg ==="
  if ! ghcr_api "$work/versions" "${package_root}/$pkg/versions?per_page=100" --jq '.[] | @json'; then
    case "$ghcr_api_error" in
      *'(HTTP 404)'*)
        echo "  no such package, skipping"
        continue
        ;;
    esac
    printf '::error::Could not list %s versions: %s\n' "$pkg" "$ghcr_api_error" >&2
    exit 1
  fi
  count=0
  while IFS= read -r version_json; do
    version_id=$(printf '%s' "$version_json" | jq -r '.id')
    tags=$(printf '%s' "$version_json" | jq -r '[.metadata.container.tags[]?]')

    protected=$(printf '%s' "$tags" |
      jq --arg prefix "$PROTECTED_PREFIX" --arg contains "$PROTECTED_CONTAINS" \
        'map(select(startswith($prefix) or contains($contains))) | length')
    if [ "$protected" -gt 0 ]; then
      printf '  keep (protected tag): version %s\n' "$version_id"
      continue
    fi

    count=$((count + 1))
    if [ "$count" -le "$KEEP_MIN" ]; then
      printf '  keep (recent %d/%d): version %s\n' "$count" "$KEEP_MIN" "$version_id"
      continue
    fi

    if [ "$apply" != true ]; then
      printf '  would delete: version %s\n' "$version_id"
    elif ghcr_budget_spent; then
      stopped=true
      break 2
    elif ghcr_delete "${package_root}/$pkg/versions/$version_id"; then
      printf '  delete: version %s\n' "$version_id"
      deleted=$((deleted + 1))
    else
      printf '::warning::Could not delete %s version %s: %s\n' "$pkg" "$version_id" \
        "$ghcr_api_error" >&2
      failed=$((failed + 1))
    fi
  done < "$work/versions"
done

if [ "$apply" = true ]; then
  echo "Deleted $deleted version(s); $failed failed."
  if [ "$stopped" = true ]; then
    echo "::notice::Stopped deleting after GHCR_DELETE_BUDGET_SECONDS=$GHCR_DELETE_BUDGET_SECONDS; the next run deletes the rest."
  fi
  if [ "$failed" -gt 0 ]; then
    echo "::error::Could not delete $failed version(s)." >&2
    exit 1
  fi
fi
