#!/usr/bin/env bash
# Start "Deploy web" in the deployment repository, wait for it, and print where the app now runs.
#
#   .github/scripts/deploy-web.sh [pull request]   no number publishes main
#
# Prints address=<url>, or nothing when the run removed a closed pull request's preview.
# Needs GH_TOKEN and DEPLOY_REPOSITORY. `gh run watch` cannot wait here: it refuses fine-grained tokens.
set -euo pipefail

actions="repos/$DEPLOY_REPOSITORY/actions"

start_run() {
  gh api "$actions/workflows/deploy-web.yml/dispatches" \
    -f ref=main -f "inputs[pr]=$1" -F return_run_details=true --jq .workflow_run_id
}

# Prints how the run ended. One failed request must not end the wait; the job's timeout does.
wait_for_run() {
  local conclusion=
  while [ -z "$conclusion" ]; do
    sleep "${POLL_SECONDS:-10}"
    conclusion=$(gh api "$actions/runs/$1" --jq '.conclusion // ""') || conclusion=
  done
  echo "$conclusion"
}

# The run saves its address as an artifact named web-address, holding address.txt.
print_address() {
  local saved folder
  saved=$(gh api "$actions/runs/$1/artifacts" --jq '[.artifacts[] | select(.name == "web-address")] | length')
  [ "$saved" != 0 ] || return 0
  folder=$(mktemp -d)
  gh run download "$1" --repo "$DEPLOY_REPOSITORY" --name web-address --dir "$folder" >&2
  echo "address=$(head -n 1 "$folder/address.txt")"
}

run=$(start_run "${1:-}")
echo "Started run $run in the deployment repository." >&2
conclusion=$(wait_for_run "$run")
if [ "$conclusion" != success ]; then
  echo "::error::Run $run in the deployment repository ended with: $conclusion" >&2
  exit 1
fi
print_address "$run"
