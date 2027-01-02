# Architecture

This folder explains how the Malm codebase fits together, for contributors.
Malm Cloud runs this same code; its operations live in a private repo.

Topic pages:

- [Evaluation](evaluation.md): `eval.json`, the execution lifecycle, grades and reviews.
- [API](api.md): listeners, routes, access levels and errors.
- [Database](database.md): tables, organization ownership and migrations.
- [Storage](storage.md): object storage, key layout and public runs.
- [Secrets](customer-secrets.md): stored customer secrets and how trials use them.
- [Observability](observability.md): logs, metrics and traces.
- [Infrastructure](infrastructure.md): the Docker Compose project, images and `malm server up`.

## Components and request flow

```mermaid
flowchart LR
    CLI["malm CLI<br/>apps/cli"] -->|HTTPS + bearer token| API["API<br/>apps/api"]
    API --> PG[(Postgres)]
    Controller["Execution controller<br/>apps/api/src/evals/executions/controller"] -->|polls and claims work| PG
    Controller -->|one attempt per job| Child["Trial runtime<br/>apps/evals"]
    Child -->|Harbor creates the sandbox| Sandbox["Sandbox<br/>Docker container or provider"]
    Sandbox -->|model calls| Provider["Model provider"]
    Controller -->|evidence, reports| S3[(Object storage)]
    API --> S3
```

1. **CLI** (`apps/cli`, binary `malm`). Reads `eval.json`, uploads inputs and
   calls the API with `@malm/http-client`. `malm eval execute` starts an
   execution; `malm execution show --watch` and `malm execution results` follow it.
2. **API** (`apps/api`). A Fastify server. `POST /v1/orgs/:orgId/executions`
   validates the request and writes the `executions` and `execution_requests`
   rows, then returns 202. It does not call the controller.
3. **Execution controller** (`apps/api/src/evals/executions/controller`). A
   long-lived process that polls Postgres and marks the work it takes (one
   database mark per job): preparations, trial attempts, saved actions (grade,
   review, rerun), reports and analyses.
4. **Trials** (`apps/evals`). For each attempt the controller names a sandbox,
   records the intent, and runs `apps/evals` in its own container. Harbor then
   creates the sandbox — a local Docker container or a hosted provider sandbox —
   where the agent works on the scenario against the interface. The controller
   captures the evidence to object storage and records the outcome in Postgres.
   The CLI reads results back through the API.
5. **Web app** (`apps/web`). A Vite single-page app that calls the API.

Reviews and analysis run the same way: the controller runs the judge or analyst
as a child of its own container, and that child runs in a sandbox of the
selected provider, or in a container on the local Docker daemon when that is
the selection. The same API image also runs the report
publisher (`apps/api/src/evals/publication/runtime`) and database migrations.

## Packages

| Package          | Owns                                                                                  |
| ---------------- | ------------------------------------------------------------------------------------- |
| `contracts`      | Shared Zod schemas: IDs, API errors, API keys, secrets, object-store keys, telemetry. |
| `eval-contracts` | The `eval.json` schema and execution, trial, grade and verdict records.               |
| `http-client`    | Hardened HTTP client and the public-destination guard against private IPs.            |
| `object-storage` | S3 client with checked, write-once uploads and capped reads.                          |
| `os-compat`      | Windows, shell and npm command helpers.                                               |

## Deployment

Malm runs as one Docker Compose project (`infra/compose/compose.yaml`): the API,
report publisher, controller, Postgres and an S3-compatible object store
(SeaweedFS). Each data store keeps its data in a named Docker volume.

`malm server up` starts that project on your machine. It needs only Docker with
6 GiB of memory, and it creates the first admin. See
[Infrastructure](infrastructure.md).

## Data stores

- **Postgres**: all product state, in the `malm` and `auth` schemas. Every
  tenant row carries `org_id` and is protected by row-level security. See
  [Database](database.md).
- **Object storage**: uploaded inputs, trial evidence, reports and analyses in
  a private bucket; copies of public runs in a separate bucket. See
  [Storage](storage.md).

## Auth and trust boundaries

Auth is built in (`apps/api/src/auth/built-in`, on Better Auth). Sign-in is
email and password (accounts from an admin or an invitation), an emailed code when email is set up (anyone can sign up with one), or Google and GitHub when configured. `malm login`
uses the OAuth device grant; scripts use organization API keys. Every request
re-reads the caller's membership.

Each process uses its own Postgres role (`malm_api`, `malm_controller`,
`malm_auth`, `malm_operator`). The controller holds the database, object-storage
and sandbox credentials it needs to run trials; on the Compose install it also
mounts the user's Docker socket, so anything it runs can reach that daemon.

A sandbox holds none of those. It gets:

- no database URL, object-storage keys or cloud-management credentials;
- a container or provider sandbox with Malm's labels, so recovery can find it
  after a crash (except on Modal);
- the open network a developer's own laptop has by default;
- a model key the provider's proxy supplies, or, on local Docker and Modal, the
  key itself after a warning; or the plan login;
- only the `trial` secret values the evaluation names. A secret's destinations
  are checked when the eval is set up; the network does not enforce them.
