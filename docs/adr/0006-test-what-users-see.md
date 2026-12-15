# 6. Test what users see

**Status:** accepted, December 2026

## Context

After [5](0005-harbor-sandboxes-and-compose.md), Malm has 249 unit test files
and 62 integration test files. 88 unit test files mock collaborators, and 45
integration test files import code from `apps/` or `packages/`. A refactor that keeps
behavior the same still breaks them, so a passing suite says little about what
a user gets.

The shared sandbox suite (`tests/acceptance/sandbox-suite`) already drives the
CLI against a real Compose server: a passing, failing and MCP trial, cancel,
a controller killed mid-trial, model key delivery and cleanup. It needs real
model keys, so it runs only by hand. Nothing runs the packed `malm` CLI against
`malm server up` automatically.

## Decision

- **Behavior is tested from the outside.** Integration tests drive Malm only
  through the CLI (with `--json`), the HTTP API and `eval.json`, and judge only
  what a user sees: exit code, JSON envelope, error code and hint, report and
  downloads. A test changes only when product behavior changes.
- **Reach inside to arrange, never to judge.** A test may kill a container,
  restart the controller or seed state that no command can create. It still
  judges the result through the CLI or API.
- **One harness.** The sandbox suite becomes the black-box harness. A fake
  model lets it run without keys, so it can run in CI.
- **Unit tests are few and kept on purpose.** They stay only for rules that are
  costly to get wrong and slow to reach from outside: validation, error codes
  and hints, secret redaction, auth checks, admission and resource math,
  parsers. A unit test is deleted when a black-box flow covers its behavior.
- **Real models run before a release, not per change.** The canary evals run
  on local Docker inside the release workflow, and a failure blocks publish.
  The same workflow can be started by hand. There is no nightly run for now.
  Malm on Malm and the sandbox suite with real keys are manual runs before a
  release, and the release notes record their results.
- **Flows land as small pull requests to `main`.** Each step of this plan is
  its own pull request, and every pull request keeps the existing CI.

## Consequences

- Malm needs a fake model that agents and reviewers reach through their normal
  base URL, before flows can run in CI.
- Lint stops black-box flows from importing `apps/` or `packages/`.
- Old tests are deleted as flows cover them, not in a separate trimming pass.
- Each CI run starts a Compose server, so per-change runs get slower. Unit tests
  stay as the fast check.
