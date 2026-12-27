# Contributing to Malm

Thank you for helping improve Malm. Contributions are welcome through issues, discussions, and pull requests.

New to the codebase? The docs site has a contributor section covering
[setup and the repository layout](docs/site/contribute/index.mdx) and
[testing](docs/site/contribute/testing.mdx).

## Before you start

- Check existing issues and discussions before opening a new one.
- For significant changes, open an issue or discussion first so the design and scope can be agreed.
- Read [GOVERNANCE.md](GOVERNANCE.md) for decisions, triage and maintainership, and [AI_POLICY.md](AI_POLICY.md) before contributing with AI tools.
- Read the [architecture decision records](docs/adr/README.md) before changing a decision they record.
- Do not include credentials, customer data, or other sensitive information in issues or pull requests.

## Development

Malm is a TypeScript monorepo. Evaluations use the same API, queue and worker code in every deployment. The [contributor overview](docs/site/contribute/index.mdx) owns the prerequisites, install and build steps and the CLI source workflow.

CI runs `pnpm check` and `pnpm test`. [Testing](docs/site/contribute/testing.mdx)
owns what each check covers, when to run it locally and the test
commands. The optional Docker recorder
test is enabled with `MALM_CLI_RECORDER_TEST_IMAGE`; see the
[recorder guide](apps/evals/src/evidence/cli-recorder/README.md). Harbor Python
tests continue to use Python unittest.

`pnpm check` also runs `pnpm lint:unused` (knip), which fails on unused files,
exports and dependencies. Delete dead code instead of exporting it "for later";
`knip.json` lists the few files with known dead exports kept until a separate
removal. Guardrail lint rules (unsafe types, `malm/*`, Zod, restricted syntax,
size limits) cannot be disabled inline, and every other `eslint-disable` needs a
`-- reason`.

