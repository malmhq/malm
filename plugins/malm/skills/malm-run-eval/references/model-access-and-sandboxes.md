# Model access and sandboxes

Read this when choosing `agents.trials` or when a preview reports a blocker for a credential or sandbox.

## Agents and models

Each agent in `agents.trials` has a `kind`, a `model` you choose, and an `auth`:

- `claude`: `{ "kind": "api-key", "key_env": "ANTHROPIC_API_KEY" }` or `{ "kind": "claude-plan" }`.
- `codex`: `{ "kind": "api-key", "key_env": "OPENAI_API_KEY" }` or `{ "kind": "chatgpt-plan" }`.
- `opencode`: key `DEEPSEEK_API_KEY` for `deepseek/...` or `OPENCODE_API_KEY` for `opencode-go/...`, or `{ "kind": "opencode-go-plan" }` for an `opencode-go/...` model.

An OpenCode `model` must start with `anthropic/`, `openai/`, `deepseek/` or `opencode-go/`; that prefix picks the model secret. `agents.reviewer` and `agents.analyst` (optional) take the same shape. For an `api-key` agent, declare `key_env` in `env` as `{ "kind": "env", "from_env": "NAME" }`; a plan agent needs no `env` entry (an unused one fails as `is not a Secret`). A plan is used only when `eval.json` names it.

## Make the credential available

Check what exists with `malm ai-providers list` (kinds, names and status, never a value). Add what is missing:

- Key: `malm secrets add <anthropic|openai|deepseek|opencode-go> --use model --from-env <VARIABLE>`. If the variable is set in your environment, run it yourself without printing it; otherwise the user runs it in their own terminal (a hidden prompt). `opencode-go` takes a key from the OpenCode console and bills the user's OpenCode Go subscription.
- Claude plan: `malm ai-providers add claude-plan` (opens `claude setup-token`; the user pastes the token at the hidden prompt, or pass `--from-env`). ChatGPT plan: run `malm ai-providers add chatgpt-plan` yourself; it uploads the Codex login from this machine and the user approves in their browser if `codex login` is needed. OpenCode Go: `malm ai-providers add opencode-go-plan` needs OpenCode installed and an interactive terminal, so the user runs it. Claude and OpenCode Go plans need an organization admin. ChatGPT logins last about 10 days, OpenCode Go about 30: add again then.
- A plan login is delivered into the sandbox, so the agent can read it; `eval execute --dry-run` warns. See https://docs.malmhq.com/guides/run-an-eval.md#plan-logins.

## Sandboxes

Trials run in local Docker by default and need nothing. To use a hosted provider: `malm sandboxes list` (each provider has `ready` and a `blocker`), then `malm sandboxes show <name>` for the variables it needs and its exact commands. Store its key with `malm secrets add <name> --use sandbox` (same rule: run it yourself only if the value is already in an environment variable; otherwise the user types it), then run `malm sandboxes use <name> --secret <secret>` and confirm with `malm sandboxes list`. Trials have an open network on every sandbox. Pages: https://docs.malmhq.com/reference/sandbox-providers/<name>.md.
