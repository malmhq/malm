#!/usr/bin/env bash
# Runs one evaluation against a release candidate and reports numbers only.
#
#   release-check.sh run VERSION   # set source.version, sync, execute, wait
#   release-check.sh cancel        # cancel the run if `run` did not see it end
#   release-check.sh summary       # print the last two runs as Markdown
#
# Needs malm on PATH, jq, MALM_API_ORIGIN, MALM_API_KEY, EVALUATION_ID and
# STATE_DIR. `run` also needs EVAL_CONFIG, which it rewrites.
set -euo pipefail

state=${STATE_DIR:?STATE_DIR is not set}
evaluation=${EVALUATION_ID:?EVALUATION_ID is not set}

run() {
  local version=${1:?run needs a version} config=${EVAL_CONFIG:?EVAL_CONFIG is not set}
  jq --arg version "$version" '.source.version = $version' "$config" > "$state/eval.json"
  cp "$state/eval.json" "$config"
  malm --json eval setup --config "$config" --evaluation "$evaluation"
  local id
  id="$(malm --json eval execute --evaluation "$evaluation" | tail -n 1 | jq -er '.data.execution.execution_id')"
  echo "$id" > "$state/execution-id"
  echo "$id" > "$state/unfinished"
  local code=0
  malm --json execution show "$id" --watch --interval 30 --timeout "${WATCH_TIMEOUT:-9000}" || code=$?
  # 0 passed, 2 failed checks and 3 ended without a verdict all mean the run is over.
  case "$code" in
    0 | 2 | 3) rm "$state/unfinished" ;;
    *) return "$code" ;;
  esac
}

cancel() {
  [ -f "$state/unfinished" ] || return 0
  malm --json execution cancel "$(cat "$state/unfinished")"
}

summary() {
  local id=''
  [ ! -f "$state/execution-id" ] || id="$(cat "$state/execution-id")"
  echo '## Release check'
  echo
  if [ -z "$id" ]; then
    echo 'No run was started, so there are no numbers. See the job log.'
    return 0
  fi
  local show
  show="$(malm --json execution show "$id" | tail -n 1)"
  echo "This run: \`$id\`, status $(jq -r '.data.status' <<< "$show")."
  echo
  malm --json eval trend --evaluation "$evaluation" --limit 2 | tail -n 1 | jq -r --arg id "$id" '
    def missing: .total - .passed - .failed;
    def cell: if . == null then "-"
      else "\(.passed)/\(.total)" + (if missing > 0 then " (\(missing) no verdict)" else "" end) end;
    .data as $trend
    | ($trend.executions | map(select(.id == $id)) | first) as $now
    | ($trend.executions | map(select(.id != $id)) | last) as $previous
    | (if $now == null then
         "This run has not ended, so it is not in the trend yet."
       elif $now.trials_total > $now.trials_passed + $now.trials_failed then
         "**\($now.trials_total - $now.trials_passed - $now.trials_failed) of \($now.trials_total) trials in this run have no verdict.** They did not finish or were not reviewed, for example because a plan login expired. They are not failures."
       else empty end),
      "",
      "| Run | Version | Revision | Passed | Failed | No verdict | Total | Execution |",
      "| --- | --- | --- | --- | --- | --- | --- | --- |",
      ([["Previous", $previous], ["Now", $now]][] | select(.[1] != null) | .[0] as $label | .[1]
        | "| \($label) | \(.product_version) | \(.evaluation_revision) | \(.trials_passed) | \(.trials_failed) | \(.trials_total - .trials_passed - .trials_failed) | \(.trials_total) | `\(.id)` |"),
      "",
      "Passed trials out of all trials:",
      "",
      "| Scenario | Agent | Previous | Now |",
      "| --- | --- | --- | --- |",
      ($trend.series[]
        | "| \(.scenario_id) | \(.kind) \(.model) | \(.points | map(select(.execution_id == $previous.id)) | first | cell) | \(.points | map(select(.execution_id == $now.id)) | first | cell) |")
  '
}

case "${1:-}" in
  run) run "${2:-}" ;;
  cancel) cancel ;;
  summary) summary ;;
  *) echo 'usage: release-check.sh run VERSION | cancel | summary' >&2; exit 2 ;;
esac
