# Server and sign-in

## Which server

- Local: `malm server up` starts it on Docker and signs the CLI in. Run it again to upgrade; data is kept. `malm server status` shows whether the API answers and `malm server logs api` (also `controller`, `postgresql`, `object-store`, `report-publisher`) shows why something failed.
- Another server or Malm Cloud: `malm login --api-origin <origin>`. Later commands use that server. Keep the same origin and organization in every follow-up command.
- Unattended or CI: an organization admin gives an organization API key through an approved secret environment, and `malm login --api-key-env NAME` verifies and saves it. On a host with no credential store, the user sets `MALM_API_KEY` and `MALM_API_ORIGIN` in their own shell (a local `http` server also needs `--allow-loopback-http`).
- `malm login` waits for approval, so run it in the background and poll it. `malm logout` removes a sign-in from this machine and revokes a browser one. A saved API key is revoked with `malm api-keys delete`.

## When it fails

- `ORIGIN_REQUIRED`: no server chosen. Run `malm server up` or pass `--api-origin`.
- `ORG_ADMIN_REQUIRED`: the user is a `member`; an admin must run the command. Organization API keys are `malm api-keys create <name>` (shown once; never read or store it), `list` and `delete <api_key_id>`.
- `ACCOUNT_LOCKED`, invites and password resets are admin commands whose output is a secret link, so the user runs them in their own terminal: https://docs.malmhq.com/self-host/users-and-passwords.
- `malm server down` deletes the server and all its data (accounts, evals, evidence). Run it only when the user asks, and never to fix an error.
- Update the CLI with `npm install -g @malmhq/malm@latest`, then run `malm server up` again to upgrade a local server.
