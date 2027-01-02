# Database

Postgres holds all product state. `apps/api/src/database/connection.ts` owns the `pg` pool,
Drizzle setup and session settings. Tables are declared in
`apps/api/src/evals/database/tables/`, in two Postgres schemas: `malm`
for product data and `auth` for Better Auth.

## Tables

| Area                     | Tables                                                                                                                                                         |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Organizations and auth   | `malm.organizations`; `auth.user`, `session`, `account`, `organization`, `member`, `invitation`, `device_code`, `cli_token`, `apikey`, `rate_limit` and others |
| Evaluations              | `evaluations`, `uploads`, `publications` (one row per run: visibility and copy state)                                                                          |
| Executions               | `executions`, `execution_requests`, `execution_states`                                                                                                         |
| Trials                   | `attempts`, keyed by `(execution_id, trial_id, attempt)`; there is no separate trials table                                                                    |
| Grades, reviews, reports | `trial_actions`, `analyses`, `report_timings`                                                                                                                  |
| Secrets                  | `secrets`, `plan_sign_ins`                                                                                                                                     |
| Sandboxes                | `sandbox_selections`                                                                                                                                           |

## Organization ownership

Every tenant table has `org_id`, and foreign keys use `(org_id, id)` pairs.
Row-level security is enabled and forced, with policies that compare `org_id`
to the session setting `malm.org_id`. The API refuses to start if a `malm`
table lacks forced row-level security.

`inOrganization` sets `malm.org_id` and locks the organization row (`FOR SHARE`
to read, `FOR NO KEY UPDATE` to write), so membership changes and writes do not
race. Controller transactions hold the organization row `FOR SHARE`: suspension
still waits for them, but executions of one organization never wait for each
other on that row. They serialize on their own execution and attempt rows.

The one read that skips this scope is the public run lookup,
`malm.public_run_copy(org, execution)`, a `SECURITY DEFINER` function. It
returns the copy only for a public, copied run, so a private run and a missing
run look the same.

## Roles and writers

Each process connects with its own role (`apps/api/src/evals/database/tables/roles.ts`):

| Role              | Writes                                                                                                                                            |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `malm_api`        | evaluations, uploads, publications, secrets, sandbox selections, executions and requests, and the attempt and trial action rows a request creates |
| `malm_controller` | execution states and status, attempts, trial actions, analyses, report timings                                                                    |
| `malm_auth`       | the `auth` schema                                                                                                                                 |
| `malm_operator`   | organizations; reads executions and publications                                                                                                  |

The controller marks a trial attempt, a preparation, a saved action, a report
or an analysis as taken with its `controller_id` (or the action's scope) under
`FOR UPDATE SKIP LOCKED`, so several controllers can share one database. The
mark is stale when its controller no longer holds its session advisory lock
(`malm-controller:<id>`); a stale mark, or a mark left by a controller that
restarted, has its sandboxes stopped by label and its work directory deleted,
and the row is reset in place and requeued from the start. A report that was
already published stays published. Nothing resumes and nothing renews.
A job whose sandbox is not confirmed stopped keeps its mark and its directory, so
no second run starts beside it: the controller reports it, goes on with the work
of other organizations and tries it again every 10 seconds or later. When a
controller restarts without its disk, its own trials are stopped from their rows
instead, and each goes on after a second failed try or when the sandbox key is
gone. A trial that
never started ends `failed` after five failures over 30 minutes.
A trial whose start fails is requeued the same way, up to three starts; then, or
at once when its error code cannot succeed on a retry, it ends `failed` with
that cause.
A running review, analysis or preparation asks every 10 to 15 seconds whether it
may go on, and stops when it was cancelled, its organization is no longer active
or another controller took it. A check the database does not answer does not stop
it. A controller that loses its lock connection stops with all its jobs, and
every final database write also checks the owner.
An execution prepared by a sealed release that the controller image no longer
holds can't finish, so after an upgrade the controller ends it as `failed` with
`CONTROLLER_RELEASE_REPLACED`. The exception is an execution with only its report
left: the report runs no trial code, so the new release makes it.
`one_live_attempt` allows only one live attempt per trial.

## Sandbox records

Trial and reviewer sandboxes are stored opaquely, so a new sandbox kind needs
no column changes:

| Record        | Shape                                    | Stored in                                                                      |
| ------------- | ---------------------------------------- | ------------------------------------------------------------------------------ |
| Launch intent | `{kind, name, labels, created_at, spec}` | `attempts.launch_intent`, reviewer `intent`                                    |
| Sandbox       | `{kind, id, labels, detail}`             | `attempts.sandbox`, reviewer `identity`                                        |
| Proof         | `{kind, observed_at, detail}`            | `attempts.capture` release proof, `attempts.failure`, reviewer `release_proof` |

Reviewer records live in `trial_actions.reviewer` and `analyses.reviewer`.
Generic code reads only `kind`, `id`, `labels` and `observed_at`. Only the
kind's adapter (`apps/api/src/evals/executions/controller/sandbox/`) reads
`spec`, `detail` or a proof's contents. It validates them and rejects a
malformed or foreign record with `SANDBOX_RECORD_INVALID`, keeping the
sandbox and its workspace. For local Docker, `id` is the trial's Compose
project, which the Docker CLI finds by its `com.docker.compose.project` label;
for a provider, `id` is the provider's own sandbox id, `labels` are the Malm
labels set when it was created, and `detail` names the provider.

Which kind a sandbox is comes from one setting per organization.
`malm.sandbox_selections` holds at most one row per organization: `provider`
(`docker` or a Harbor provider name) and `secret_id`, the `sandbox` secret with
the provider's API key, referencing `secrets (org_id, id)`. No row means
`docker`, Harbor's local environment. `readSandboxSelection` in
`apps/api/src/sandboxes/service.ts` is the one reader for the controller; the
API checks the provider name and the secret's use on write. A saved provider this
version no longer offers stays in the row; `readSandboxSelection` refuses it with
`SANDBOX_PROVIDER_REFUSED` and never falls back to `docker`.

## Migrations

Migrations are SQL files in `apps/api/migrations-next/`, listed in
`meta/_journal.json`. `pnpm --filter @malm/api db:migrate` runs
`src/database/migrate.ts` with `MIGRATION_DATABASE_URL`. It takes an advisory
lock, records a SHA-256 per file in `public.malm_migrations`, and refuses
changed or unlisted files. The Compose project runs it in its one-shot
`migrate` service before any other service reads the schema.

The migrator may be a superuser or, on managed PostgreSQL without a superuser,
a role with `CREATEROLE`, `CREATEDB` and `BYPASSRLS`. For a non-superuser the
runner sets `createrole_self_grant` for its session and, inside each
migration's transaction, grants `malm_discovery` `CREATE` on schema `malm` and
revokes it before commit. The API's startup role check accepts the owner of
schema `auth` owning auth objects and belonging to `malm_auth`, as long as it is
no Malm runtime role and no runtime role is a member of it. For a non-superuser
owner it also accepts a role the owner is a member of (or is) holding
`pg_read_all_data` or `pg_write_all_data`, such as a managed provider's admin
role, while no runtime role is a member of that role.

To add one, change the tables, run
`drizzle-kit generate --config drizzle.next.config.ts` in `apps/api`, and commit
the SQL file with its journal entry. Never edit an applied migration.
