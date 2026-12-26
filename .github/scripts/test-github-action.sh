#!/usr/bin/env bash
# Self-check for action/run.sh with a fake malm and a fake gh: the comment, the two rules, the
# no-base case, escaping, outputs and the fork skip. tests/black-box/github-action.test.ts
# covers run, wait, trend and cancel against a real server.
# Run: .github/scripts/test-github-action.sh
set -euo pipefail
here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd -P)
action=$here/../../action/run.sh
work=$(mktemp -d "${TMPDIR:-/tmp}/github-action-test.XXXXXX")
trap 'rm -rf -- "$work"' EXIT
export PATH="$work:$PATH" WORK=$work STATE_DIR=$work EVALUATION=e1 RETRY_SECONDS=0
export MALM_API_ORIGIN=http://127.0.0.1:1 MALM_API_KEY=k GH_TOKEN=t
export GITHUB_REPOSITORY=acme/app GITHUB_EVENT_PATH=$work/event.json GITHUB_OUTPUT=$work/output
export BASE_BRANCH=main WEB_URL='' MIN_PASS_RATE='' MAX_DROP='' PACKAGE='' MCP_URL='' PACKAGE_FILE='' TIMEOUT_MINUTES=1

cat > "$work/malm" <<'SH'
#!/usr/bin/env bash
echo "malm $*" >> "$WORK/calls"
case "$*" in
  *'eval execute'*) echo '{"data":{"execution":{"execution_id":"now"}}}' ;;
  *--watch*) exit 0 ;;
  *'execution show'*) echo "{\"data\":{\"status\":\"${STATUS:-completed}\",\"stage\":\"done\"}}" ;;
  *'execution cancel'*) ;;
  *'eval trend'*) cat "$WORK/trend.json" ;;
esac
SH
cat > "$work/gh" <<'SH'
#!/usr/bin/env bash
echo "gh $*" >> "$WORK/calls"
case "$*" in
  *'-X POST'* | *'-X PATCH'*) jq -r .body > "$WORK/comment.md" ;;
  *graphql*) echo "${VIEWER:-github-actions[bot]}" ;;
  *) cat "$WORK/comments.json" ;;
esac
SH
chmod +x "$work/malm" "$work/gh"

