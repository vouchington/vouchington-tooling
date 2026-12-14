#!/usr/bin/env bash
# Sourced by ghcr-package-retention.sh for --main-history. Expects package_root, packages, apply,
# keep_main and min_age_days from the caller, and the ghcr_api helpers from ghcr-gh-api.sh.

# shellcheck source=/dev/null
. "$(dirname "${BASH_SOURCE[0]}")/ghcr-referenced-digests.sh"

prune_main_history() {
  # The registry namespace of the packages: GHCR_OWNER, else the workflow's repository owner.
  local owner="${GHCR_OWNER:-${GITHUB_REPOSITORY_OWNER:-}}"
  if [ -z "$owner" ]; then
    echo '::error::ghcr-package-retention: GHCR_OWNER is required with --main-history' >&2
    exit 2
  fi

  local limit="${GHCR_DELETE_LIMIT:-}"
  if [[ -n $limit ]] && { [[ ! $limit =~ ^[1-9][0-9]?[0-9]?$ ]] || [ "$limit" -gt 200 ]; }; then
    echo 'ghcr-package-retention: GHCR_DELETE_LIMIT must be between 1 and 200' >&2
    exit 2
  fi

  # A zero keep count would delete every main image in one run.
  case "$keep_main" in
    '' | *[!0-9]*) keep_main=0 ;;
  esac
  if [ "$((10#$keep_main))" -lt 1 ]; then
    echo 'ghcr-package-retention: GHCR_KEEP_MAIN must be a positive integer' >&2
    exit 2
  fi
  case "$min_age_days" in
    '' | *[!0-9]*)
      echo 'ghcr-package-retention: GHCR_UNMERGED_MIN_AGE_DAYS must be a non-negative integer' >&2
      exit 2
      ;;
  esac

  # A shallow history would make every older main revision look unmerged.
  if [ "$(git rev-parse --is-shallow-repository)" != false ]; then
    echo 'ghcr-package-retention: --main-history needs the full main history (fetch-depth: 0)' >&2
    exit 2
  fi

  # Global on purpose: the EXIT trap runs after this function returns.
  work=$(mktemp -d)
  trap 'rm -rf "$work"' EXIT
  git rev-list HEAD > "$work/main-revisions"
  local cutoff
  cutoff=$(($(date -u +%s) - min_age_days * 86400))

  local plan='
  ($revisions | split("\n") | map(select(. != "") | {key: ., value: true}) | from_entries) as $main
  | (add // []) as $versions
  | def tags: .metadata.container.tags;
    def created: .created_at | fromdateiso8601;
    def idle: [.created_at, .updated_at] | map(fromdateiso8601) | max < $cutoff;
    def attachment: tags | all(startswith("sha256-"));
    def canonical: tags | length == 1 and (.[0] | test("^sha-[0-9a-f]{40}$"));
    def merged: $main[tags[0][4:]] == true;
    ($versions | map(select(canonical and merged)) | sort_by(.created_at, .id) | reverse
      | .[$keep:] | map(. + {reason: "main"})) as $old_main
    | ($versions | map(select(canonical and (merged | not) and idle) | . + {reason: "unmerged"}))
      as $unmerged
    | ($old_main + $unmerged | map(.id)) as $doomed
    | ($versions | map(select((attachment | not) and (.id | IN($doomed[]) | not)) | created)
      | min) as $oldest_image
    | ($versions | map(select(attachment and idle and $oldest_image != null
        and created < $oldest_image - 86400) | . + {reason: "orphan"})) as $orphans
    | {roots: ($versions | map(select((attachment | not) and (.id | IN($doomed[]) | not)) | .name)),
       candidates: ($old_main + $unmerged + $orphans | map({id, name, reason, created_at,
         tags: (tags | if length == 0 then "<untagged>" else join(",") end)}))}'
  # Keep registry walks independent so planning doesn't consume the whole time budget.
  printf '%s\n' "${packages[@]}" | awk '!seen[$0]++' > "$work/packages"
  local package pid failed=0
  local -a pids
  pids=()
  while IFS= read -r package; do
    plan_package "$package" "$work/${#pids[@]}" &
    pids+=("$!")
  done < "$work/packages"
  for pid in "${pids[@]}"; do
    wait "$pid" || failed=1
  done
  if [ "$failed" -ne 0 ]; then exit 1; fi

  # One candidate per active package per round. Sort each round by age, breaking ties by id.
  jq -sr 'transpose[] | map(select(. != null)) | sort_by(.created_at, .id, .pkg)[]
    | "\(.pkg) \(.id) \(.tags) \(.reason)"' "$work"/*/items > "$work/order"

  local count=0 pause_seconds=0 id tags reason
  while read -r package id tags reason; do
    if { [ -n "$limit" ] && [ "$count" -ge "$limit" ]; } || ghcr_budget_spent "$pause_seconds"; then
      echo "::notice::Stopped deleting at the cleanup budget. Remaining versions carry over."
      break
    fi
    if [ "$apply" = true ]; then
      if ! ghcr_delete "$package_root/$package/versions/$id"; then
        printf '::error::Could not delete %s version %s: %s\n' "$package" "$id" "$ghcr_api_error" >&2
        echo "Deleted $count version(s) before the failure."
        exit 1
      fi
      echo "$package: deleted $id $tags ($reason)"
      if [ -n "$limit" ]; then sleep 1; fi
    else
      # Account for mandatory pacing without sleeping during previews.
      if [ -n "$limit" ]; then pause_seconds=$((pause_seconds + 1)); fi
      echo "$package: would delete $id $tags ($reason)"
    fi
    count=$((count + 1))
  done < "$work/order"

  awk -v done_count="$count" '
    NR == FNR { pkg[NR] = $0; n++; next }
    FNR > done_count { left[$1]++ }
    END { for (i = 1; i <= n; i++)
      print pkg[i] ": " (left[pkg[i]] + 0) " eligible version(s) remaining after this plan" }
  ' "$work/packages" "$work/order"
  if [ "$apply" = true ]; then
    echo "Deleted $count version(s)."
  else
    echo "Dry run: $count version(s) would be deleted. Pass --apply to delete."
  fi
}

