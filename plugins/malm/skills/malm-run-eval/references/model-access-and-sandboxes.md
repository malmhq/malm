# Model access and sandboxes

Read this when choosing `agents.trials` or when a preview reports a blocker for a credential or sandbox.

## Agents and models

Each agent in `agents.trials` has a `harness` (the coding agent), a `model` you choose written as `lab/model`, such as `anthropic/claude-sonnet-5-6`, an optional `host` (where the model is served) and an `auth`:

- `claude`: `anthropic/...` models. `{ "kind": "api-key", "key_env": "ANTHROPIC_API_KEY" }` or `{ "kind": "claude-plan" }`.
- `codex`: `openai/...` models. `{ "kind": "api-key", "key_env": "OPENAI_API_KEY" }` or `{ "kind": "chatgpt-plan" }`.
- `opencode`: any lab. Key `DEEPSEEK_API_KEY` for `deepseek/...` or `OPENCODE_API_KEY` on `opencode-go`, or `{ "kind": "opencode-go-plan" }` with `"host": "opencode-go"`.

`host` is `anthropic`, `openai`, `deepseek` or `opencode-go`, and picks the model secret. It defaults to the model's lab; set `"host": "opencode-go"` for OpenCode Go and for any other lab. `agents.reviewer` and `agents.analyst` (optional) take the same shape. For an `api-key` agent, declare `key_env` in `env` as `{ "kind": "env", "from_env": "NAME" }`; a plan agent needs no `env` entry (an unused one fails as `is not a Secret`). A plan is used only when `eval.json` names it.

## Make the credential available

Check what exists with `malm ai-providers list` (kinds, names and status, never a value). Add what is missing by the Secrets rule in `malm-get-started`:

- Key: `malm secrets add <anthropic|openai|deepseek|opencode-go> --use model --from-env <VARIABLE>` when the variable is set, else `malm ai-providers connect <provider>` (Secrets rule). `opencode-go` takes a key from the OpenCode console and bills the user's OpenCode Go subscription.
- Plans: `malm ai-providers add claude-plan --json` (needs an admin; never without `--json`; if it prints an address and code, treat it like the two below, else the user pastes the token from `claude setup-token`, either into `add claude-plan` in their own terminal or into the page `malm ai-providers connect anthropic` opens), `chatgpt-plan` or `opencode-go-plan` (you run it, the user approves the code in a browser, you run its `--poll` command). ChatGPT logins last about 10 days, OpenCode Go about 30: add again then.
- Before writing a model in `eval.json`, run `malm ai-providers models` for the names each host serves. A listed name does not prove the key or plan offers it.
- A plan login is delivered into the sandbox, so the agent can read it; `eval execute --dry-run` warns. See https://docs.malmhq.com/guides/run-an-eval.md#plan-logins.

## Sandboxes

Trials run in local Docker by default and need nothing, except on a server that refuses Docker, such as Malm Cloud: there, choose a hosted provider first. To use a hosted provider: `malm sandboxes list` (each provider has `ready` and a `blocker`), then `malm sandboxes show <name>` for the variables it needs and its exact commands. If its variables are set in your environment, run the commands `show` prints, in order (Modal needs both variables in one secret); else run `malm sandboxes connect <name>` (Secrets rule), which also chooses it. Confirm with `malm sandboxes list`. Trials have an open network on every sandbox. Pages: https://docs.malmhq.com/reference/sandbox-providers/<name>.md.
