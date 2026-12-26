#!/usr/bin/env bash
# Self-check for release-check.sh with a fake malm serving fixtures.
# Run: .github/scripts/test-release-check.sh
set -euo pipefail
here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd -P)
work=$(mktemp -d "${TMPDIR:-/tmp}/release-check-test.XXXXXX")
trap 'rm -rf -- "$work"' EXIT
export PATH="$work:$PATH" WORK=$work STATE_DIR=$work EVALUATION_ID=e RETRY_SECONDS=0
cat > "$work/malm" <<'SH'
#!/usr/bin/env bash
case "$*" in
  *'eval setup'*) ;;
  *'eval execute'*) echo '{"data":{"execution":{"execution_id":"now"}}}' ;;
  *--watch*)
    echo watch >> "$WORK/calls"
    # The first read fails when the test asks for it.
    if [ -f "$WORK/fail-once" ]; then rm "$WORK/fail-once"; exit 1; fi
    exit "${WATCH_EXIT:-0}" ;;
  *'execution show'*) echo "{\"data\":{\"status\":\"${STATUS:-completed}\",\"stage\":\"done\"}}" ;;
  *'execution cancel'*) echo cancel >> "$WORK/calls" ;;
  *'eval trend'*) cat "$WORK/trend.json" ;;
esac
SH
chmod +x "$work/malm"

fail() {
  printf 'FAIL %s\n' "$1" >&2
  exit 1
}

# Two runs: `b` is missing from the previous one, `a` has a trial with no
# verdict now, and the second scenario id is hostile text.
jq -cn '
  def run($id; $version; $passed; $failed; $total):
    {id: $id, product_version: $version, evaluation_revision: 1,
     trials_passed: $passed, trials_failed: $failed, trials_total: $total};
  def point($id; $passed; $total): {execution_id: $id, passed: $passed, failed: 0, total: $total};
  {data: {
    executions: [run("before"; "1.0.0"; 1; 0; 1), run("now"; "1.1.0-rc.1"; 1; 0; 2)],
    series: [
      {scenario_id: "a", harness: "claude", model: "anthropic/m", points: [point("before"; 1; 1), point("now"; 0; 1)]},
      {scenario_id: "b|`<img>\n[x](y)", harness: "codex", model: "openai/m", points: [point("now"; 1; 1)]}
    ]}}' > "$work/trend.json"

# check_run NAME EXPECTED_EXIT EXPECTED_CALLS
check_run() {
  : > "$work/calls"
  echo '{"source":{}}' > "$work/config.json"
  local status=0
  EVAL_CONFIG="$work/config.json" "$here/release-check.sh" run 1.1.0-rc.1 > /dev/null || status=$?
  [ "$status" = "$2" ] || fail "$1: exit $status"
  [ "$(tr '\n' ' ' < "$work/calls")" = "$3" ] || fail "$1: calls $(cat "$work/calls")"
  printf 'ok: %s\n' "$1"
}
check_run 'an ended run is not cancelled' 0 'watch '
touch "$work/fail-once"
check_run 'a failed status read is retried' 0 'watch watch '
STATUS=unknown WATCH_EXIT=3 check_run 'exit 3 on a run that may still be going cancels it' 0 'watch cancel '
STATUS=running WATCH_TIMEOUT=1 WATCH_EXIT=1 RETRY_SECONDS=1 \
  check_run 'the deadline cancels the run' 1 'watch cancel '

summary=$("$here/release-check.sh" summary)
# The backticks are expected Markdown, not command substitutions.
# shellcheck disable=SC2016
for line in \
  '**1 of 2 trials in this run have no verdict.**' \
  '| Previous | 1.0.0 | 1 | 1 | 0 | 0 | 1 | `before` |' \
  '| Now | 1.1.0-rc.1 | 1 | 1 | 0 | 1 | 2 | `now` |' \
  '| a | claude anthropic/m | 1/1 | 0/1 (1 no verdict) |' \
  '| b   img   x (y) | codex openai/m | - | 1/1 |'; do
  grep -qF -- "$line" <<< "$summary" || fail "summary lacks: $line
$summary"
done
printf 'ok: the summary table\n'
