# Tests

This folder holds tests that cross more than one module: `api`, `cli`, `secrets`, `sandboxes`, `server`, `database`, `docs`, `ci`, `flows`, `acceptance`, `black-box` and the shared `support` fixtures. Unit tests live next to their code.

| Command              | What it runs                                               |
| -------------------- | ---------------------------------------------------------- |
| `pnpm test`          | Every `*.test.ts` from `vitest.config.ts`.                 |
| `pnpm test:coverage` | The same run with a V8 coverage report in `coverage/`.     |
| `pnpm test:browser`  | The report and reader browser tests. CI does not run them. |
| `pnpm test:black-box` | The keyless end-to-end flow, the server lifecycle flows, the CLI flows (`format`, `show --watch`, analysis as part of the execution) and the in-sandbox flows (downloaded and local executables, trial secrets, PyPI, MCP over HTTP, plugin folders): needs Docker and a built CLI (`pnpm --filter @malmhq/malm... build`). `black-box.yml` runs it on every PR into `main` that changes more than docs. |

Suites that need Postgres or Docker skip unless their variable is set.
[CONTRIBUTING.md](../CONTRIBUTING.md#testing) lists the variables, and the
[testing guide](https://docs.malmhq.com/contribute/testing) explains how to run them.

## Core flow map

The strongest boundary test for each core flow. Paths are under `tests/` unless they start with
`apps/`. CI: Q is `quality.yml`, CA is `integration.yml`, BB is `black-box.yml`.

| Flow                                  | Strongest boundary test                                                                                                                         | CI    |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| Sync a definition and inputs          | `flows/execution/setup-sync.integration.test.ts`                                                                                                | CA    |
| Submit and publish an analysis        | `flows/analysis/submission.integration.test.ts`, `flows/analysis/service-*.integration.test.ts`, `flows/publication/*.integration.test.ts` | CA    |
| Auth and tenant isolation             | `api/built-in-auth-*.integration.test.ts`, `api/cli-login.integration.test.ts`, `secrets/*.integration.test.ts`                          | CA    |
| Cancel, interrupt and recover         | `flows/execution/actions-*.integration.test.ts`                                                                                                   | CA    |
| Controller restart while evidence is being saved | `black-box/restart-saving.test.ts` | BB |
| Secrets                               | `secrets/*.integration.test.ts`, `apps/evals/src/execution/secrets/files.integration.test.ts`                                        | CA    |
| Sandbox provider profiles             | `sandboxes/provider-profiles.test.ts` (one case per profile: complete, API, `show`, docs page and nav) | Q |
| Keyless end-to-end run (server up to down, fake model) | `black-box/keyless-run.test.ts` | BB |
| GitHub Action script: run, wait, base comparison, timeout and cancel (fake `gh`; comment and rules in `.github/scripts/test-github-action.sh`, run by Q) | `black-box/github-action.test.ts` | BB |
| Server lifecycle (up, rerun, upgrade during a run, interrupt, down, reset) | `black-box/server-lifecycle.test.ts` | BB |
| Evaluation executions tab (web app) | `web/evaluation-executions.integration.test.ts` | CA |
| CLI flows that need no server (`malm format`, removed `execution watch`) | `black-box/cli-offline.test.ts` | BB |
| Automatic Skills install from the packed package (scripts on, first use with scripts off, upgrade from the old Skill names) | `black-box/skills-install.test.ts` | BB |
| CLI flows on one server (`show --watch`, cancel and regrade during analysis, every command's envelope) | `black-box/cli-flows.test.ts` | BB |
| In-sandbox flows (native executables, trial secret delivery and redaction, other interface kinds) | `black-box/in-sandbox.test.ts` | BB |
| Web app signed out: `/` redirects to `/sign-in` | `web/web-app.integration.test.ts` | CA |
| Web app signed in: `/` lands on evaluations and a `/v1` call with the session cookie (scoped to the API host only, app and API on two HTTPS subdomains) succeeds | `web/web-app.integration.test.ts` | CA |
| Web app Settings: the menu item opens it, the header shows the organization, and each of the seven tabs has its own address | `web/settings.integration.test.ts` | CA |
| Web app AI providers: an admin connects a key and disconnects it with a CLI plan login, the key is never shown, a member only looks | `web/settings-ai-providers.integration.test.ts` | CA |
| Web app Members tab: invite, change role, confirm your own demotion, remove, cancel, the only-owner refusal, the member’s view only lists, and the link on a server without mail | `web/settings-members.integration.test.ts` | CA |
| Web app Secrets tab: add, edit and delete a secret, a member only reads the names, no response carries a value | `web/settings-secrets.integration.test.ts` | CA |
| Web app Sandboxes tab: an admin adds provider keys and switches without ever seeing one again; a member sees View only | `web/settings-sandboxes.integration.test.ts` | CA |
| Key hand-off: the `connect` commands print the Settings page, wait for the person and exit once saved | `secrets/connect.integration.test.ts` | CA |
| Local one-time sign-in: single use, two minutes, hashed, own origin only, never on a public server; the page lands on the dialog | `web/local-sign-in.integration.test.ts` | CA |
| Web app Settings links: each opens its dialog, also after signing in; a member gets none | `web/settings-deep-links.integration.test.ts` | CA |
| Web app signed in: the navigation shows the organization name and the user, its Evaluations item opens the Executions tab, and sign out returns to `/sign-in` | `web/app-shell.integration.test.ts` | CA |
| Web app trial reviews tab: a finished trial's reviews are listed with the reviewer's explanation | `web/trial-reviews.integration.test.ts` | CA |
| Web app served by the API image, and its same-origin session cookie on `/v1` over http (app at the server URL, page routes return the app, unknown `/v1` stays JSON) | `black-box/web-app.test.ts` | BB |
| Shared sandbox suite                  | `acceptance/sandbox-suite` (manual; needs Docker, or an E2B or SlashInfra key, and model tokens)                                                                              | —     |

Known gaps: analysis cannot finish keyless (its reviewer reaches the model only through an HTTPS proxy to the real provider), the trial downloads suite needs a live input and runs in no workflow, and delivery of a
resolved secret into a real trial sandbox is not tested in CI. The black-box suite imports nothing from `apps/` or `packages/`; `lint:architecture` enforces it. The shared sandbox suite runs
locally by design, never in CI. Update this map when a suite is added, wired into CI or removed.