fail() {
  printf 'FAIL %s\n' "$1" >&2
  exit 1
}
has() { grep -qF -- "$1" "$work/comment.md" || fail "comment lacks: $1
$(cat "$work/comment.md")"; }
lacks() { ! grep -qiF -- "$1" "$work/comment.md" || fail "comment has: $1"; }

# trend BASE_PASSED NOW_PASSED [with_base]: 36 trials a run; the second series is hostile text.
trend() {
  jq -cn --argjson base "$1" --argjson now "$2" --argjson with "${3:-true}" '
    def run($id; $passed): {id: $id, trials_passed: $passed, trials_failed: (36 - $passed), trials_total: 36};
    def point($id; $passed; $total): {execution_id: $id, passed: $passed, failed: 0, total: $total};
    {data: {
      executions: ([if $with then run("before"; $base) else empty end, run("now"; $now)]),
      base_execution_id: (if $with then "before" else null end),
      series: [
        {scenario_id: "a", harness: "claude", model: "anthropic/m",
         points: [(if $with then point("before"; 1; 1) else empty end), point("now"; 0; 1)]},
        {scenario_id: "b|`<img>\n[x](y) @team", harness: "codex", model: "openai/m", points: [point("now"; 1; 1)]}
      ]}}' > "$work/trend.json"
}

# report NAME EXPECTED_EXIT
report() {
  : > "$work/calls"
  : > "$work/output"
  rm -f "$work/comment.md"
  local status=0
  "$action" report > "$work/log" || status=$?
  [ "$status" = "$2" ] || fail "$1: exit $status
$(cat "$work/log")"
  printf 'ok: %s\n' "$1"
}

echo '{"pull_request":{"number":7}}' > "$work/event.json"
echo '[]' > "$work/comments.json"
echo now > "$work/execution-id"

# run NAME EXPECTED_ARGS: what `run` passes to `eval execute`.
run() {
  : > "$work/calls"
  "$action" run > "$work/log" || fail "$1: $(cat "$work/log")"
  grep -qxF -- "malm --json eval execute --evaluation e1$2" "$work/calls" || fail "$1: $(cat "$work/calls")"
  printf 'ok: %s\n' "$1"
}
run 'the saved build runs with no build flag' ''
PACKAGE_FILE=dist/app.tgz run 'a packed file is named from the job directory' " --package-file $PWD/dist/app.tgz"
PACKAGE_FILE=/tmp/app.whl run 'an absolute path stays as it is' ' --package-file /tmp/app.whl'

trend 30 24
report 'with no rule a lower pass rate only informs' 0
grep -q -- '--execution now --base-branch main' "$work/calls" || fail 'trend call'
grep -q 'gh api -X POST repos/acme/app/issues/7/comments ' "$work/calls" || fail 'no new comment'
has '<!-- malm-eval:e1 -->'
# The backticks are expected Markdown, not command substitutions.
# shellcheck disable=SC2016
{
  has '| Scenario | Agent | Base (`main`) | Now |'
  has '| `a` | `claude anthropic/m` | 1/1 | 0/1 (1 no verdict) |'
  has '| `b   img   x (y) @team` | `codex openai/m` | - | 1/1 |'
}
has '| **Total** |  | 30/36 | 24/36 |'
has '[Full report](http://127.0.0.1:1/executions/now)'
for word in failed better worse improve regress; do lacks "$word"; done
json=$(sed -n 's/^json=//p' "$work/output")
[ "$(jq -c '[.execution_id, .report_url, .now.passed, .now.total, .base.passed, .results[0].base.passed, .failed_rules]' <<< "$json")" = \
  '["now","http://127.0.0.1:1/executions/now",24,36,30,1,[]]' ] || fail "outputs $json"
grep -qx 'run-id=now' "$work/output" || fail 'run-id output'

# comments AUTHOR_OF_9: a marker comment by someone else comes first.
comments() {
  jq -n --arg author "$1" '[[3, "mallory"], [9, $author]]
    | map({id: .[0], body: "<!-- malm-eval:e1 -->\nold", user: {login: .[1]}})' > "$work/comments.json"
}
comments 'github-actions[bot]'
MAX_DROP=10 MIN_PASS_RATE=80 WEB_URL=https://app.example.com/ report 'both rules broken fail the job' 1
grep -q 'gh api -X PATCH repos/acme/app/issues/comments/9 ' "$work/calls" || fail 'the comment was not updated'
has 'Failed: pass rate is 67% (minimum 80). Now 24/36.'
has 'Failed: pass rate fell 17 points (limit 10). Base 30/36, now 24/36.'
has '[Full report](https://app.example.com/executions/now)'
comments ci-user
VIEWER=ci-user report "a custom token's own comment is reused" 0
grep -q 'gh api -X PATCH repos/acme/app/issues/comments/9 ' "$work/calls" || fail 'the comment was not updated'
report "another identity's comment is not adopted" 0
grep -q 'gh api -X POST ' "$work/calls" || fail 'no new comment'
echo '[]' > "$work/comments.json"

trend 30 27
MAX_DROP=10 MIN_PASS_RATE=75 report 'rules that hold pass' 0
lacks 'Failed:'
trend 36 27
MAX_DROP=25 report 'a drop equal to the limit passes' 0
MAX_DROP=24.9 report 'a drop just over the limit fails' 1
has 'Failed: pass rate fell 25 points (limit 24.9).'

# 25% against 24.7% is a drop of exactly 0.3 points; 0.3 has no exact float.
jq -c '.data.executions[0] |= . + {trials_passed: 9, trials_total: 36}
  | .data.executions[1] |= . + {trials_passed: 247, trials_total: 1000}' "$work/trend.json" > "$work/exact.json"
mv "$work/exact.json" "$work/trend.json"
MAX_DROP=0.3 report 'a decimal limit passes at exactly the limit' 0
MAX_DROP=0.29 report 'and fails just over it' 1
# 33 of 750 is exactly 4.4%.
jq -c '.data.executions[1] |= . + {trials_passed: 33, trials_total: 750}' "$work/trend.json" > "$work/exact.json"
mv "$work/exact.json" "$work/trend.json"
MIN_PASS_RATE=4.4 report 'a decimal minimum passes at exactly the minimum' 0
trend 30 24
for side in 0 1; do
  jq -c ".data.executions[$side] |= . + {trials_passed: 0, trials_failed: 0, trials_total: 0}" "$work/trend.json" > "$work/empty.json"
  cp "$work/trend.json" "$work/full.json"
  mv "$work/empty.json" "$work/trend.json"
  MAX_DROP=1 report "max-drop is skipped when run $side has no trials" 0
  has 'max-drop was skipped: a run has no trials.'
  mv "$work/full.json" "$work/trend.json"
done

trend 0 24 false
MAX_DROP=1 report 'max-drop is skipped with no base run' 0
# shellcheck disable=SC2016
has 'No finished run on `main` yet, so there is no base run.'
has 'max-drop was skipped.'
has '| **Total** |  | - | 24/36 |'
BASE_BRANCH='' report 'with no base branch there is no base run' 0
grep -q -- 'eval trend --evaluation e1 --limit 30' "$work/calls" || fail 'trend call'
has 'There is no base branch, so there is no base run.'

STATUS=cancelled report 'a run that did not finish fails' 1
has 'No numbers: the run could not be started or finished.'
rm "$work/execution-id"
report 'a run that did not start fails' 1
has 'No numbers: the run could not be started or finished.'
echo now > "$work/execution-id"

trend 30 30
echo '{}' > "$work/event.json"
report 'with no pull request there is no comment' 0
! grep -q '^gh ' "$work/calls" || fail 'gh was called'

# setup NAME EXPECTED_EXIT EXPECTED_SKIP
setup() {
  : > "$work/output"
  : > "$work/calls"
  local status=0
  env -u MALM_API_KEY -u GH_TOKEN RUNNER_TEMP="$work" "$action" setup > "$work/log" || status=$?
  [ "$status" = "$2" ] || fail "$1: exit $status
$(cat "$work/log")"
  [ "$(sed -n 's/^skip=//p' "$work/output")" = "$3" ] || fail "$1: $(cat "$work/output")"
  [ ! -s "$work/calls" ] || fail "$1: called $(cat "$work/calls")"
  printf 'ok: %s\n' "$1"
}
setup 'a push runs' 0 false
echo '{"pull_request":{"number":7,"head":{"repo":{"full_name":"acme/app"}},"base":{"repo":{"full_name":"acme/app"}}}}' > "$work/event.json"
setup 'a pull request from this repository runs' 0 false
echo '{"pull_request":{"number":7,"head":{"repo":{"full_name":"eve/app"}},"base":{"repo":{"full_name":"acme/app"}}}}' > "$work/event.json"
setup 'a fork pull request is skipped' 0 true
grep -q '^::notice::' "$work/log" || fail 'no notice'
echo '{"pull_request":{"number":7,"head":{"repo":null},"base":{"repo":{"full_name":"acme/app"}}}}' > "$work/event.json"
setup 'a deleted fork is skipped' 0 true
echo '{}' > "$work/event.json"
MAX_DROP=ten setup 'a rule that is not a number is refused before any run' 1 ''
MIN_PASS_RATE=101 setup 'a rate over 100 is refused' 1 ''
EVALUATION='x -->' setup 'an evaluation ID with other characters is refused' 1 ''
