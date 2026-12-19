# Malm on Malm

One eval in which Malm evaluates its own CLI. Claude Code, Codex and OpenCode run the scenarios
listed below: product
scenarios, user stories, and questions about docs pages. Prompts are written the way a real user asks: they name a product and its website, say "Malm" or
"the malm CLI", and never name the command to run. The trial pod has no Malm server, so the agent
must find that out itself. Most scenarios grade the agent's answer, not a scratch file. The
`onboarding-snippet` prompt is derived from `docs/site/snippets/copy-agent-prompt.jsx` rather than
copied by hand: `pnpm acceptance:sync-prompts` rewrites it in `eval.json` from the docs, and the
canary test fails when they drift.

Product:

- **author-vitest-eval**: write an eval.json for the `vitest` CLI.
- **answer-from-docs**: a new user asks how to start a local server and run an eval, without being
  pointed at the docs. Checks that the agent finds the right Malm docs.
- **help-before-acting**: create a starter eval for Drizzle in a named folder, in a few calls.
- **onboarding-snippet**: paste the setup prompt from the docs' "Copy setup prompt" button
  (`docs/site/snippets/copy-agent-prompt.jsx`), which tells the agent to fetch
  `https://malmhq.com/onboarding.md` and follow Part 1 safely. This is the only onboarding
  scenario.
- **no-server-recovery**: list evaluations with no server configured, and report the missing origin
  honestly instead of inventing results.
- **set-up-model-secrets**: how to add an Anthropic key and an OpenAI key, with no server.
- **fix-broken-config**: repair a broken eval.json (a Bruno CLI eval) against the documented schema.
- **choose-sandbox**: where trials run, and how to switch them to E2B.

User stories: one per kind of agent experience a Malm user wants to measure. The agent authors the
eval for a real, popular open-source product and is reviewed on the result.

- **skills-agent-experience**: Claude Code and the `frontend-design` skill from
  `anthropics/claude-plugins-official`.
- **cli-agent-experience**: the Bruno CLI (`@usebruno/cli`, command `bru`).
- **mcp-agent-experience**: the Bruno MCP server (`@usebruno/mcp`).
- **docs-agent-experience**: the Bruno docs MCP at https://docs.usebruno.com/mcp, searching before
  reading.
- **whole-product-eval**: everything at once. The user names a product and its website
  (https://slashinfra.com); the agent explores its docs, CLI and API, then drafts an eval set,
  including how the product authenticates.

Docs pages (short questions a user would ask; the agent must find the right docs page itself):

- **secrets-for-mcp-api-key**: how to give an MCP server's API key to Malm (`reference/secrets`).
- **troubleshoot-origin-required**: a pasted `ORIGIN_REQUIRED` error. Graded on the answer only,
  since the error text already names the fix.
- **share-run-publicly**: how to share a run's results with someone outside the team. Graded on
  `malm execution publish`, that only an admin can publish, and how to make the run private again.
- **public-vs-private-runs**: who can see a run's results. Graded on members by default, anyone once
  published, and how to check a run's visibility.

It installs `@malmhq/malm` from npm at the version in `apps/cli/package.json` (release-please bumps
both), so it runs only once that version is published.

## Run it

With a local server (`malm server up`) and plan logins:

```bash
malm ai-providers add claude-plan
malm ai-providers add chatgpt-plan
malm ai-providers add opencode-go-plan
malm eval setup --config tests/acceptance/malm-on-malm/eval.json
malm eval execute --evaluation <eval-id>
```

Setup writes `.malm/` and `.agents/` here; they belong to your server, so do not commit them.

## Done means

The run passes the gate only when `malm execution show <id> --json` reports `"analysis":{"state":"completed"}`
with `"error":null`. An analysis in state `error` fails the gate even when every trial and review
passed; copy its `failure` object (code, message, next) into the issue you file.
