# Tests

This folder holds tests that cross more than one module: `api`, `cli`, `secrets`, `sandboxes`, `server`, `database`, `docs`, `ci`, `flows`, `acceptance` and the shared `support` fixtures. Unit tests live next to their code.

| Command              | What it runs                                               |
| -------------------- | ---------------------------------------------------------- |
| `pnpm test`          | Every `*.test.ts` from `vitest.config.ts`.                 |
| `pnpm test:coverage` | The same run with a V8 coverage report in `coverage/`.     |
| `pnpm test:browser`  | The report and reader browser tests. CI does not run them. |

Suites that need Postgres or Docker skip unless their variable is set.
[CONTRIBUTING.md](../CONTRIBUTING.md#testing) lists the variables, and the
[testing guide](https://docs.malmhq.com/contribute/testing) explains how to run them.

## Core flow map

The strongest boundary test for each core flow. Paths are under `tests/` unless they start with
`apps/`. CI: Q is `quality.yml`, CA is `integration.yml`.

| Flow                                  | Strongest boundary test                                                                                                                         | CI    |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| Sync a definition and inputs          | `flows/execution/setup-sync.integration.test.ts`                                                                                                | CA    |
| Reject an invalid result download     | `flows/analysis/results-download-integrity.test.ts`                                                                                             | Q     |
| Submit and publish an analysis        | `flows/analysis/submission.integration.test.ts`, `flows/analysis/service-*.integration.test.ts`, `flows/publication/flow*.integration.test.ts` | CA    |
| Auth and tenant isolation             | `api/built-in-auth-*.integration.test.ts`, `api/cli-login.integration.test.ts`, `secrets/*.integration.test.ts`                          | CA    |
| Cancel, interrupt and recover         | `flows/execution/actions-*.integration.test.ts`                                                                                                   | CA    |
| Secrets                               | `secrets/*.integration.test.ts`, `apps/evals/src/execution/secrets/files.integration.test.ts`                                        | CA    |
| Sandbox provider profiles             | `sandboxes/provider-profiles.test.ts` (one case per profile: complete, API, `show`, docs page and nav) | Q |
| Shared sandbox suite                  | `acceptance/sandbox-suite` (manual; needs Docker, or an E2B or SlashInfra key, and model tokens)                                                                              | —     |

Known gaps: submitting an evaluation has no boundary test, the trial downloads suite needs a live input and runs in no workflow, and delivery of a
resolved secret into a real trial sandbox is not tested in CI. The shared sandbox suite runs
locally by design, never in CI. Update this map when a suite is added, wired into CI or removed.
