#!/usr/bin/env bash
# The steps of the Malm GitHub Action (action.yml).
#
#   run.sh setup     # skip a fork pull request, check the rules, name the state directory
#   run.sh install   # install the CLI into the state directory
#   run.sh run       # start the run and wait for it
#   run.sh cancel    # cancel the run unless it is in a final state
#   run.sh report    # comment, set the outputs, apply the rules
#
# Settings come from the environment; see action.yml.
set -euo pipefail
here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd -P)

error() { printf '::error::%s\n' "$1"; }

setup() {
  # Fork pull requests get no secrets, so stop before any step that reads one.
  if jq -e '.pull_request | . != null and .head.repo.full_name != .base.repo.full_name' \
    "${GITHUB_EVENT_PATH:-/dev/null}" > /dev/null 2>&1; then
    echo '::notice::Malm eval skipped: pull requests from forks get no Malm API key.'
    echo 'skip=true' >> "$GITHUB_OUTPUT"
    return 0
  fi
  # Checked here so a typo fails before a run is paid for. The ID also goes into a comment marker.
  [[ "$EVALUATION" =~ ^[A-Za-z0-9_-]+$ ]] || { error 'evaluation must be an evaluation ID.'; return 1; }
  local name value
  for name in MIN_PASS_RATE MAX_DROP; do
    value=${!name:-}
    [ -z "$value" ] || { [[ "$value" =~ ^[0-9]+(\.[0-9]+)?$ ]] && jq -en "$value <= 100" > /dev/null; } ||
      { error 'min-pass-rate and max-drop must be numbers from 0 to 100.'; return 1; }
  done
  [[ "$TIMEOUT_MINUTES" =~ ^[0-9]*\.?[0-9]+$ ]] || { error 'timeout must be a number of minutes.'; return 1; }
  {
    echo 'skip=false'
    echo "state=$(mktemp -d "${RUNNER_TEMP:?}/malm-eval.XXXXXX")"
  } >> "$GITHUB_OUTPUT"
}

install_cli() {
  npm install --no-audit --no-fund --ignore-scripts --prefix "$state/cli" "@malmhq/malm@$CLI_VERSION"
}

start() {
  : "${MALM_API_ORIGIN:?api-url is empty}"
  local args=(eval execute --evaluation "$EVALUATION"
    --trial scenario-0-coding-agent-0-repeat-1 --trial scenario-1-coding-agent-0-repeat-1) out
  [ -z "$PACKAGE" ] || args+=(--package "$PACKAGE")
  [ -z "$MCP_URL" ] || args+=(--mcp-url "$MCP_URL")
  # The run starts from the state directory, so a path in the checkout is made absolute first.
  [ -z "$PACKAGE_FILE" ] || args+=(--package-file "$([[ "$PACKAGE_FILE" == /* ]] || printf '%s/' "$PWD")$PACKAGE_FILE")
  # The CLI keeps a receipt beside its working directory; keep it out of the checkout.
  cd "$state"
  out="$(malm --json "${args[@]}")" || { printf '%s\n' "$out"; return 1; }
  tail -n 1 <<< "$out" | jq -er '.data.execution.execution_id' > "$state/execution-id"
  # `report` decides from the run's final status, not from how the wait ended.
  watch_run "$(cat "$state/execution-id")" "$(jq -n "$TIMEOUT_MINUTES * 60 | floor")" || true
  cancel_run
}

# Creates the pull request comment, or updates the one with this evaluation's marker.
comment() {
  local body="$1" number
  number="$(jq -r '.pull_request.number // empty' "${GITHUB_EVENT_PATH:-/dev/null}")"
  if [ -z "$number" ]; then
    printf '%s\n' "$body"
    return 0
  fi
  local marker="<!-- malm-eval:$EVALUATION -->" me found
  {
    # Anyone can post the marker, so only the token's own comment is updated. GraphQL names that
    # identity for every kind of token; GET /user refuses the workflow token.
    # shellcheck disable=SC2016
    me="$(gh api graphql -f query='{viewer{login}}' --jq .data.viewer.login)" &&
      found="$(gh api --paginate "repos/$GITHUB_REPOSITORY/issues/$number/comments?per_page=100" |
        jq -rs --arg marker "$marker" --arg me "$me" '[add[]
          | select((.body | startswith($marker)) and (.user.login == $me or .user.login == $me + "[bot]"))]
          | first | .id // empty')" &&
      jq -n --arg body "$body" '{body: $body}' |
      if [ -n "$found" ]; then
        gh api -X PATCH "repos/$GITHUB_REPOSITORY/issues/comments/$found" --input - > /dev/null
      else
        gh api -X POST "repos/$GITHUB_REPOSITORY/issues/$number/comments" --input - > /dev/null
      fi
  } || echo '::warning::The pull request comment was not written. Does the job have pull-requests: write?'
}

