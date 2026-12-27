#!/usr/bin/env bash
# Self-check for docs-impact.sh in a scratch repo. Run: .github/scripts/test-docs-impact.sh
set -euo pipefail
script=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd -P)/docs-impact.sh
real=$(git -C "$(dirname -- "$script")" rev-parse --show-toplevel)
repo=$(mktemp -d)
trap 'rm -rf "$repo"' EXIT
cd "$repo"
git init -q -b main
git config user.email t@example.com
git config user.name t
echo a > README.md
git add -A && git commit -qm base
base=$(git rev-parse HEAD)
git update-ref refs/remotes/origin/main "$base"

edit() { for f in "$@"; do mkdir -p "$(dirname "$f")"; echo "$RANDOM" >> "$f"; done; }
change() { # MESSAGE FILE...: commits the files on top of base
  local message=$1; shift
  git checkout -q "$base" && git clean -qfd
  edit "$@"
  git add -A && git commit -qm "$message"
}
run() { # MESSAGE FILE...: prints the exit code of the two-commit form
  change "$@"
  "$script" "$base" >/dev/null 2>&1 && echo 0 || echo $?
}
hook() { # COMMAND: prints the exit code of the hook for one Bash tool call, on the current state
  node -e 'console.log(JSON.stringify({ tool_name: "Bash", tool_input: { command: process.argv[1] } }))' "$1" |
    CLAUDE_PROJECT_DIR=$repo "$script" --claude-hook >/dev/null 2>&1 && echo 0 || echo $?
}
expect() { # name expected actual
  [ "$2" = "$3" ] || { printf 'FAIL %s: want %s got %s\n' "$1" "$2" "$3" >&2; exit 1; }
  printf 'ok: %s\n' "$1"
}
reason='No docs change needed: the guides do not describe this error text.'

for page in $("$script" --pages); do
  [ -e "$real/$page" ] || { echo "FAIL: docs-impact.sh names $page, which does not exist" >&2; exit 1; }
done
echo 'ok: every page the script names exists'

expect 'a CLI change alone fails' 1 "$(run x apps/cli/src/commands.ts)"
expect 'an eval.json schema change alone fails' 1 "$(run x packages/eval-contracts/src/config/eval-config.schema.ts)"
expect 'an error catalogue change alone fails' 1 "$(run x apps/evals/src/execution/errors.catalogue.ts)"
expect 'a sandbox provider change alone fails' 1 "$(run x apps/evals/src/execution/harbor/harbor-e2b-environment.py)"
expect 'a GitHub Action change alone fails' 1 "$(run x action/action.yml)"
expect 'a guide change passes' 0 "$(run x apps/cli/src/commands.ts docs/site/guides/run-an-eval.mdx)"
expect 'a Skill change passes' 0 "$(run x apps/cli/src/commands.ts apps/cli/skills/malm-run-eval/SKILL.md)"
expect 'a README change passes' 0 "$(run x action/action.yml README.md)"
expect 'a generated page alone fails' 1 "$(run x apps/cli/src/commands.ts docs/site/reference/cli.mdx docs/site/schemas/eval/v1.json)"
expect 'the changelog alone fails' 1 "$(run x apps/cli/src/commands.ts docs/site/project/changelog.mdx)"
expect 'a reason in the commit message passes' 0 "$(run "fix: x

$reason" apps/cli/src/commands.ts)"
expect 'a one-word reason fails' 1 "$(run 'fix: x

No docs change needed: none' apps/cli/src/commands.ts)"
expect 'tests alone pass' 0 "$(run x apps/cli/src/commands.test.ts apps/evals/src/execution/harbor/tests/test_e2b.py)"
expect 'other code passes' 0 "$(run x apps/api/src/evals/results/render.ts apps/web/src/main.tsx package.json)"
expect 'a release pull request passes' 0 "$(run x package.json apps/cli/package.json .release-please-manifest.json plugins/malm/plugin.json apps/cli/.claude-plugin/plugin.json docs/site/project/changelog.mdx)"
expect 'a dependency pull request passes' 0 "$(run x package.json pnpm-lock.yaml apps/api/package.json THIRD_PARTY_LICENSES.md)"
expect 'docs alone pass' 0 "$(run x docs/site/faq.mdx)"

change x apps/cli/src/api-client/sandboxes/commands.ts action/run.sh
out=$("$script" "$base" 2>&1 || true)
expect 'the failure names the code, the files and their pages' 5 "$(grep -c -E 'DOCS_IMPACT_UNREVIEWED|^  (apps/cli/src/api-client/sandboxes/commands\.ts|action/run\.sh|docs/site/reference/sandboxes\.mdx|docs/site/guides/github-action\.mdx)$' <<<"$out")"
expect 'it names no page of an untouched surface' 0 "$(grep -c 'local-server.mdx' <<<"$out" || true)"
expect 'a reason in DOCS_IMPACT_REASON passes' 0 "$(DOCS_IMPACT_REASON=$reason "$script" "$base" >/dev/null 2>&1 && echo 0 || echo $?)"
expect 'an unreadable base fails' 1 "$("$script" 0000000000000000000000000000000000000000 >/dev/null 2>&1 && echo 0 || echo $?)"

# The hook, with one CLI change committed on the branch.
change x apps/cli/src/commands.ts
expect 'hook: another command passes' 0 "$(hook 'git status')"
expect 'hook: a command that only mentions git commit passes' 0 "$(hook 'echo "run git commit later"')"
expect 'hook: gh pr create without a reason blocks' 2 "$(hook 'gh pr create --draft --title x --body "## What changed"')"
expect 'hook: a reason in --body passes' 0 "$(hook "git push && gh pr create --title x --body '$reason'")"
echo "$reason" > "$repo/../body-$$.md"
expect 'hook: a reason in --body-file passes' 0 "$(hook "gh pr create --title x --body-file $repo/../body-$$.md")"
rm -f "$repo/../body-$$.md"
expect 'hook: a later commit without docs blocks' 2 "$(hook 'git commit -m "test: more"')"
expect 'hook: a reason in the commit message passes' 0 "$(hook "git commit -m 'fix: x' -m '$reason'")"
edit docs/site/guides/run-an-eval.mdx
expect 'hook: a commit that adds a guide passes' 0 "$(hook 'git add -A && git commit -m "docs: x"')"
expect 'hook: an uncommitted guide does not pass a pull request' 2 "$(hook 'gh pr create --title x --body y')"

# The hook, with nothing committed yet.
git checkout -q "$base" && git clean -qfd
edit apps/cli/src/commands.ts
expect 'hook: a first commit of a CLI change blocks' 2 "$(hook 'git add -A && git commit -m "feat: x"')"
git checkout -q "$base" && git clean -qfd
edit docs/site/faq.mdx
expect 'hook: a docs-only commit passes' 0 "$(hook 'git commit -am "docs: x"')"
change "fix: x

$reason" apps/cli/src/commands.ts
expect 'hook: a reason in an earlier commit passes a pull request' 0 "$(hook 'gh pr create --title x --body y')"
git update-ref -d refs/remotes/origin/main
change x apps/cli/src/commands.ts
expect 'hook: no origin/main passes' 0 "$(hook 'gh pr create --title x --body y')"
