# Shared by action/run.sh and .github/scripts/release-check.sh. Source it with `state` set to a
# directory where the run's ID is kept in `execution-id`.
# shellcheck shell=bash

# watch_run ID SECONDS: wait for the run to end; returns the last watch exit code.
watch_run() {
  local id=$1 code=1 deadline=$((SECONDS + $2))
  # Watch also exits 1 when one status read fails, so only the deadline ends the wait.
  while [ "$SECONDS" -lt "$deadline" ]; do
    code=0
    malm --json execution show "$id" --watch --interval 30 --timeout "$((deadline - SECONDS))" || code=$?
    case "$code" in
      # 0 passed, 2 failed checks, 3 ended without a verdict or can no longer be followed.
      0 | 2 | 3) break ;;
    esac
    [ "$SECONDS" -ge "$deadline" ] || sleep "${RETRY_SECONDS:-30}"
  done
  return "$code"
}

# Cancels the recorded run unless it is in a final state.
cancel_run() {
  [ -f "${state:?}/execution-id" ] || return 0
  local id show
  id="$(cat "$state/execution-id")"
  # A run whose status cannot be read is cancelled too; cancelling an ended run does nothing.
  if show="$(malm --json execution show "$id" | tail -n 1)" &&
    jq -e '.data
      | (.status == "completed" or .status == "failed" or .status == "cancelled")
        and (.stage // "done") == "done"' <<< "$show" > /dev/null; then
    return 0
  fi
  malm --json execution cancel "$id"
}