# The numbers of this run and its base, and the rules they break, as one JSON object.
# shellcheck disable=SC2016
numbers='
  def rate: if .total == 0 then 0 else 100 * .passed / .total end;
  # Whole points, unless rounding would hide that a limit was passed.
  def shown($limit; $broken): round as $whole
    | if ($whole | $broken) then $whole else . * 100 | round / 100 end;
  def counts: {passed, failed, no_verdict: (.total - .passed - .failed), total, pass_rate: (rate * 100 | round / 100)};
  def totals: {passed: .trials_passed, failed: .trials_failed, total: .trials_total};
  .data
  | .base_execution_id as $base_id
  | (.executions | map(select(.id == $id)) | first // error("the run is not in the trend")) as $run
  | (.executions | map(select(.id == $base_id)) | first) as $base_run
  | ($run | totals) as $now
  | (if $base_run == null then null else $base_run | totals end) as $base
  | {
      execution_id: $id,
      report_url: $url,
      base_branch: (if $branch == "" then null else $branch end),
      now: ($now | counts),
      base: (if $base == null then null else {execution_id: $base_id} + ($base | counts) end),
      results: [
        .series[]
        | {scenario_id, agent: .harness, model,
           base: (.points | map(select(.execution_id == $base_id)) | first),
           now: (.points | map(select(.execution_id == $id)) | first)}
        | select(.base != null or .now != null)
        | .base |= (if . == null then null else counts end)
        | .now |= (if . == null then null else counts end)
      ],
      failed_rules: [
        (select($min != "") | ($min | tonumber) as $limit
          | select($limit * $now.total - 100 * $now.passed > 0.000001 or ($now.total == 0 and $limit > 0))
          | "Failed: pass rate is \($now | rate | shown($limit; . < $limit))% (minimum \($limit)). Now \($now.passed)/\($now.total)."),
        (select($drop != "" and $base != null and $base.total > 0 and $now.total > 0) | ($drop | tonumber) as $limit
          # The left side is a whole number; the margin absorbs a decimal limit that has no exact float.
          | select(100 * ($base.passed * $now.total - $now.passed * $base.total) - $limit * $base.total * $now.total > 0.000001)
          | "Failed: pass rate fell \(($base | rate) - ($now | rate) | shown($limit; . > $limit)) points (limit \($limit)). Base \($base.passed)/\($base.total), now \($now.passed)/\($now.total).")
      ]
    }'

# shellcheck disable=SC2016
body='
  include "table";
  def code: "`\(safe)`";
  "## Malm eval",
  "",
  (.failed_rules[] | ., ""),
  "| Scenario | Agent | Base\(if .base_branch then " (\(.base_branch | code))" else "" end) | Now |",
  "| --- | --- | --- | --- |",
  (.results[] | "| \(.scenario_id | code) | \("\(.agent) \(.model)" | code) | \(.base | cell) | \(.now | cell) |"),
  "| **Total** |  | \(.base | cell) | \(.now | cell) |",
  "",
  (select(.base == null)
    | (if .base_branch then "No finished run on \(.base_branch | code) yet, so there is no base run."
       else "There is no base branch, so there is no base run." end)
      + (if $drop == "" then "" else " max-drop was skipped." end), ""),
  (select($drop != "" and .base != null and (.base.total == 0 or .now.total == 0))
    | "max-drop was skipped: a run has no trials.", ""),
  "[Full report](\(.report_url))"'

report() {
  local marker="<!-- malm-eval:$EVALUATION -->" id='' status='' url=''
  [ ! -f "$state/execution-id" ] || id="$(cat "$state/execution-id")"
  if [ -n "$id" ]; then
    url="${WEB_URL:-$MALM_API_ORIGIN}"
    url="${url%/}/executions/$id"
    printf 'run-id=%s\nreport-url=%s\n' "$id" "$url" >> "$GITHUB_OUTPUT"
    status="$(malm --json execution show "$id" | tail -n 1 | jq -r .data.status)" || status=''
  fi
  local trend result
  if [ "$status" = completed ]; then
    local query=(--limit 30)
    # With no base branch, this run is picked out of the latest ones.
    [ -z "$BASE_BRANCH" ] || query=(--execution "$id" --base-branch "$BASE_BRANCH")
    trend="$(malm --json eval trend --evaluation "$EVALUATION" "${query[@]}")" || printf '%s\n' "$trend"
    result="$(tail -n 1 <<< "$trend" | jq -ce --arg id "$id" --arg url "$url" --arg branch "$BASE_BRANCH" \
      --arg min "$MIN_PASS_RATE" --arg drop "$MAX_DROP" "$numbers")" || result=''
  fi
  if [ -z "${result:-}" ]; then
    # Replaces the numbers of an earlier push, which would read as this one's.
    comment "$marker
## Malm eval

No numbers: the run could not be started or finished. See the job log.${url:+

[Full report]($url)}"
    error "The Malm run could not be started or finished (status: ${status:-unknown})."
    return 1
  fi
  echo "json=$result" >> "$GITHUB_OUTPUT"
  comment "$marker
$(jq -r -L "$here" --arg drop "$MAX_DROP" "$body" <<< "$result")"
  local failed
  failed="$(jq -r '.failed_rules[]' <<< "$result")"
  [ -z "$failed" ] || { while IFS= read -r line; do error "$line"; done <<< "$failed"; return 1; }
}

if [ "${1:-}" = setup ]; then
  setup
  exit
fi
state=${STATE_DIR:?STATE_DIR is not set}
export MALM_HOME=$state/home
[ ! -d "$state/cli" ] || PATH="$state/cli/node_modules/.bin:$PATH"
# shellcheck source-path=SCRIPTDIR source=wait.sh
. "$here/wait.sh"
case "${1:-}" in
  install) install_cli ;;
  run) start ;;
  cancel) cancel_run ;;
  report) report ;;
  *) echo 'usage: run.sh setup | install | run | cancel | report' >&2; exit 2 ;;
esac