Source files keep to complexity 8, nesting depth 3, three parameters, 80 lines
per function and 300 lines per file; tests may reach 500 lines. Source parses
JSON with `parseJson` from `@malm/contracts` and a domain Zod schema instead
of calling `JSON.parse`, and selected
`unicorn` rules prefer platform built-ins. Every rule is an error. `pnpm lint`
checks the files changed since the merge base with `origin/main` (CI uses the
pull request's base), so a file you touch must pass every rule, including
violations that predate the rule. CI also runs `pnpm lint:all`, which lints every file, so an older file cannot drift past the limits. Set `LINT_BASE` to compare with another ref, or
run `pnpm lint:oxlint <path>` to check any file. Oxlint lints the whole repo: the
backend rules live in `oxlint.config.ts`, the web app's in `apps/web/oxlint.config.ts`,
and the project's own rules in `lint/`.
Read Node system error codes with `errorCode(error)` and child-process exit
statuses with `exitCode(error)` from `@malm/os-compat`.

Two TypeScript versions are installed side by side. `tsc` runs TypeScript 7
(`@typescript/native`), so typecheck and build use 7. The `typescript` package
name points at `@typescript/typescript6`, so dependency-cruiser
and editors that load the workspace TypeScript use the 6.0 API (`tsc6` runs it).
A TypeScript 7-only error can therefore show in `pnpm check` but not in the
editor. Oxlint's type-aware rules run on `oxlint-tsgolint`, which bundles its own
TypeScript 7. Drop the alias once dependency-cruiser supports TypeScript 7.

CI fails when more direct dependencies than the `MAX_BEHIND` cap in `.github/workflows/dependencies.yml` are behind a newer version published at least 3 days ago; list them locally with `pnpm outdated:check`.

Keep changes focused and preserve the boundaries between the CLI, control plane, and eval runner. Update relevant documentation and tests with behavior changes.
Group related files in named folders by feature or responsibility. Keep feature-specific helpers with their owning module, and put code shared across modules in `packages/`. The [contributor overview](docs/site/contribute/index.mdx) lists what each application and package owns.

## Vocabulary

Use one word per idea everywhere: the CLI, the API, `eval.json`, Postgres and file names. `eval` stays only in the `eval.json` file name and the `malm eval` command group.

| Idea | Word | Retired words |
|---|---|---|
| The saved definition a user writes (`eval.json`) | evaluation | definition, suite |
| One start of an evaluation | execution | run, job |
| One scenario × agent × repetition inside an execution | trial | task (as a noun for this) |
| One try of a trial (retries) | attempt | — |
| A unit of work the user describes | scenario | task, case |
| Deterministic pass/fail rule on what the agent did | requirement | check, assertion |
| AI-judged statement about the result | expectation | review_expectation, criterion |
| The model-driven tool being tested with (Claude Code, Codex, OpenCode) | agent | coding_agent |
| The CLI, MCP server or plugin being evaluated | interface | target, product (as a noun for this) |
| Stored customer credential | secret | connection, credential |
| Tenant | organization (`org_id` in columns) | workspace |
| AI judgment of one trial | review | judge, judgment, grade (user-facing) |
| Report-level AI summary | analysis | — |

`grade` names deterministic grading (`grade_id`, `malm execution grade`); never use it for the AI judgment, which is `review`.

Naming rules:

- Every union is discriminated by `kind`, and a field never repeats its parent's name.
- References end in `<thing>_id`, timestamps in `*_at` and environment-variable names in `*_env`.
- Booleans start with `is_`/`has_` only when the name would otherwise be unclear.
- JSON keys and SQL names are snake_case; enum values are kebab-case.
- No vendor names and no misleading names.

"Run" stays a verb (`runCommand`, `run(`); only the nouns are retired. `pnpm lint:vocabulary`, run by `pnpm check`, prints the file, line, every match and the suggested replacement for each retired word. Its allowlist in `.github/scripts/vocabulary/allowlist.json` is a ratchet: `pnpm lint:vocabulary --update` rewrites the counts after you remove occurrences. It refuses a higher count unless you pass `--allow-increase`; a renamed file is accepted when its new counts do not exceed the counts removed from the deleted paths. An allowlist path that is no longer scanned fails the check, so run `--update` after deleting or moving a file. True exceptions, such as third-party or RFC field names, stay allowlisted and the PR says why in one line.

## Testing

[Testing](docs/site/contribute/testing.mdx) owns the standard checks; this section owns the complete list of
opt-in variables. `pnpm build && pnpm test` runs the Vitest suite on a fresh
clone without provider keys or running services; it needs `python3` and the
`docker compose` CLI.
`pnpm test:coverage` adds a coverage report, and
[tests/README.md](tests/README.md) maps each core flow to its tests. Tests that
need a provisioned service or a prebuilt image skip themselves when their
variable is unset:

- Services: `MALM_TEST_DATABASE_URL` (a loopback PostgreSQL cluster; see below).
- Images: `MALM_JUDGE_TEST_IMAGE`, `MALM_OPENCODE_JUDGE_TEST_IMAGE`,
  `MALM_ANALYSIS_TEST_BASE_IMAGE`, `MALM_ANALYSIS_TEST_NODE_IMAGE`,
  `MALM_SECRET_TEST_IMAGE` (with `MALM_SECRET_DOCKER_CHECK=1`) and
  `MALM_CLI_RECORDER_TEST_IMAGE`.

`MALM_TEST_DATABASE_URL` points at one disposable PostgreSQL cluster on
`127.0.0.1`, for example `postgresql://postgres:integration-test@127.0.0.1:5432/postgres`.
Every database suite creates its own `malm_<suite>_*` database on that cluster
and drops it when it finishes, so no per-suite database or variable is needed.
Roles are cluster-wide and keep a test-only password, so run one suite at a time
and use a throwaway cluster.
The saved review needs Linux UID 0 inside its test container for capture and
report filesystem custody.
[`integration.yml`](.github/workflows/integration.yml) shows the exact services and
variables each integration group uses in CI.

Tests that spend money, use a connected account or need Docker and network access
run only with an explicit opt-in:

- `MALM_GRADING_CONTAINER_TEST=1` runs
  `apps/evals/src/grading/container-check.integration.test.ts`, which grades CLI
  recorder output and files produced by a real container. The first run needs
  network access to pull the pinned Node base; the MCP and manifest evidence is
  synthetic.

The [local run fixtures](fixtures/local-eval-run/README.md) document how to
verify live pass and fail grades on a local server.

Linear observation tests use fixture tokens and never call Linear.

### Packaged CLI login

Run from the repository root on Linux with `dbus-run-session` and
`gnome-keyring-daemon` installed (`dbus` and `gnome-keyring` on Debian or Ubuntu).
Export `MALM_TEST_DATABASE_URL` for a disposable PostgreSQL cluster on
`127.0.0.1` with fixture credentials and an explicit port. Unset any `PG*`
environment variables and leave loopback port 18426 free for the test API.

```bash
(
  set -euo pipefail
  : "${MALM_TEST_DATABASE_URL:?Set the disposable PostgreSQL URL}"
  export MALM_TEST_DATABASE_URL
  pnpm --filter @malmhq/malm... build
  mkdir -p "$PWD/apps/cli/.local"
  package_dir=$(mktemp -d "$PWD/apps/cli/.local/cli-login.XXXXXX")
  trap 'rm -rf "$package_dir"' EXIT
  pnpm --filter @malmhq/malm pack --pack-destination "$package_dir"
  tar -xzf "$package_dir"/*.tgz -C "$package_dir"
  export MALM_TEST_CLI_ENTRY="$package_dir/package/dist/index.js"
  export HOME="$package_dir/home"
  export XDG_DATA_HOME="$HOME/data" XDG_RUNTIME_DIR="$HOME/run"
  mkdir -m 700 "$HOME" "$XDG_DATA_HOME" "$XDG_RUNTIME_DIR"
  unset GNOME_KEYRING_CONTROL
  dbus-run-session -- bash -ec '
    printf "\n" | gnome-keyring-daemon --unlock --components=secrets >/dev/null
    node node_modules/vitest/vitest.mjs run tests/api/cli-login.integration.test.ts
  '
)
```

## JSON schemas

Each `*.schema.ts` file defines its Zod schema and inferred types. Schema modules
should have no runtime side effects. JSON Schema is generated from Zod only when a
published artifact needs it; generated `*.schema.json` files are not committed.

JSON Schema describes structural constraints; custom Zod refinements may not be
represented. Zod remains the runtime source of truth.

## Pull requests

Please describe the problem, the approach, and how you verified the change. Keep pull requests small enough to review, and make sure the standard checks pass before requesting review. The [contributor overview](docs/site/contribute/index.mdx) covers review expectations, Conventional Commit titles and the licensing terms.

Merges to `main` need one code-owner review ([CODEOWNERS](.github/CODEOWNERS)), squash merging and the `quality`, `api` and `title` checks. The branch ruleset is kept in [.github/main-ruleset.json](.github/main-ruleset.json); a repository admin applies it with `gh api repos/OWNER/REPO/rulesets --method POST --input .github/main-ruleset.json`.

CI checks and the release build run on GitHub-hosted `ubuntu-latest` runners; forks need no setup.

### Documentation

Every PR must review its documentation impact. Update affected docs in the same
PR, or explain specifically why the existing docs remain accurate. A documentation
change is required when the PR changes a documented behavior or instruction.

- Check the relevant README, architecture page, setup/operations guide and bundled
  CLI Skills when their workflows change. Update examples, configuration, naming
  and diagrams affected by the implementation.
- Keep one authoritative guide per workflow. Link to it instead of copying its
  instructions. Update incoming links when moving or removing pages.
- Describe implemented behavior. Keep future plans and dated verification records
  distinct; a source change is not proof of cloud deployment.
- Verify changed commands, links and diagrams as appropriate. State what was
  checked and what remains unverified.

The Docs impact check runs `.github/scripts/docs-impact.sh` on every pull request. It
fails when the change touches what a user sees (CLI commands, `eval.json`, error codes,
sandbox providers, the GitHub Action) and no hand-written docs page, and it names the
pages to read. If the docs are still right, add the line `No docs change needed: <reason>`
to the pull request description or a commit message. Claude Code runs the same script
before `git commit` and `gh pr create` (`.claude/settings.json`); other agents and
people meet it in CI.

The PR description must link the documentation updates, or name the docs reviewed
and explain why no update is needed. Do not make unrelated edits merely to touch
a documentation file. Reviewers should require this explanation and resolve stale
instructions before approving the PR.

Malm is maintained by Malm Wealth Oy. Contributions are accepted under the Apache License 2.0 (documentation under CC-BY-4.0); see the [README](README.md#license).

## Releasing the CLI

Only the release owner publishes. Release Please's tag makes `release-please.yml` start
the one `Release CLI` run (`.github/workflows/release.yml`, dispatched from `main`); it
builds and pushes the images, writes the image manifest, then publishes to npm.

1. On the Release Please PR's branch, run **Release dry run** by hand and wait for green.
   (Release Please PRs don't trigger it automatically.)
2. Merge the release PR. Release Please creates the `vX.Y.Z` tag and a draft release,
   and starts the run.
3. Approve the `publish-rc` job to run the release check, or reject it to skip the check.
   It publishes `X.Y.Z-rc.N` to npm under the `rc` tag. `release-check` then runs Malm on Malm
   against it and writes the numbers next to the previous run's in the job summary. It only
   informs. A re-run after `X.Y.Z` is on npm skips the candidate and the check.
4. Approve the `publish` job when it asks, after the release check ends (about 1 to 1.5
   hours). Read the numbers in the job summary first. A failed or skipped check does not block
   `publish`. It never starts, and the run shows no npm
   step, until you approve; cancelling the run while it waits stops the release there.
5. Check `npm view @malmhq/malm@X.Y.Z` and the GitHub release assets.

The release check needs a GitHub environment named `release-check`, limited to the `main`
branch, with no required reviewer, holding the secret `MALM_API_KEY` for
`https://api.malmhq.com`. Two things expire on that server, so renew them:

- The API key is valid for 90 days by default.
- The plan logins: ChatGPT lasts about 10 days and OpenCode Go about 30. Add them again with
  `malm ai-providers add`. Until then their trials end with no verdict, which the job summary
  says; they are not failures.

Before a release, the same Malm on Malm eval can run on a pull request: add the label
`malm-eval`. `.github/workflows/malm-eval.yml` then packs the pull request's CLI, runs the eval in
the repository variable `MALM_PR_EVALUATION_ID` against it with the repository secret
`MALM_API_KEY`, and comments the numbers. Each new push runs it again and cancels the older run.
Pull requests from forks never run it. It only informs.

The image build fails the run when a runtime image layer is uncompressed.

If a release fails before `publish`, don't reuse or move the tag: fix `main` and release
the next patch version. If only `publish` fails, re-run that job within a day.
