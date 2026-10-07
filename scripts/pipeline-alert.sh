#!/usr/bin/env bash
# pipeline-alert — one GitHub issue per pipeline, instead of one per failed run.
#
#   pipeline-alert.sh failure  <pipeline-name> <run-url> [detail]
#   pipeline-alert.sh recovery <pipeline-name> <run-url>
#
# failure : opens "[pipeline] <name>" if none is open, otherwise comments on it
#           with a running count. Pings ntfy (when NTFY_TOPIC is set) on the
#           first failure and every 3rd after, so a long outage is not silent
#           and not a flood.
# recovery: closes the open issue with a pointer to the run that went green.
#
# Env: GH_TOKEN (required), GITHUB_REPOSITORY (required), NTFY_TOPIC (optional),
#      DRY_RUN=1 prints what it would do and touches nothing.
set -euo pipefail

readonly LABEL="pipeline-failure"
readonly NTFY_EVERY_NTH=3

mode="${1:?mode: failure|recovery}"
name="${2:?pipeline name}"
run_url="${3:?run url}"
detail="${4:-}"
title="[pipeline] ${name}"

run() {
  if [ "${DRY_RUN:-0}" = "1" ]; then echo "DRY: $*"; else "$@"; fi
}

# Exact-title match: `--search` is fuzzy and would also match "[pipeline] foo-bar" for "foo".
find_open_issue() {
  gh issue list --repo "$GITHUB_REPOSITORY" --label "$LABEL" --state open --limit 100 \
    --json number,title -q ".[] | select(.title == \"${title}\") | .number" | head -1
}

notify_phone() {
  local message="$1"
  [ -n "${NTFY_TOPIC:-}" ] || return 0
  # Alerting must never fail the notify job itself.
  run curl -fsS --max-time 10 -H "Title: ${title}" -H "Priority: high" -H "Tags: rotating_light" \
    -d "$message" "https://ntfy.sh/${NTFY_TOPIC}" >/dev/null || echo "::warning::ntfy delivery failed"
}

case "$mode" in
  failure)
    number="$(find_open_issue || true)"
    if [ -z "$number" ]; then
      body="**First failure:** ${run_url}"
      [ -n "$detail" ] && body="${body}"$'\n\n'"${detail}"
      body="${body}"$'\n\n'"This issue stays open and collects repeat failures as comments. It closes itself when the pipeline next succeeds."
      run gh issue create --repo "$GITHUB_REPOSITORY" --title "$title" --label "$LABEL" --body "$body"
      notify_phone "First failure: ${run_url}"
    else
      # Comments by this bot are the failure count; +1 for the opening failure.
      prior="$(gh issue view "$number" --repo "$GITHUB_REPOSITORY" --json comments -q '.comments | length')"
      count=$((prior + 2))
      comment="**Failure #${count}:** ${run_url}"
      [ -n "$detail" ] && comment="${comment}"$'\n\n'"${detail}"
      run gh issue comment "$number" --repo "$GITHUB_REPOSITORY" --body "$comment"
      if [ $((count % NTFY_EVERY_NTH)) -eq 0 ]; then
        notify_phone "Still failing (#${count}): ${run_url}"
      fi
    fi
    ;;
  recovery)
    number="$(find_open_issue || true)"
    [ -n "$number" ] || { echo "no open issue for ${name}; nothing to close"; exit 0; }
    run gh issue close "$number" --repo "$GITHUB_REPOSITORY" --reason completed \
      --comment "Recovered: ${run_url}"
    ;;
  *)
    echo "unknown mode: ${mode}" >&2
    exit 2
    ;;
esac
