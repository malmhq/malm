#!/usr/bin/env bash
# Prints backend=true|false and web=true|false for $GITHUB_OUTPUT. On a pull request:
# backend is false unless a file outside docs (docs/site/**, *.md) and apps/web/** changes;
# web is true when apps/web/** or what it depends on (apps/api/**, packages/contracts/**, the model label, tests/web/**, tests/support/**,
# the OpenAPI spec) changes; shared files (root config, lockfile, workflows, scripts) set both.
# Usage: select-code-changes.sh EVENT BASE HEAD
set -uo pipefail
event=${1:-} base=${2:-} head=${3:-}
all() { printf 'backend=true\nweb=true\n'; exit 0; }
[ "$event" = pull_request ] || all
# Fail open: an unreadable or empty diff runs everything.
files=$(git diff --name-only --no-renames "$base...$head") || all
[ -n "$files" ] || all
shared='^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|\.alint.*|\.prettier.*|lint/|oxlint\.config.*|knip\.json|dependency-cruiser\.config\.json|tsconfig\.base\.json|vitest\..*|\.nvmrc|\.github/(workflows|scripts)/)'
grep -q -E "$shared" <<<"$files" && all
web=false backend=false
grep -q -E '^(apps/web/|apps/api/|packages/contracts/|packages/eval-contracts/src/platform/model/label\.ts$|tests/web/|tests/support/|docs/site/reference/openapi\.json$)' <<<"$(grep -v -E '\.md$' <<<"$files")" && web=true
grep -v -E '^docs/site/|\.md$|^apps/web/' <<<"$files" | grep -q . && backend=true
printf 'backend=%s\nweb=%s\n' "$backend" "$web"
