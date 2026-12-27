#!/usr/bin/env bash
# Says whether a change touches what a user sees without touching the docs a person writes,
# and names the pages to read. The Docs impact workflow runs it on every pull request, and the
# Claude Code hook in .claude/settings.json runs it before `git commit` and `gh pr create`.
#
#   .github/scripts/docs-impact.sh BASE [HEAD]   compare two commits (HEAD defaults to HEAD)
#   .github/scripts/docs-impact.sh --claude-hook PreToolUse hook; reads the tool call on stdin
#
# A reason is the line "No docs change needed: <why>" in a commit message of the change, in the
# pull request description, or in DOCS_IMPACT_REASON (the workflow puts the description there).
# Exit 0: nothing to do. Exit 1: DOCS_IMPACT_UNREVIEWED (exit 2 in hook mode, which blocks the call).
set -uo pipefail

# What a user sees, and the pages that describe it. One row: pattern, a tab, the pages.
surfaces() {
  cat <<'TABLE'
^apps/cli/src/server/	docs/site/guides/local-server.mdx docs/site/self-host/shared-server.mdx docs/site/self-host/observability.mdx apps/cli/skills/malm-get-started/references/server-and-sign-in.md
^apps/cli/src/api-client/evals/	docs/site/guides/set-up-an-eval.mdx docs/site/guides/run-an-eval.mdx docs/site/guides/results-and-insights.mdx docs/site/guides/check-a-release-candidate.mdx apps/cli/skills/malm-run-eval/SKILL.md
^apps/cli/src/api-client/sandboxes/	docs/site/reference/sandboxes.mdx apps/cli/skills/malm-run-eval/references/model-access-and-sandboxes.md
^apps/cli/src/(api-client/secrets/|claude-plan/|chatgpt-plan/|opencode-go-plan/)	docs/site/reference/secrets.mdx docs/site/guides/run-an-eval.mdx apps/cli/skills/malm-run-eval/references/model-access-and-sandboxes.md
^apps/cli/src/	docs/site/getting-started.mdx docs/site/reference/troubleshooting.mdx README.md apps/cli/README.md apps/cli/skills/malm-get-started/SKILL.md
^packages/eval-contracts/src/config/	docs/site/guides/set-up-an-eval.mdx docs/site/guides/write-scenarios.mdx docs/site/getting-started.mdx apps/cli/skills/malm-run-eval/SKILL.md
^(packages/contracts/src/platform/api-error-codes|apps/evals/src/.*errors\.catalogue\.ts$)	docs/site/reference/troubleshooting.mdx
^(packages/contracts/src/(sandbox-profiles\.ts|sandboxes\.schema\.ts)$|apps/api/src/sandboxes/|apps/evals/src/execution/harbor/)	docs/site/reference/sandboxes.mdx docs/site/guides/malm-cloud.mdx apps/cli/skills/malm-run-eval/references/model-access-and-sandboxes.md
^apps/api/src/evals/executions/admission\.ts$	docs/site/guides/set-up-an-eval.mdx docs/site/guides/run-an-eval.mdx docs/site/reference/sandboxes.mdx
^action/	docs/site/guides/github-action.mdx docs/site/guides/check-a-release-candidate.mdx
TABLE
}
tests='(\.test\.[a-z]+$|\.fixture\.ts$|\.browser\.ts$|(^|/)tests?/|(^|/)test_[^/]*\.py$)'
# What a user reads and a person writes.
docs='^(docs/site/|README\.md$|apps/cli/README\.md$|apps/cli/skills/)'
# `pnpm docs:reference` and Release Please write these, and a test keeps them current, so they
# do not show that anyone read the guides.
generated='^docs/site/(reference/(cli|eval-json|error-codes)\.mdx$|reference/sandbox-providers/|reference/openapi\.json$|schemas/|project/changelog\.mdx$)'
reason='no docs change needed:[[:space:]]*[^[:space:]].{14,}'

