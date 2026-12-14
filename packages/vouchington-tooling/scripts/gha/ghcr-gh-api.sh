#!/usr/bin/env bash
# Sourced by ghcr-package-retention.sh and ghcr-main-history.sh.
#
# ghcr_api <output-file> <gh api arguments>...
#   Runs `gh api` with stdout written to <output-file> (truncated on every attempt, so a failed page
#   never leaves partial output). A response of HTTP 429 or 5xx is retried, whether gh reports
#   it as "<message> (HTTP 502)" from a JSON error body or as "HTTP 502" from an HTML one:
#   GHCR_API_ATTEMPTS attempts in all (default 4), waiting GHCR_API_RETRY_DELAY seconds (default 2) and doubling each
#   time. On failure it returns non-zero and leaves the last attempt's stderr in ghcr_api_error and
#   the attempt count in ghcr_api_attempts, for the caller to report.
#
# ghcr_delete <path>
#   Deletes one package version through ghcr_api. A 404 after a retried attempt counts as deleted:
#   the earlier attempt reached GitHub and deleted it before the response was lost.

ghcr_api_error=''
ghcr_api_attempts=0

ghcr_api() {
  local out="$1" attempts="${GHCR_API_ATTEMPTS:-4}" delay="${GHCR_API_RETRY_DELAY:-2}"
  shift
  case "$attempts" in '' | *[!0-9]*) attempts=4 ;; esac
  case "$delay" in '' | *[!0-9]*) delay=2 ;; esac
  # Base 10, so a value such as 08 is not read as octal.
  attempts=$((10#$attempts)) delay=$((10#$delay))
  [ "$attempts" -gt 0 ] || attempts=4
  ghcr_api_attempts=0
  while :; do
    ghcr_api_attempts=$((ghcr_api_attempts + 1))
    if ghcr_api_error=$(gh api "$@" 2>&1 > "$out" < /dev/null); then
      ghcr_api_error=''
      return 0
    fi
    case "$ghcr_api_error" in
      *'HTTP 429'* | *'HTTP 5'[0-9][0-9]*) ;;
      *) return 1 ;;
    esac
    [ "$ghcr_api_attempts" -lt "$attempts" ] || return 1
    printf '  retrying after %ss (attempt %d/%d): %s\n' "$delay" "$ghcr_api_attempts" \
      "$attempts" "$(printf '%s' "$ghcr_api_error" | tail -n 1)" >&2
    sleep "$delay"
    delay=$((delay * 2))
  done
}

ghcr_delete() {
  ghcr_api /dev/null --method DELETE "$1" && return 0
  case "$ghcr_api_error" in
    *'HTTP 404'*) [ "$ghcr_api_attempts" -gt 1 ] && return 0 ;;
  esac
  return 1
}

# ghcr_budget_spent: true once GHCR_DELETE_BUDGET_SECONDS (unset or 0: no limit) have passed since
# the script started. Callers check it before each delete, so a scheduled run stops starting new
# deletes before its job's timeout; a delete already under way still finishes its retries. The rest
# is deleted by the next run.
ghcr_budget_spent() {
  local budget="${GHCR_DELETE_BUDGET_SECONDS:-0}"
  case "$budget" in '' | *[!0-9]*) budget=0 ;; esac
  # Previews add the seconds they would have spent pacing deletes.
  [ "$budget" -gt 0 ] && [ "$((SECONDS + ${1:-0}))" -ge "$budget" ]
}
