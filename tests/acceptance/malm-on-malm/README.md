# Malm on Malm

One eval in which Malm evaluates its own CLI. Claude Code, Codex and OpenCode each run 18
scenarios: nine on the product itself, one for each of six user stories, and the three "Ask your
agent to do this" prompts from the docs, pasted word for word.

Product:

- **author-vitest-eval**: write an eval.json for the `vitest` CLI.
- **answer-from-docs**: answer a new user's question from https://docs.malmhq.com and `malm --help`.
- **help-before-acting**: create a starter eval in a few calls.
- **first-run-onboarding**: check what Malm has set up in a new project, install its Skills, and
  say what is still needed before a first eval.
- **no-server-recovery**: list evaluations with no server configured, and report the missing origin
  honestly instead of inventing results.
- **server-lifecycle**: check whether a local server is running without starting one, and give the
  commands to start it, read its logs, stop it and wipe it.
- **set-up-model-secrets**: write the exact `malm secrets add <provider> --use model` commands for
  an Anthropic key and an OpenAI key, with no server.
- **readiness-check**: report only what is missing before an eval can run, and who must act.
- **fix-broken-config**: repair a broken eval.json with the CLI's validation.

Prompts are short asks a user would type; none tells the agent which commands to use, and the sandbox
has no server, so the agent must find that out itself.

User stories (the agent authors the eval for each story and is reviewed on the result):

- **story-1-docs-eval**: check that agents answer from the docs MCP, searching before reading.
- **story-2-must-pass-suite**: a must-pass docs suite and how to re-run it after a change.
- **story-3-measure-mcp**: measure three agents on an MCP server, with repetitions.
- **story-4-with-and-without**: the same task with and without the Malm Skills.
- **story-5-order-and-cap**: a call order and a call cap.
- **story-6-build-and-run-app**: build and run a small app, and check its output.

Docs prompts (the docs' copy-paste prompt plus a line of user context, since no user answers):

- **docs-prompt-set-up-an-eval**: `guides/set-up-an-eval`, with the interview answers given up front.
- **docs-prompt-secrets**: `reference/secrets`, for an MCP server that needs an API key.
- **docs-prompt-troubleshooting**: `reference/troubleshooting`, with a pasted `ORIGIN_REQUIRED` error.

It installs the published `@malmhq/malm` at the exact version in `eval.json`, which is the CLI version in `apps/cli/package.json`.

## Run it

With a local server (`malm server up`) and a `model` secret for each provider:

```bash
malm secrets add anthropic --use model --from-env ANTHROPIC_API_KEY   # Claude Code
malm secrets add openai --use model --from-env OPENAI_API_KEY         # Codex
malm secrets add deepseek --use model --from-env DEEPSEEK_API_KEY     # OpenCode
malm eval setup --config tests/acceptance/malm-on-malm/eval.json
malm eval execute --evaluation EVAL_ID
```
