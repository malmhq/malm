---
name: malm-eval-setup
description: Interview the user, then author or repair a Malm eval.json and requirements, and synchronize it with the Malm server. Use for missing or invalid configuration; use malm-evaluation for execution, observation and results.
---

# Set up an eval

The outcome is a valid eval definition on the Malm server with its returned eval ID. The guide with full examples per interface is https://docs.malmhq.com/guides/set-up-an-eval.md. Setup does not run a trial or prove live model access.

Read [the generated configuration schema](references/eval-config.schema.json) for exact fields and structure. The runtime schema remains authoritative, including server restrictions that JSON Schema cannot fully express. The `setup --init` starter is a template with placeholder company, MCP server and tool names plus one scenario and observable success criteria; replace them with the user's own target. The starter runs Claude Code; the organization needs an `anthropic` `model` secret or a Claude plan, and the MCP URL and tool name are placeholders to replace. Initialization makes no model calls, but execution may incur charges.

The `$schema` key is the only version marker; `$schema` points at `https://docs.malmhq.com/schemas/eval/v1.json`. It is an authoring hint: synchronization keeps it in your file and strips it from the stored definition. Never write a `schema_version` key.

Before the first step, run `malm server status`; if `malm` is missing or rejects the command, follow [the CLI management Skill](../malm-cli-management/SKILL.md).

1. Interview the user a few questions at a time, offering sensible defaults, and never invent answers:
   - the company and product;
   - the agent interface: a CLI, an MCP server (remote URL, or a local stdio command from npm or PyPI) or a plugin (from npm, a public Git commit, a Claude Code marketplace commit or a folder next to `eval.json`) whose `format` matches every agent: `claude` for Claude Code, `codex` or `agent-plugins` for Codex, `opencode` (optional `entry`) for OpenCode;
   - where it comes from: package and exact version (npm or PyPI), a download URL with its sha256, or a local file, which must be a raw 64-bit Linux ELF executable (scripts, archives and macOS binaries are rejected with `PREPARATION_LOCAL_SOURCE_INVALID`);
   - which agents to compare under `agents.trials`: `claude`, `codex`, `opencode`, and how each pays: `auth` `{ "kind": "api-key", "key_env": "ANTHROPIC_API_KEY" }` (or `OPENAI_API_KEY`, `DEEPSEEK_API_KEY`, `OPENCODE_API_KEY`), `{ "kind": "claude-plan" }` for Claude Code `{ "kind": "chatgpt-plan" }` for Codex, or `{ "kind": "opencode-go-plan" }` for OpenCode on an `opencode-go/...` model (the user runs `malm ai-providers add opencode-go-plan` in their own terminal). Choose the `model` in `eval.json`. An OpenCode model must start with `anthropic/`, `openai/`, `deepseek/` or `opencode-go/`, and that prefix picks the model secret; `OPENCODE_API_KEY` goes with `opencode-go`. A plan is used only when eval.json names it, and it runs on any sandbox: the login is delivered into the sandbox, so the agent can read it, and `eval execute --dry-run` warns about it. Optional `agents.reviewer` and `agents.analyst` take the same shape;
   - 1 to 3 tasks in a real user's words, and how to tell each one succeeded;
   - repetitions (1 for a first run) and concurrency;
   - how the product's interface authenticates (see [Product authentication](#product-authentication)).
     Before writing checks, look up the interface's real commands, flags or tools from its help, README or tool list; do not guess them. If the tool is not installed here, run it once with `npx <package> --help` or read its docs page, and say which you used. Read the user's product evidence and define bounded scenarios. Requirements should verify observable interface behavior; keep deterministic checks (`cli` with `prefix`, `exit_code`, `output_contains`; `mcp`; `file`; `sequence`; `call-limit`) separate from expectations, which a separate model reviews. When order matters, such as searching before reading, add a `sequence` requirement instead of only listing both tools. A step that installs or configures the interface inside every trial goes in the top-level `setup` list, which runs after Malm installs `source` and before the agent, as root, with the trial's own secrets. A step that prepares one scenario's workspace goes in that scenario's `preparation.script`. Setup uploads only `source.path` by itself, so list every file a script needs as an input (step 4).
