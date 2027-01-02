# API

The API (`apps/api`) is a Fastify 5 server. It validates input with Zod and
reads and writes Postgres through Drizzle. Entry: `src/main.ts`, which parses
the environment with `src/config.schema.ts` and calls `buildServers()` in
`src/server.ts`.

## Listeners

| Listener | Default                                            | Serves                           |
| -------- | -------------------------------------------------- | -------------------------------- |
| Public   | `127.0.0.1:3100` (`API_HOST`, `API_PORT`)          | Every product route.             |
| Private  | port 3101 (`API_PRIVATE_HOST`, `API_PRIVATE_PORT`) | `/health/live`, `/health/ready`. |

Behind a reverse proxy, every visitor shares the proxy's address, so sign-in
limits count them together. Set `TRUSTED_PROXY` to a comma-separated list of IP
addresses or CIDR ranges (`10.0.0.5,192.168.0.0/16`) and the public listener
reads the visitor's address from `X-Forwarded-For` when the request comes from
one of them. List only your own proxy, and make sure it replaces the header or
appends to it. Unset, the header is ignored.

With `WEB_APP_ORIGIN` set, or when the API serves the web app itself (its own origin, over http or https), `/v1` also accepts the Better Auth session cookie
when the request has no `Authorization` header. It checks the user's membership
in the `:orgId` of the path on every request; `/v1/me`, which has none, uses the session's active organization (`ORG_NOT_SELECTED` without one). A session request that is not
`GET`, `HEAD` or `OPTIONS` must send an `Origin` of the web app or the API itself
(`ORIGIN_NOT_ALLOWED` otherwise). CORS, with credentials, answers only the web
app origin on `/v1` and `/api/auth`. `WEB_APP_PREVIEW_DOMAIN` (`preview.example.com`)
gives `https://<name>.preview.example.com` the same trust. Code on a preview acts
with its visitor's session, so set it only when nobody
outside the team can publish one. The session cookie stays on the API host;
the app is a subdomain of the same parent domain, so the browser still sends it
on the app's credentialed calls.

Every route must declare `config.access`: `public`, `organization`,
`organization_admin`, `internal`, `built_in_auth`, `browser_session`,
`html_page`, `oauth_callback`, `identity`, `public_run` (results and traces of a
public run) or `web_app` (the static web app and its catch-all page route). Startup fails if a route's access
does not fit its listener or path. For example, `public` routes must be `GET` or
`HEAD` under `/v1/public/`.

## Routes

- **Auth** (`src/auth`): `/api/auth/*` (Better Auth), the `/members` page, `/v1/me` and
  `/v1/orgs/:orgId/api-keys`.
- **Secrets** (`src/secrets`): `/v1/orgs/:orgId/secrets` and the
  OAuth callback. See [Secrets](customer-secrets.md).
- **Evaluations** (`src/evals`): evaluations, input uploads, executions, trial
  and attempt history, saved actions, results, traces and reports, analyses and
  run visibility. Sandbox selection is `src/sandboxes`.
- **Operations** (`src/operations`): readiness behind the private
  listener.

## OpenAPI description

[`docs/site/reference/openapi.json`](../site/reference/openapi.json) describes
every `/v1` route. Each route declares its summary and Zod schemas in its
`schema` option; `fastify-type-provider-zod` validates requests with them and
`@fastify/swagger` generates the document (`apps/api/src/openapi`). After
changing a route, run
`OPENAPI_WRITE=1 pnpm exec vitest run apps/api/src/openapi` to rewrite the file.
The test fails when the file is stale. Mintlify builds the API reference pages
from it.

## Starting an execution

`POST /v1/orgs/:orgId/executions` calls `submitExecution`
(`apps/api/src/evals/executions/submission.ts`). It verifies the
uploaded input manifest, locks the evaluation row, replays a repeated
`request_id`, checks that pinned secrets are ready, and inserts the
execution (status `queued`) and its request. It returns 202. The controller
picks the work up by polling Postgres. See [Evaluation](evaluation.md).

## Errors and limits

Errors use one shape from `packages/contracts/src/platform/api-errors.schema.ts`:

```json
{ "error": { "code": "…", "message": "…", "retryable": false, "request_id": "…", "hint": "…" } }
```

Validation errors return 400. Unknown errors return 503 and never leak internal
messages. `retryable` is true only for a `GET` or `HEAD` that got 429 or 503.

The JSON body limit is 1 MiB (64 KiB on `/api/auth/*`). Large files go through
the upload routes, not JSON bodies. See [Storage](storage.md).
