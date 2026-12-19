# Saved actions and recovery

Read this when a submission response is uncertain, a setup is pending, or you need to grade again, rerun, review, render or list history. Run these yourself; each prints what it costs. A failure or an earlier run alone is not a reason to retry.

## Uncertain setup

An uncertain setup leaves a `.malm/<config>.lock.pending` file beside the configuration. Repeat exactly the same configuration and inputs with `malm eval setup --resume`. If creation lost its response, find the existing definition with `malm eval list` and add `--evaluation <id>`; never create a replacement automatically. Never edit or delete the lock or pending files, and do not resume after a `SETUP_CONFLICT`. Errors name the failed stage and field; follow `next_action.argv` in its `cwd`, keeping the same origin and organization.

## Uncertain run

`eval execute`, `grade`, `rerun`, `review` and `render` save a private receipt (`receipt_path` in the result). After an uncertain response resume the same receipt, for example `malm eval execute --evaluation <id> --resume <receipt.json>`; never create a replacement request or edit a receipt. A receipt of one action cannot submit another. Watch the returned request ID: a watch refuses a different current request (`action_changed`, exit 3). Unknown means uncertain, not failed. Queued work may wait for the organization's trial limit or the sandbox cap: do not raise limits or submit replacements to get around that. Never substitute SSH, direct database or bucket access for a missing command.

## Saved actions

```sh
malm --json execution <grade|rerun|review> --evaluation <id> --execution <id> [--trial <trial-id>] --dry-run
malm --json execution <grade|rerun|review> --evaluation <id> --execution <id> [--trial <trial-id>]
malm --json execution render --evaluation <id> --execution <id> --dry-run
```

- `grade` repeats deterministic grading of saved evidence; `review` reviews unresolved expectations (`--baseline <sha256>` only there); `render` regenerates only the report. None reruns tasks, and each new report starts an analysis that calls a model.
- `rerun` starts new task attempts and may spend model or API credits or repeat external effects. Read why a trial failed before rerunning it. Repeat `--trial` to select more; omitting it selects all saved trials.
- Preview with `--dry-run` writes nothing. Follow the request ID with watch.

## Observe and cancel

```sh
malm --json execution list --evaluation <evaluation-id> --limit 25
malm --json execution trials <execution-id> --limit 25
malm --json execution attempts --evaluation <evaluation-id> --execution <execution-id> --trial <trial-id> --limit 25
malm --json execution show <execution-id> --watch --request <request-id>
malm --json execution cancel <execution-id>
```

`execution list` returns newest first; `trials` and `attempts` page in ascending order. Repeat with `--cursor <next_cursor>` until it is null. Ctrl-C ends watching and does not cancel work. Cancel only when asked: it also stops a queued or running analysis, and `stopping` and `cancelled` are not proof that processes stopped.

## Results and evidence

```sh
malm --json execution results <execution-id> --check
malm --json execution download --evaluation <evaluation-id> --execution <execution-id> --output <new-private-directory>
malm --json execution download --evaluation <evaluation-id> --execution <execution-id> --trial <trial-id> --attempt <number> --output <new-private-directory>
malm --json execution grades --evaluation <evaluation-id> --execution <execution-id> --trial <trial-id> --attempt <number>
```

`--check` returns 0 for passed required grades, 2 for failed checks and 3 for failed, cancelled or incomplete work. Download verifies file sizes and hashes without opening the files; the output directory must be new. Keep `.malm-download.json`: only `complete: true` identifies a verified bundle. To fetch one finalized historical attempt, choose it with `execution attempts`, then pass `--trial` and `--attempt` together. `execution grades` lists one attempt's grading history; a request status or grade ID is not a verdict.
