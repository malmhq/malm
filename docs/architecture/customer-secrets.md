# Secrets

A secret is a stored value, such as an API key or OAuth token, that an
organization lets trials use when they exercise its interface. The code lives in
`apps/api/src/secrets` and `apps/api/src/evals/executions/controller/credentials.ts`;
the schemas are in `packages/contracts/src/secrets.schema.ts`.

## Kinds

A secret holds one value of at most 16 KiB.

- `static`: the value is the credential.
- `oauth2`: `authorization_code`, `device_code` or `client_credentials`. With no
  `client_id`, the API discovers the MCP server's OAuth settings. The value is
  the OAuth client secret, when the client authenticates; the tokens the
  sign-in returns are stored with it and never shown.

A `trial` secret lists `destinations`: up to 16 exact HTTPS origins its value
may be sent to. `model`, `sandbox` and `plan` secrets have none.

A `plan` secret is a plan login: a static secret named `claude-plan`,
`chatgpt-plan` or `opencode-go-plan`, one active per organization (`malm ai-providers add <plan>`
uploads it, `list` shows it and `remove` deletes it). A plan name takes no other use. For `claude-plan` the value is the
setup token; for `chatgpt-plan` it is the Codex `auth.json` with an empty
refresh token, which the server never refreshes; for `opencode-go-plan` it is a Go API
key, or an access token and the workspace id, one per line,
never a refresh token. Submission refuses a config
whose plan has no active secret (`TRIAL_PLAN_SECRET_MISSING`). A plan secret
is never named in `eval.json`. Before a trial, review or analysis, the
controller reads it in the organization's scope, writes it to a private file
the run owns, delivers it to the sandbox or local child, and removes it
afterwards. The existing `secrets_controller` policy already covers it, because
it selects active `static` rows of the controller's own organization; no policy
widened.

## API and CLI

Routes are under `/v1/orgs/:orgId/secrets`. Members can list and read;
admins can create, replace (`PUT`), disable (`DELETE`) and start or poll OAuth.
Writes carry `expected_revision` and fail with `409 SECRET_CHANGED` on a
mismatch.

The CLI is `malm secrets list|add|connect|replace|delete|authorize`. Values come
from a hidden prompt, an environment variable, stdin or the web page `connect`
opens, never from arguments.

`authorize` for `authorization_code` answers a Malm address that holds only ids:
`/v1/orgs/:orgId/secrets/:secretId/oauth/consent`. Only the person who ran
`authorize` may finish, while they are an admin of that organization; for an API
key that is its creator, and a key with no recorded creator is refused at once.
Their user id is saved with the pending sign-in. The browser must have their Malm
session; without one it goes to sign-in and back. Only then does it go on to the
provider, with a state bound to that session. The callback checks the person, the
session and the admin role again before it uses the code. Opening the link in
another browser changes nothing. A callback from another browser ends the pending
sign-in its valid state belongs to, so `authorize` must run again. A sign-in
expires after 10 minutes.

Request traces never hold a query string (`observability/instrument.ts`), because
a callback's query carries its code and state.

## Encryption

Values are encrypted with AES-256-GCM, bound to `[org_id, id, revision]`
(`secrets/encryption.ts`). The key file at `SECRET_KEYS_FILE` is JSON
`{ "active": "<id>", "keys": { "<id>": "<64 hex>" } }`. Startup fails if it is
not a regular file, is over 16 KiB, or is readable by group or others. With no
key file, every route that writes a secret, including deleting one and
disconnecting an AI provider, returns `503 SECRET_UNAVAILABLE`.

The stored payload keeps up to 128 earlier values so that old values are still
redacted from reports and public runs.

## Use in a trial

1. An `eval.json` `env` entry names a secret: `{ "secret": "…" }`.
   `malm eval setup` pins the secret's `id` and `revision`.
2. When the trial starts, the controller reads that exact revision in the
   organization's scope and decrypts it with its own key file.
3. The value goes into the trial's environment and its redaction list. The
   trial's network is open: destinations are checked at setup, not enforced.

Only active `static` and `oauth2` secrets reach trials; the controller's
database policy enforces this. An `oauth2` secret supplies the bearer token
of an HTTP MCP trial whose MCP URL origin is one of its destinations. At trial
start the controller refreshes a token that expires within the trial's timeout
(20 minutes plus 15 seconds, as no trial timeout exists yet) and stores the rotated tokens through the same
guarded update as the API. It may update only the token columns of active
`oauth2` rows in its own organization. A failed refresh refuses the trial with
`SECRET_RECONNECT_REQUIRED`. The token goes into the same environment
variable and redaction list as a static value.

## Replace and disconnect

Replacing bumps the revision and re-encrypts. Evaluations pinned to the old
revision fail with `SECRET_CHANGED` until `malm eval setup` pins again.
Deleting disables the secret for future trials; it does not revoke access at
the provider or stop work already running. A review that has not started can no
longer read it and fails.

## Configuration

The Compose project mounts `secret-keys.json` as `SECRET_KEYS_FILE` for the
API and controller. OAuth sign-in needs
`SECRET_OAUTH_REDIRECT_URI` set to the API's `/v1/secrets/oauth/callback`;
`malm server up` fills it from the server's own address. The
API accepts a loopback `http://127.0.0.1:<port>` callback only in its local
mode (`LOCAL_PLAN_SECRETS=1`, which `malm server up` sets), and it registers a native client dynamically
(RFC 8252) instead of publishing a client metadata document. It accepts an
`https` callback anywhere. With no callback configured, `malm secrets authorize`
fails with `SECRET_OAUTH_CALLBACK_UNAVAILABLE`.

The API and controller each need the key file.
