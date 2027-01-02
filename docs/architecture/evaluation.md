# Evaluation

Malm measures how well agents use an interface (a CLI, an MCP server or a
plugin) to complete realistic scenarios. This page follows one evaluation
through the code.

## `eval.json`

The schema lives in `packages/eval-contracts/src/config/` (`eval-config.schema.ts`
and its neighbours).

| Field | Meaning |
| --- | --- |
| `interface` | `cli`, `mcp-stdio`, `mcp-http` or `plugin`. |
| `source` | What to install: npm, PyPI, Go, Cargo, local, package, download, git repository or marketplace. `mcp-http` has none. |
| `setup` | Optional shell commands that install or configure the interface inside every trial, after Malm installs `source` and before the agent starts. |
| `agents` | `trials[]`: `harness` `claude`, `codex` or `opencode`, a `model` as `lab/model`, a `host` (the lab unless set) and `auth` (`api-key`, `claude-plan`, `chatgpt-plan` or `opencode-go-plan`). Each harness, model and host appears once. Optional `reviewer` and `analyst` override who reviews and analyses. |
| `scenarios[]` | `id`, `prompt`, optional `preparation`, and at least one requirement or expectation. |
| `requirements[]` | Deterministic rules on what the agent did: `cli`, `mcp`, `tool`, `file`, `call-limit`, `sequence`. |
| `expectations[]` | `{ id, text }` statements an AI review decides after the trial. |
| `env` | Values from the caller's environment or from a [secret](customer-secrets.md). |
| `settings` | `repetitions` and `concurrency` (default 1). |

Malm assigns the `evaluation_id` and keeps it in `.malm/eval.lock.json`, not in
`eval.json`.

One **execution** runs every scenario × agent × repetition as a **trial**. A
retry of a trial is a new **attempt** with the same trial ID.

## Lifecycle

1. **Submit.** `malm eval execute` uploads the inputs and calls the API, which
   stores a queued execution. See [API](api.md).
2. **Claim.** The controller (`apps/api/src/evals/executions/controller/main.ts`)
   polls Postgres and claims work through
   `apps/api/src/evals/executions/controller/`.
3. **Prepare.** `controller/preparation/` records an install plan from the
   source kind and the `setup` commands and hashes its script. Before any trial,
   preparation runs that script once in a sandbox-like container and refuses a
   failed install with `PREPARATION_INSTALL_FAILED` and its log. Nothing builds
   an image per eval. On SlashInfra an install that can read no trial secret is
   kept in a snapshot and reused.
4. **Run trials.** `controller/runtime/` runs one attempt per Harbor job in its
   own container (`apps/evals/src/execution/provider/main.ts`), after recording the
   sandbox name and intent. Harbor starts the sandbox from the shared runtime
   image; the agent's setup runs the install script as root, then the agent
   adapter (`apps/evals/src/agents/`) runs the agent on the scenario. Proxies
   record every CLI and MCP call. A failed install is a setup failure for that
   trial, never a failed grade.
5. **Capture.** `controller/capture/` saves one immutable copy of the evidence
   to object storage and records it in `attempts`.
6. **Grade.** `apps/evals/src/grading/grade-trial.ts` applies each requirement.
   A verdict is `pass`, `fail`, `ungradable` or `error`.
7. **Review.** `controller/reviews.ts` schedules a reviewer
   (`controller/reviewers/`, `apps/evals/src/review/`), the trial's own agent
   with its model and credential unless `agents.reviewer` names another, that decides each
   expectation from the evidence. The controller runs the judge as a child of
   its own container. On local Docker it starts the reviewer in a hardened
   container on the Docker daemon it mounts; on a hosted provider it runs in a sandbox of that provider through Harbor; a
   proxy adds an API key (E2B, SlashInfra), any other provider has the key delivered into the sandbox, and a plan
   login is uploaded into the sandbox. A review starts once its trial is released
   and does not take a `concurrency` slot: each execution has as many review slots
   of its own as its `concurrency`, at most 8, and analyses take neither kind.
   Trials go first, on every provider: no review starts while one of the
   organization's trials has gone 30 seconds without a sandbox, whether the
   provider is full or only slow. A review a full provider refuses is queued
   again, without counting an attempt, until an hour after its first refusal (a
   restarted controller starts that hour again); then the next try waits inside
   the provider, and a refusal is saved as the review's error. One pass looks at
   32 executions; when none of their reviews can start, the next pass looks at
   the 32 after them, so held reviews do not hide others.
8. **Report.** `controller/report/` renders the report from stored results
   (`apps/evals/src/results/`); it never runs trial code or calls a model.
9. **Analysis.** Committing a report queues one analysis, by `agents.analyst`
   or else the chosen trial agent, that asks a model for a report-level summary (`apps/api/src/evals/analysis/`).
   A later report from a rerun, grade or render replaces it, and cancelling the
   execution stops it. The analyst follows the same rule as a review: a
   controller-local child that uses a container on the controller's Docker
   daemon, or the provider sandbox when a hosted provider is selected.

## Saved actions

`malm execution grade|review|rerun` act on a finished execution
(`controller/saved/`). Grade and review reuse the captured evidence and never
re-run the agent. Rerun runs only the selected trials, as new attempts.

## Models

The model is set in the agent's configuration in `eval.json`. Model calls
go straight from the sandbox to the model provider: on a provider,
the provider's proxy adds the organization's `model` secret named after the
agent's `host`; on local Docker and any provider without a proxy the controller delivers the key into the sandbox. Reports show each
run's own token counts and cost.

The controller prices a trial when it captures it, from
`https://models.dev/api.json`, held in memory for a few minutes; no price is
stored beyond the one saved on the trial. `facts/prices.ts` is the fallback for
a failed download or an unlisted model, and always prices DeepSeek, whose list
rate is off-peak. A self-hosted controller that blocks the request falls back.

## Recovery

`controller/recovery.ts` stops the sandbox an attempt recorded and requeues the
attempt from the start; nothing resumes. An attempt that never launched
is released; a start that fails three times, or with an unrecoverable code, ends
with its cause. `controller/release.ts` pins the sealed runtime, so an upgrade
never changes the code behind existing evidence.

## Where data lands

Postgres holds evaluations, executions, attempts, trial actions (grades,
reviews, reports) and analyses. Object storage holds inputs, evidence, reports
and analysis files. See [Database](database.md) and [Storage](storage.md).

## Extending

- **Agent**: follow the checklist in `apps/evals/src/agents/README.md`.
- **Interface kind**: add it to `evalInterfaceSchema` and the rules in
  `eval-config-issues.schema.ts`, add readiness checks in
  `apps/evals/src/preparation/interfaces/`, then capture and grading support.
- **Requirement kind**: add it to `evalRequirementSchema`, then a grader under
  `apps/evals/src/grading/` wired into `grade-trial.ts`.
