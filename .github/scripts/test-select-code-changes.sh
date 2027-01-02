#!/usr/bin/env bash
# Self-check for select-code-changes.sh in a scratch repo. Run: .github/scripts/test-select-code-changes.sh
set -euo pipefail
script=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd -P)/select-code-changes.sh
repo=$(mktemp -d)
trap 'rm -rf "$repo"' EXIT
cd "$repo"
git init -q -b main
git config user.email t@example.com
git config user.name t
mkdir -p docs/site apps/cli docs/architecture
echo a > README.md
echo a > apps/cli/index.ts
git add -A && git commit -qm base
base=$(git rev-parse HEAD)

# change_and_select EVENT FILE...: commits the files on top of base, prints the selection.
change_and_select() {
  local event=$1; shift
  git checkout -q "$base"
  for f in "$@"; do mkdir -p "$(dirname "$f")"; echo "$RANDOM" >> "$f"; done
  git add -A && git commit -qm change
  "$script" "$event" "$base" HEAD | paste -sd " " -
}
expect() { # name expected actual
  [ "$2" = "$3" ] || { printf 'FAIL %s: want %s got %s\n' "$1" "$2" "$3" >&2; exit 1; }
  printf 'ok: %s\n' "$1"
}
B='backend=true web=true'
expect 'docs/site only' 'backend=false web=false' "$(change_and_select pull_request docs/site/a.mdx docs/site/b/c.png)"
expect 'markdown anywhere' 'backend=false web=false' "$(change_and_select pull_request README.md apps/cli/NOTES.md apps/web/NOTES.md)"
expect 'backend only' 'backend=true web=false' "$(change_and_select pull_request apps/cli/index.ts)"
expect 'web only' 'backend=false web=true' "$(change_and_select pull_request apps/web/src/main.tsx)"
expect 'web and docs' 'backend=false web=true' "$(change_and_select pull_request apps/web/src/main.tsx docs/site/a.mdx)"
expect 'api is a web dependency' 'backend=true web=true' "$(change_and_select pull_request apps/api/src/a.ts)"
expect 'contracts is a web dependency' 'backend=true web=true' "$(change_and_select pull_request packages/contracts/a.ts)"
expect 'eval-contracts is a web dependency' 'backend=true web=true' "$(change_and_select pull_request packages/eval-contracts/src/config/a.ts)"
expect 'openapi spec is a web dependency' 'backend=false web=true' "$(change_and_select pull_request docs/site/reference/openapi.json)"
expect 'web tests are web' 'backend=true web=true' "$(change_and_select pull_request tests/web/x.ts)"
expect 'test support is shared' 'backend=true web=true' "$(change_and_select pull_request tests/support/x.ts)"
expect 'web and backend' 'backend=true web=true' "$(change_and_select pull_request apps/web/src/main.tsx apps/cli/index.ts)"
expect 'mixed docs and code' 'backend=true web=false' "$(change_and_select pull_request docs/site/a.mdx apps/cli/index.ts)"
expect 'non-site docs file' 'backend=true web=false' "$(change_and_select pull_request docs/architecture/diagram.png)"
for shared in package.json pnpm-lock.yaml pnpm-workspace.yaml oxlint.config.ts lint/rules/x.ts .prettierrc.json .github/workflows/web.yml .github/scripts/x.sh; do
  expect "shared $shared" 'backend=true web=true' "$(change_and_select pull_request "$shared")"
done
expect 'push runs all' 'backend=true web=true' "$(change_and_select push README.md)"
expect 'schedule runs all' 'backend=true web=true' "$(change_and_select schedule README.md)"
expect 'empty diff fails open' "$B" "$(git checkout -q "$base" && "$script" pull_request "$base" HEAD | paste -sd " " -)"
expect 'bad ref fails open' "$B" "$("$script" pull_request deadbeef HEAD 2>/dev/null | paste -sd " " -)"
git checkout -q "$base"
mkdir -p docs/site
git mv apps/cli/index.ts docs/site/index.md
git commit -qm rename
expect 'code renamed into docs' 'backend=true web=false' "$("$script" pull_request "$base" HEAD | paste -sd " " -)"
