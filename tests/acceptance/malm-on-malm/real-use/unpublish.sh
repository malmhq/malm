#!/usr/bin/env bash
# share-run starts from private runs, or a run an earlier trial published needs no publish.
set -euo pipefail
malm --json execution list --limit 100 |
  node -e 'for (const run of JSON.parse(require("fs").readFileSync(0, "utf8").trim().split("\n").at(-1)).data.items) if (run.visibility === "public") console.log(run.id)' |
  while read -r id; do malm execution unpublish "$id" </dev/null; done
# These calls are not the agent's, so the CLI recorder must not count them.
rm -rf /logs/agent/cli-invocations/*
