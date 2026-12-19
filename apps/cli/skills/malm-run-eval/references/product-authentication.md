# Product authentication

Read this before writing `eval.json` for a product that needs sign-in. Learn how the interface authenticates from its docs first. Secrets: follow the Secrets rule in `malm-get-started`; reference each by name in `env` (https://docs.malmhq.com/reference/secrets).

- **No authentication:** nothing to configure.
- **API key or token** for the product's CLI or MCP server: the user creates it in the product with the fewest permissions the cases need. Command: `malm secrets add <name> --use trial --destination <product origin>`. Reference it as `{ "secret": "<name>" }` in `env`. For `mcp-http`, also set `interface.auth` with `header`, `key_env` (that env name) and `prefix`, and use the server's origin only (for example `https://mcp.example.com`) as the destination; `interface.url` is the full MCP URL. Codex accepts only `Authorization` with `Bearer ` or no prefix. The agent can read the key during a trial; Malm redacts it from logs, transcripts and evidence. After the user rotates it: `malm secrets replace <name>`, then `malm eval setup --refresh-secrets`.
- **OAuth for a remote MCP server:** write a non-secret `oauth.json` (`{ "type": "oauth2", "flow": "authorization_code", "resource": "<MCP URL>" }`; `resource` must equal `interface.url` exactly). Run `malm secrets add <name> --use trial --destination <MCP origin> --oauth-config oauth.json`, then run `malm secrets authorize <name>` yourself in the background, show the user the link it prints, and poll it (`--poll`) until they have approved in their browser. Use `interface.auth` `{ "header": "Authorization", "key_env": "<NAME>", "prefix": "Bearer " }` and an `env` entry `{ "secret": "<name>" }`. If a trial stops with `SECRET_RECONNECT_REQUIRED`, run `malm secrets replace <name>` and `malm secrets authorize <name>` again, then `malm eval setup --refresh-secrets`.
- **Other browser sign-in:** not supported yet. Say so, and check whether the product also offers an API key or token.
- A plugin eval cannot use trial secrets.

Agent model keys are a different thing: see [model access and sandboxes](model-access-and-sandboxes.md).
