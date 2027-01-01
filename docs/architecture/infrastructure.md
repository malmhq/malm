# Infrastructure

Malm runs as one Docker Compose project, and `malm server up` is the only way
to run it. Malm Cloud runs this same code; its hosts and deploy pipeline live in
a private repo. Nothing here depends on where that repo hosts it.

## Hosting the web app separately

`pnpm --filter @malm/web... build` makes plain files in `apps/web/dist` that any
static host can serve, with unknown paths answered by `index.html`. Set
`VITE_API_ADDRESS` in the build to the API's address, and `WEB_APP_ORIGIN` on the
API to the app's. Without `VITE_API_ADDRESS` the app calls the address it was
loaded from, which is what a self-hosted server needs: it serves its own copy.

## Feature flags

A flag hides or shows something without a deploy. The API asks a flag service and
tells the web app, so no flag token reaches a browser. It uses the OpenFeature SDK,
so flags can later depend on the user or organization. Any service that speaks
[OFREP](https://openfeature.dev/specification/appendix-c) works: set
`OFREP_ENDPOINT` (the address before `/ofrep/v1`) and `OFREP_TOKEN` on the API.
An answer is kept for 30 seconds. If the service fails, the last answer stays, and
a flag that was never read is off.

Name a flag in lowercase words joined by hyphens, after what people get when it is
on: `billing-page`, not `hide-billing` or `billing-page-enabled`. Off is the safe
state. Remove a flag from the code once it is on for everyone for good.

The only flag is `billing-page`: the Billing page in Settings. It is read when
`BILLING_TAB` is `1`; without a flag service the page then always shows.

## Starting a Malm Cloud deployment

This repo only says that something changed. With the Actions variable
`DEPLOY_REPOSITORY` set, `deploy-web.yml` starts that repo's workflow of the same
name for each web pull request and each web change on `main`, and links the
preview on the pull request. `release.yml` starts its `deploy-cloud.yml` after
publishing. Forks of this repo have no such variable, so nothing runs there.

The API is released separately, so a web change that needs a new API field or
route merges after the API that has it is live. Previews call the production API.

## The Compose project

`infra/compose/compose.yaml` ships in the CLI package and is copied to
`~/.malm/server/compose/` on every `up`. It starts these services:

| Service | What it runs |
| --- | --- |
| `postgresql` | The product database, in a named volume |
| `object-store` | SeaweedFS, S3-compatible storage for inputs, evidence and reports |
| `migrate` | One-shot: applies the migrations, then exits |
| `database-roles` | One-shot: gives every role its login once migrations created it |
| `api` | The API and its `/health` listener |
| `report-publisher` | Renders and publishes reports |
| `controller-state` | One-shot: creates the controller's state root and coordinator id |
| `controller` | The execution controller, with Harbor beside it |

Every image is pinned by digest. Postgres and SeaweedFS keep their data in named
volumes, so `up` again keeps it. Source builds are for a checkout only: a release
install pulls the images.

### Images

- `apps/api/Dockerfile`: the API, report publisher and migrations.
- `apps/api/controller.Dockerfile`: the execution controller, with a static
  Docker CLI and the Compose plugin so it can start trial containers.
- `apps/evals/src/preparation/runtime/`: one runtime image, `malm-eval-runtime`,
  that every trial starts from. It carries the three agent CLIs, the language
  toolchains, the call recorder and the MCP readiness check.
  A released install on local Docker pulls the release's published copy from
  `ghcr.io/malmhq/malm-runtime`; a source install, changed files or a failed
  pull build it locally. Reviewer images work the same way.

## `malm server up`

Code: `apps/cli/src/server/compose/`. It needs Docker Desktop, OrbStack or
Colima with at least 6 GiB of memory.

1. Check Docker, the images and the port.
2. Write the values to `malm.env` (0600) and the secret encryption key to
   `secret-keys.json` (0600), keeping both on a later `up`.
3. Start the project with `docker compose up --detach`.
4. Wait for the API, create the first admin and save a CLI profile.

The controller mounts the Docker socket the CLI resolved and `MALM_HOME` at the
same absolute path, because the daemon resolves bind sources on its own host. It
needs no cluster: every attempt starts through Harbor.

Related commands: `malm server down|status|logs|reset`.

## Execution boundaries

Every sandbox is a Harbor environment. The organization's
[`sandbox_selections`](database.md) row picks `docker` (Harbor's local Docker
environment, and the default) or a hosted provider, and the controller has one
path for all of them.

- **Intent first.** The controller names the sandbox and records
  `launch-intent.json` before Harbor creates anything. The start hook reports
  `{kind, id, labels}`, which the controller records and grants once.
- **Local Docker.** Harbor starts the trial in its own container on the user's
  Docker daemon through the socket the controller mounts. The container runs the
  agent as an unprivileged user, keeps the pids, memory and CPU limits, and is
  removed when the trial ends. The root filesystem is writable so the install
  can run as root before the agent starts.
- **Provider.** Harbor creates the sandbox through the provider's own
  environment. The provider key comes from the organization's `sandbox` secret;
  the controller reads it, writes it root-only for the helper and keeps it out
  of records and evidence.
- **A crash.** Recovery finds the sandbox by its id or labels and adopts it, or
  removes it. Stops are only "stopped" once the provider or Docker confirms the
  kill; a short sandbox timeout is the backstop.
- **Evidence.** Harbor writes the evidence onto the controller's disk, and
  capture seals it there into object storage. It never passes through a sandbox.

### The model key

Model calls go straight from the sandbox to the model provider. On a provider
whose proxy can hold the key (`e2b`, `slashinfra`),
the controller stores the organization's `model` secret in the provider's own
secret store and the sandbox only names it, so the key never enters the sandbox.
Local Docker and every provider without a proxy get the key delivered into the
sandbox after a warning. The key is
redacted from evidence either way. A missing model secret fails the run with
`SANDBOX_MODEL_SECRET_MISSING`.

### Reviews and analysis

Reviews and analysis use the same controller path. The controller runs the
`controller-judge.js` / `controller-analysis.js` entries as children of its own
container, and the child runs the model work in a sandbox of the
selected provider, or in local Docker when that is the selection. A provider
with no header proxy gets the model key delivered into the sandbox, as a trial
does, after the same warning.

- **Docker** starts the reviewer or analyst in a hardened container on the
  controller's Docker daemon. This needs the daemon and `MALM_HOME` mounted at
  the same path, which the Compose controller has.
- **A provider** builds the reviewer sandbox from the pinned reviewer base and
  the same agent CLI, then starts it through Harbor, like a trial. The model key
  is pushed to the provider's secret store and the proxy adds it at the model
  host, so the sandbox only holds a placeholder. A plan login is uploaded into the
  sandbox instead, never proxied. A provider with no proxy gets the key delivered
  into the sandbox, and the controller touches the Docker daemon only for Docker.

On a provider, the reviews of one execution with the same reviewer share one
sandbox (`controller/reviewers/machine.ts`). The controller starts one helper
process for it, `execution/review/provider/execute.py --serve`, and each review's
child asks that helper over a private socket. An analysis has a sandbox of its own.

- The sandbox opens with the first review and closes 10 seconds after the last
  one. Once half its lifetime has passed it takes no new review, and the next
  review opens another one.
- It has 4096 MB and runs up to four reviews at once. If the provider's plan
  refuses that size, it has 2048 MB and runs two.
- Each review is a new reviewer process as a user without privileges, with its
  own folder and its own mount, process and IPC namespaces. It cannot see
  another review's evidence, login, output or processes. When it ends, all its
  processes are killed, then its folder is deleted. If a process survives, the
  sandbox takes no more reviews and closes.
- A provider whose sandboxes refuse namespaces runs one review at a time, and
  everything that review's user wrote or left running is removed before the next.
- Cancelling or requeueing one review ends only that review. If the sandbox
  dies, only the reviews it was running start again, in a new sandbox.
- A controller that stops closes its sandboxes. One that crashed finds them by
  label at its next start, before any work.

A saved action records a controller-local stop proof (`controller_local_child_v1`):
the child cannot outlive the controller's container, and a crashed review is
closed failed rather than replayed.

## Cancellation and recovery

`POST /v1/orgs/:orgId/executions/:id/cancel` records the request on the
execution; the controller reads it and stops that execution's work. After a
restart, `recoverControllerAttempt` (`controller/recovery.ts`) recovers only the
recorded sandbox and never restarts the agent's work. A trial's sandbox is
released only after its capture is verified and acknowledged in Postgres.

## Other folders

`infra/compose` holds the project, its init scripts and the database roles.
`infra/images` builds the runtime image bundle that a release ships.