2. Use `malm eval setup --init` only to explicitly create the local starter and install project Skills. It is offline and refuses existing configurations. For an existing or custom evaluation, author the file directly; ordinary setup repairs Skills only after a configuration exists. Author eval.json with its human-readable `name`; it has no ID field; setup records the server-generated UUID in `.malm/eval.lock.json` after synchronization. Never invent product capabilities or silently weaken requirements to pass.
3. For an `api-key` agent, declare its `key_env` in `env` as `{ "kind": "env", "from_env": "NAME" }` but never supply a provider key: the organization's `model` secret, named after the provider (`anthropic`, `openai`, `deepseek` or `opencode-go`; `opencode-go` bills the user's OpenCode Go subscription), supplies it. A plan agent needs no `env` entry, and an unused one fails as `is not a Secret`. Never put a credential value in eval.json, on a command line or in chat, and never migrate a local `.env` file wholesale.
4. Select inputs explicitly, relative to the configuration directory. Use `--input-manifest ./inputs.json` with `{ "files": ["fixtures/example.json"] }`, or repeat `--input <path>`. Do not combine them. The manifest path is relative to cwd; its entries are relative to eval.json, not to the manifest. A declared `local` source file is also included. Directories, `.env`, `.git`, login or credential files and links are not an upload workflow.
5. Check the file offline with `malm format --check ./eval.json`; it lists each invalid path and needs no server. For first access, follow [the CLI management Skill](../malm-cli-management/SKILL.md): sign in and run `malm whoami`. Then show the user the file, and after their review synchronize it:

```sh
malm --json eval setup --config ./eval.json --input-manifest ./inputs.json
```

Retain the returned eval ID and the `.malm/eval.lock.json` entry (committed with `eval.json`); `eval.json` is never rewritten. If setup reports `SETUP_CONFLICT`, stop and show the user the error and `malm eval show --evaluation <id>`; never overwrite the stored definition. Use `malm eval list` to find an existing evaluation.

An uncertain setup retains a `.malm/<config>.lock.pending` file beside the configuration. Repeat exactly the same configuration and inputs with `malm eval setup --resume`. If creation lost its response, use `malm eval list` to find the existing definition and add `--evaluation <id>`; never create a replacement automatically. Do not edit or delete the lock or pending files to bypass recovery checks, and do not resume after a `SETUP_CONFLICT`.

Errors identify the failed stage and safe field/file when known. Follow structured `next_action.argv` in its `cwd`; keep the same origin and organization.

Setup reports `synchronized`, meaning the configuration and declared inputs were stored, not that execution credentials or capacity are proven. After setup succeeds, hand off to `malm-evaluation` to preview the saved revision and obtain authorization for execution. Setup does not install or launch containers.

## Product authentication

Before writing eval.json, find out how the product's interface authenticates: read its docs, then confirm with the user.

- **No authentication:** nothing to configure.
- **API key or token for the product's CLI or MCP server (remote, or local stdio, which reads it as an environment variable):** the user creates the key in the product, read-only or with the fewest permissions the tasks need. Give them this command to run in their own terminal; it asks for the key at a hidden prompt: `malm secrets add <name> --use trial --destination <product origin>`. Reference it in `env` as `{ "secret": "<name>" }` (see https://docs.malmhq.com/reference/secrets). Always tell the user this exact command and that the product needs an account and key. For `mcp-http`, also set `interface.auth` with `header`, `key_env` (that env name) and `prefix`, and use the server's origin only (for example `https://mcp.example.com`, while `interface.url` is the full MCP URL) as the destination; Codex accepts only `Authorization` with `Bearer ` or no prefix. Then run `malm eval setup`. The agent process can read the key during a trial; Malm redacts it from logs, transcripts and evidence. After the user rotates the key, they run `malm secrets replace <name>` in their own terminal; then run `malm eval setup --refresh-secrets`. Never ask for, read, print or write the key, and never put it in eval.json.
- **OAuth for a remote MCP server:** write a non-secret `oauth.json` (`{ "type": "oauth2", "flow": "authorization_code", "resource": "<MCP URL>" }`), then ask the user to run, in their own terminal, `malm secrets add <name> --use trial --destination <MCP origin> --oauth-config oauth.json` and `malm secrets authorize <name>`, and to approve in their own browser. Never run the sign-in yourself. Pass the token with `interface.auth` `{ "header": "Authorization", "key_env": "<NAME>", "prefix": "Bearer " }`; the `resource` in `oauth.json` must equal `interface.url` exactly. Add an `env` entry `{ "secret": "<name>" }`. The agent process can read the token during a trial; Malm redacts it from logs, transcripts and evidence. If a trial stops with `SECRET_RECONNECT_REQUIRED`, the user runs `malm secrets replace <name>` and `malm secrets authorize <name>` again; then run `malm eval setup --refresh-secrets`.
- **Other browser sign-in:** stop and tell the user this product's sign-in isn't supported yet. Check whether the product also offers an API key or token.
- **Agent model keys** are separate: they are the server's provider keys. An uploaded plan login replaces the key on any sandbox, delivered into it with a warning. See [the CLI management Skill](../malm-cli-management/SKILL.md).

## Before finishing

Whenever `eval.json` references any `{ "secret": "<name>" }` entry, state in your final reply that the product needs an account and key, and include the exact `malm secrets add <name> --use trial --destination <origin>` command for the user to run in their own terminal.
