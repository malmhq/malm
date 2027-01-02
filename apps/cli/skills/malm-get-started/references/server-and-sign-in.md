# Server and sign-in

## Which server

- Local: `malm server up` starts it on Docker and signs the CLI in. Run it again to upgrade; data is kept. `malm server status` shows whether the API answers and `malm server logs api` (also `controller`, `postgresql`, `object-store`, `report-publisher`) shows why something failed.
- Another server or Malm Cloud: `malm login --api-origin <origin>`. Later commands with the same `MALM_HOME` use that server. Keep the same origin and organization in every follow-up command.
- Unattended or CI: an organization admin gives an organization API key through an approved secret environment, and `malm login --api-key-env NAME` verifies and saves it. To keep the key off disk, the user sets `MALM_API_KEY` and `MALM_API_ORIGIN` in their own shell.
- `malm logout` removes a sign-in from this machine and revokes a browser one. A saved API key is revoked with `malm api-keys delete`.

## When it fails

- `ORIGIN_REQUIRED`: no server chosen. When setting Malm up, follow Install and start in `malm-get-started`. Otherwise start nothing and tell the user the two fixes: `malm login --api-origin <origin>` for a server the user already has, `malm server up` for a new local one, which has no evaluations yet.
- `ORG_ADMIN_REQUIRED`: the user is a `member`, so an admin must run the command; or, for `malm api-keys`, the CLI signed in with an API key, as on the local server: it needs the browser sign-in of an admin. Organization API keys are `malm api-keys create <name>` (shown once; never read or store it), `list` and `delete <api_key_id>`.
- `ACCOUNT_LOCKED`, invites and password resets need admin commands, and an invite or a reset prints a secret link, so the user runs them in their own terminal: https://docs.malmhq.com/self-host/users-and-passwords.
- `malm server down` deletes the server and all its data (accounts, evals, evidence). Run it only when the user asks, and never to fix an error.
- Update the CLI with `npm install -g @malmhq/malm@latest`, then run `malm server up` to upgrade a local server, even if it is already running. An upgrade ends runs in progress, so if a local server is running, first run `malm execution list`: if a run is not completed, failed or cancelled, tell the user and wait; if you cannot read the list, ask them.