if [ "${1:-}" = --pages ]; then # every page the table names, for the self-check
  surfaces | cut -f2 | tr ' ' '\n' | sort -u
  exit
fi

check() { # reads the changed files on stdin and the reasons in $1
  local files touched pages pattern named
  files=$(cat)
  touched=$(grep -E "$(surfaces | cut -f1 | paste -sd '|' -)" <<<"$files" | grep -v -E "$tests")
  [ -n "$touched" ] || return 0
  grep -E "$docs" <<<"$files" | grep -q -v -E "$generated" && return 0
  grep -q -i -E "$reason" <<<"$1" && return 0
  # Each file takes the pages of the first row it matches.
  pages=$(while read -r file; do
    while IFS=$'\t' read -r pattern named; do
      if grep -q -E "$pattern" <<<"$file"; then tr ' ' '\n' <<<"$named"; break; fi
    done < <(surfaces)
  done <<<"$touched" | sort -u)
  cat >&2 <<MESSAGE
error: DOCS_IMPACT_UNREVIEWED: this change touches what a user sees, and no hand-written docs.
Changed:
$(sed 's/^/  /' <<<"$touched")
Read these pages and fix every sentence the change makes wrong:
$(sed 's/^/  /' <<<"$pages")
Also search docs/site and apps/cli/skills for each command, flag, field, error code and limit
you changed. Generated pages (pnpm docs:reference) do not count as a docs change.
If the docs are still right, say so where a reviewer sees it: add the line
"No docs change needed: <reason, naming the pages you read>" to the commit message or to the
pull request description.
MESSAGE
  return 1
}

if [ "${1:-}" != --claude-hook ]; then
  [ "$#" -ge 1 ] || { echo 'Usage: docs-impact.sh BASE [HEAD] | --claude-hook | --pages' >&2; exit 1; }
  files=$(git diff --name-only --no-renames "$1...${2:-HEAD}") || {
    echo "error: DOCS_IMPACT_DIFF_UNREADABLE: cannot compare $1 and ${2:-HEAD}. Fetch both commits, then run again." >&2
    exit 1
  }
  check "${DOCS_IMPACT_REASON:-}
$(git log --format=%B "$1..${2:-HEAD}")" <<<"$files"
  exit
fi

input=$(cat)
case "$input" in *'git commit'* | *'gh pr create'*) ;; *) exit 0 ;; esac
# The message or description is in the command, or in the file -F or --body-file names.
written=$(node -e '
  const { readFileSync } = require("node:fs");
  const command = JSON.parse(readFileSync(0, "utf8")).tool_input?.command ?? "";
  // Only where a command starts, so text that mentions one is left alone.
  const commit = /(?:^|[;&|(\n])\s*git\b[^|;&\n]*?\scommit\b/.test(command);
  if (!commit && !/(?:^|[;&|(\n])\s*gh\s+pr\s+create\b/.test(command)) process.exit(3);
  const file = /(?:--body-file|--file|-F)[ =]+("[^"]+"|\x27[^\x27]+\x27|\S+)/.exec(command)?.[1].replace(/^["\x27]|["\x27]$/g, "");
  let text = "";
  try { if (file) text = readFileSync(file, "utf8"); } catch {}
  process.stdout.write((commit ? "commit\n" : "pr\n") + command + "\n" + text);
' <<<"$input") || exit 0
cd "${CLAUDE_PROJECT_DIR:-.}" || exit 0
# No origin/main to compare with: nothing to decide here.
base=$(git merge-base origin/main HEAD 2>/dev/null) || exit 0
files=$(git diff --name-only --no-renames "$base" HEAD)
if [ "$(head -n 1 <<<"$written")" = commit ]; then
  # The commit may stage its own files (`git add -A && git commit`, `git commit -a`), so count the work tree too.
  files="$files
$(git diff --name-only --no-renames "$base")
$(git ls-files --others --exclude-standard)"
fi
check "$written
$(git log --format=%B "$base..HEAD")" <<<"$files" || exit 2
