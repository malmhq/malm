# Evals API adapters

This folder holds the eval HTTP routes, the trusted background processes, and the eval business
rules: typed database tables (`database/`), queues, model admission, evidence and publication.
Shared request and response schemas live in
[`@malm/eval-contracts`](../../../../packages/eval-contracts/). Trial execution stays in
[`apps/evals/`](../../../evals/), which never imports this code.

- `definitions/`, `inputs/`, `executions/`, `results/`, `publication/`, `analysis/`: HTTP
  adapters for each feature.
- `execution-workers/`: evidence storage and verification the controller uses.
- `facts/`: each trial's tokens, turns, actions, duration and cost, counted by the server from the
  verified capture and saved once in `attempts.facts`. Cost is the agent under test only, at the
  public list prices from models.dev, with [`facts/prices.ts`](facts/prices.ts) as the fallback; null means unknown, never zero.

Authentication, tenant transactions, storage, secrets and telemetry are shared across the API.
Routes delegate to them and keep the restricted database roles, limits, cancellation and
recovery rules. New public routes use `/v1/orgs/:orgId/...` with plural resource
names (`evaluations`, `executions`, `publications`, `analyses`).

Run the tests with `pnpm test apps/api/src/evals`.
