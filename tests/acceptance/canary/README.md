# Canary evals

Committed Malm evals, one trial each except `claude-cli-slashinfra` (three), that cover the CLI, MCP and plugin interface kinds with each
agent. The [shared sandbox suite](../sandbox-suite/README.md) runs three of them on local Docker, E2B or
SlashInfra, and `tests/acceptance/canary.test.ts` validates all of them. For one eval that runs all three
agents on Malm itself, see [Malm on Malm](../malm-on-malm/README.md).

To run one by hand against a local server (it spends model tokens and needs Docker with 6 GiB or
more), add the model key as a `model` secret, then set up and execute it:

```bash
malm secrets add anthropic --use model --from-env ANTHROPIC_API_KEY
malm eval setup --config tests/acceptance/canary/evals/claude-cli-npm/eval.json
malm eval execute --evaluation EVAL_ID
```

## Evals

Each folder holds one `eval.json` with one agent, one scenario and one trial, except `claude-cli-slashinfra` (three scenarios).
Names start with the agent; the driver reads it from the name and expects a pass unless the name contains `-fail-`.

- CLI: npm `semver`, PyPI `sqlite-utils`, an uploaded script (`claude-cli-local`, which also runs a setup script file) and a downloaded `jq`
  with its SHA-256 (`claude-cli-download`). The jq URL is the arm64 build, so run on an arm64 host or
  change the URL and checksum.
- `claude-cli-docker`: `environment.docker`, with a setup command that starts Postgres in Docker for the
  task to query. It needs the E2B or SlashInfra sandbox.
- `claude-cli-slashinfra`: the `si` CLI of SlashInfra (a pinned release binary, Linux x64 for the
  sandbox providers; on an arm64 Docker host swap in the `si-linux-arm64` URL and checksum) with three
  scenarios: run code with `si exec`, run a 60 second job with `si job`, and share a page with
  `si port open --public`. Each deletes its SVM. It sets `SI_API_KEY` from a trial secret, so add one
  first: `malm secrets add slashinfra-trial --use trial --destination https://auth.slashinfra.com --from-env SI_API_KEY`.
  It runs on the Claude plan (`malm ai-providers add claude-plan`, uploaded to the server) and creates real SVMs in the key's project.
- `mcp-http`: Microsoft Learn MCP, for each agent.
- `claude-mcp-http-auth`: the same server with a key header (`interface.auth`), so the agent must reach the real URL with the key. Set `DEMO_TOKEN` to any dummy value when you run `malm eval setup`; the sandbox suite does not run it.
- `mcp-stdio`: the npm `sequential-thinking` server for each agent and the PyPI `mcp-server-time`
  server for Claude. Both only compute; neither writes to its install directory.
- Plugins, each in its own format: `claude-plugin` (`@faircopy/plugin`), `codex-plugin`
  (`@tanaab/codex-tools`), `codex-plugin-agent-plugins` (`@klingai/plugin-global`, `agent-plugins`
  format) and `opencode-plugin` (`@tarquinen/opencode-dcp`).
- Claude plugin sources besides npm: `claude-plugin-git` (a pinned commit of Anthropic's public
  plugin repository), `claude-plugin-marketplace` (a plugin from that repository's Claude Code
  marketplace at the same commit) and `claude-plugin-folder` (a plugin folder next to `eval.json`).
- Must fail: `claude-fail-call-limit` runs three calls against a limit of one;
  `claude-fail-sequence` asks for the opposite of the order its `sequence` requires.

`tests/acceptance/canary.test.ts` validates every `eval.json` against the setup schema and checks
the matrix coverage. It runs in the normal test suite and needs neither Docker nor keys.
