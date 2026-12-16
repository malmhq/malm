# Shared sandbox suite

One command runs the same checks against a chosen sandbox. Local Docker, E2B and
SlashInfra are the sandboxes it drives: Harbor starts Docker's trial containers in the
daemon on this machine, and the hosted sandboxes are listed, probed and waited out
through the provider's own API. Malm offers no other sandbox. It is a manual, local suite: it spends
model tokens, starts the Compose server and must never run in CI.

## What it checks

- **Passing trial.** The canary `claude-cli-npm` eval run to completion;
  `execution results --check` must exit `0`.
- **Analysis.** Malm's own analysis of the passing-trial execution must reach
  `completed`. The canary has no unresolved expectation, so `execution review`
  has nothing to review there.
- **Review.** The suite adds one expectation to its copy of the passing canary
  (the answer reports the version `1.2.3`), so the reviewer runs inside the
  sandbox. The newest grade in the download must hold exactly one review, graded
  `passed` (`reviews[].grade`). A trial's first grade keeps it `pending` until
  the reviewer finishes and writes a newer grade.
- **Failing trial.** The canary `claude-fail-call-limit`; `--check` must exit
  `2`, not `3`.
- **MCP trial.** The canary `claude-mcp-stdio-npm`; `--check` must exit `0`.
- **Cancel mid-trial.** `claude-cli-npm` again, cancelled once its execution is
  running; the settled status must be `cancelled`.
- **Controller stopped mid-trial.** `claude-cli-npm` again; once its first
  sandbox exists the controller container is killed and started. The
  interrupted attempt is discarded and the trial reruns once: the execution
  completes after exactly two attempts. Real-trial only, on this machine.
- **Model key.** Every process environment in the trial sandbox is hashed in
  place. Only a SHA-256 digest of the key enters the sandbox, and the check
  reads back one word. Local Docker has no model proxy, so the expected answer
  is `present`: the key Malm holds for the trial is delivered into the container
  and the check proves the delivery. The E2B and SlashInfra proxies add the key to model calls, so
  the expected answer there is `absent`.
- **Evidence complete.** `execution download` must write a complete controller
  receipt for the trial, its inventory must include the trial record, the
  grade, the recovery envelope and the public trace, and every listed file
  must be on disk at its recorded size.
- **Nothing left running.** No trial, reviewer or child container carrying
  Malm's `com.malm.evaluation-run` label may remain, and no E2B sandbox or
  SlashInfra VM carrying the execution's `malm.io/execution` label may still
  exist. On SlashInfra no VM labelled `harbor_build` may remain either.

The model-key expectation is per sandbox, never a constant in the check. A
sandbox that cannot hide the key is checked for delivery instead; a hosted
provider is checked for absence by hashing every process environment inside its
own sandbox.

## Keys

The suite reads only these names, from the environment first and the repo `.env`
second. It maps them in the command and never prints, logs or writes a value:

| Name                    | Used for                                                                                         |
| ----------------------- | ------------------------------------------------------------------------------------------------ |
| `ANTHROPIC_API_KEY_DUC` | The model. Mapped to `ANTHROPIC_API_KEY` for `malm secrets add anthropic --use model --from-env` only. |
| `E2B_API_KEY`           | The `e2b` provider: stored as the `e2b` sandbox secret, and used by the sandbox probe.             |
| `SLASH_INFRA_API_KEY`   | The `slashinfra` provider: stored as the `slashinfra` sandbox secret (the module reads it as `SI_API_KEY`), and used to list and probe VMs. |

The evals declare their model key under `env`; the controller delivers it to the
trial on local Docker.

## Run it

Requires Docker with 6 GiB free, Node 22.18 or later, and the model key above.
`pnpm suite:sandbox` uses `apps/cli/dist/index.js` from this checkout when it
exists, and `malm` on `PATH` otherwise; set `MALM_BIN` to choose another binary.

```sh
pnpm build
pnpm suite:sandbox --sandbox docker
pnpm suite:sandbox --sandbox e2b
pnpm suite:sandbox --sandbox slashinfra
```

A Docker run takes an estimated 15–30 minutes and roughly $0.25–$0.50 of
`claude-sonnet-5-5` tokens. An E2B or SlashInfra run builds its one template (SlashInfra: snapshot) on the first run
(a few minutes) and reuses it afterwards, then adds the sandboxes' own start and
stop time. The estimates come from the canary evals' size and the model's
published token prices; they are not measured runs.

Print the plan first. It starts nothing, spends nothing and does not require a
key:

```sh
pnpm suite:sandbox --sandbox docker --plan
```

| Flag        | Meaning                                                                    |
| ----------- | -------------------------------------------------------------------------- |
| `--sandbox` | Required. `docker`, `e2b` or `slashinfra`; any other name is refused.                      |
| `--plan`    | Show the sandbox, the keys it will read and every check, then exit.        |
| `--timeout` | Bound each execution watch in seconds. Default `1800`.                     |
| `--output`  | Put the run's evidence and logs in a new directory under this path.        |
| `--help`    | Print usage.                                                               |

The suite starts its own local server with a temporary `MALM_HOME` and its own Compose project (`malm-suite-<random>`), so it never touches another local Malm server, adds the
Anthropic provider, chooses the sandbox with `malm sandboxes use`, runs the
checks with a progress line each, then runs `malm server down` and removes the
temporary home. It prints the run directory holding the evidence, the command
logs and the table, plus the next step. Exit codes: `0` every check passed, `1` a
check failed, `2` usage, an unsupported sandbox or a missing key. Plan mode is
exempt from the missing-key check.

## Fake model (no key)

`fake-model.ts` is a small Anthropic `/v1/messages` server (streaming and plain)
that scripts Claude Code from the canary prompts: `claude-cli-npm` runs
`semver 1.2.3` once and passes, `claude-fail-call-limit` runs three commands and
breaks its one-call limit, `claude-mcp-stdio-npm` records one thought on its MCP server and writes `answer.txt`. The in-sandbox black-box evals script their own agent from the prompt: `fake-run: `<command>`` runs one shell command and `fake-mcp: <tool> <json>` calls one MCP tool first. It is not wired into `pnpm suite:sandbox`; `pnpm test:black-box` starts it (see `tests/black-box`).

Start it, then export the model origin before `malm server up`. The controller
accepts `CONTROLLER_LOCAL_MODEL_URL` (set from `MALM_LOCAL_MODEL_URL`) only on a
local install; a plain `http` origin without a path. It sends the stored model key to that address, so use it only for the fake.

```sh
node tests/acceptance/sandbox-suite/fake-model.ts 8787 &
export MALM_LOCAL_MODEL_URL=http://<private-ipv4-of-this-host>:8787
malm server up
```

Add any placeholder as the model key (the fake never checks it), then run the
evals as usual. Use a private IPv4 address that containers can reach, not a name:
the analyst's reviewer rejects `host.docker.internal`. On Linux that is the default bridge
gateway (`docker network inspect bridge`); on macOS, an address of this host a container can reach.
`tests/black-box` picks it as `support/stack.ts` does.