plan_package() {
  local package=$1 dir=$2 path="$package_root/$1/versions" referenced image resolved
  mkdir "$dir"
  if ! ghcr_api "$dir/pages" --paginate "$path?per_page=100"; then
    case "$ghcr_api_error" in
      # A package that was never published has nothing to prune.
      *'(HTTP 404)'*)
        echo "· $package: no such package, skipping"
        echo '[]' > "$dir/items"
        return
        ;;
    esac
    printf '::error::Could not list %s versions: %s\n' "$package" "$ghcr_api_error" >&2
    exit 1
  fi

  jq -s --rawfile revisions "$work/main-revisions" --argjson keep "$keep_main" \
    --argjson cutoff "$cutoff" "$plan" "$dir/pages" > "$dir/plan"
  # Never delete a digest that a kept image or index still references (platform manifests,
  # attestations, subjects). An unreadable kept manifest aborts rather than risk a delete.
  referenced='[]'
  if [ "$(jq '.candidates | length' "$dir/plan")" -gt 0 ]; then
    jq -r '.roots[]' "$dir/plan" > "$dir/roots"
    image="$owner/$(printf '%b' "${package//%/\\x}")"
    resolved=$(resolve_referenced "$image" "$owner" "$dir" "$dir/roots") || exit 1
    referenced=$(printf '%s\n' "$resolved" | jq -R . | jq -s .)
  fi
  # An expired image may still need its attachments if the budget cuts its queue short.
  jq --arg pkg "$package" --argjson referenced "$referenced" '
    .candidates | map(select(.name | IN($referenced[]) | not) | . + {pkg: $pkg})
    | sort_by(.reason == "orphan", .created_at, .id)' "$dir/plan" > "$dir/items"
  echo "· $package: $(jq -s 'add // [] | length' "$dir/pages") version(s)"
}
