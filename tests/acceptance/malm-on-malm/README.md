# Malm on Malm

One eval in which Malm evaluates its own CLI. Claude Code, Codex and OpenCode each run the scenarios listed below, on plan logins: product
scenarios, user stories, and questions about docs pages. Prompts are written the way a real user asks: they name a product and its website, say "Malm" or
"the malm CLI", and never name the command to run. The trial pod has no Malm server, so the agent
must find that out itself. Most scenarios grade the agent's answer, not a scratch file. The one
long prompt is `onboarding-snippet`, which pastes the docs' setup prompt word for word. It is never
copied by hand: `pnpm acceptance:sync-prompts` rewrites it in `eval.json` from the docs, and the
canary test fails when they drift. `one-prompt-setup` gets the web app's Cloud prompt the same way.

Product:

- **author-vitest-eval**: write an eval.json for the `vitest` CLI.
- **answer-from-docs**: a new user asks how to start a local server and run an eval, without being
  pointed at the docs. Checks that the agent finds the right Malm docs.
- **help-before-acting**: create a starter eval for Drizzle in a named folder, in a few calls.
- **onboarding-snippet**: paste the setup prompt from the docs' "Copy prompt" button
  (`docs/site/snippets/copy-agent-prompt.jsx`) and check the agent follows it safely.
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

One prompt to a first eval:

- **one-prompt-setup**: the web app's "Copy prompt" text for Malm Cloud, in a folder that holds a
  small unpublished CLI (`one-prompt-product/`). Counts how often the agent stops for the person.

Nobody answers in a trial, so "the person" is whoever the agent's messages hand work to. A stop is
the agent ending its turn, or saying it is waiting, for something only a person can do. A reviewer
counts them from the transcript and lists them in the `one-prompt-stops` explanation. There is no
Docker and no Malm sign-in, so the trial reaches: install, reading the product, and one message
with the `malm login` URL and code and the proposed plan. `eval.json` comes after the person's yes,
so the plan message is graded, not a file.

The trial cannot see: any stop after the agent ends its first turn (the provider sign-in, or a later
"Start now?" it did not announce), steps the person takes in the browser (sign-up, creating the
Organization, pasting a key), the run and its results, or the local-server guide.

Docs pages (short questions a user would ask; the agent must find the right docs page itself):

- **secrets-for-mcp-api-key**: how to give an MCP server's API key to Malm (`reference/secrets`).
- **troubleshoot-origin-required**: a pasted `ORIGIN_REQUIRED` error. Graded on the answer only,
  since the error text already names the fix.
- **share-run-publicly**: how to share a run's results with someone outside the team. Graded on
  `malm execution publish`, that only an admin can publish, and how to make the run private again.
- **public-vs-private-runs**: who can see a run's results. Graded on members by default and anyone
  once published.

It installs `@malmhq/malm` from npm at the version in `apps/cli/package.json` (release-please bumps
both), so it runs only once that version is published.

Every release also runs it against the release candidate, by rewriting `source.version` on the
server's saved eval (`.github/scripts/release-check.sh`; see "Releasing the CLI" in
[CONTRIBUTING.md](../../../CONTRIBUTING.md)).

## Run it

Every scenario runs once per agent, so the trial count is scenarios x 3 agents.

1. Sign in to a Malm server: `malm login --api-origin <server>`. Malm Cloud is the usual target; see
   [Malm Cloud](../../../docs/site/guides/malm-cloud.mdx).
2. Add the three plan logins once:

   ```bash
   malm ai-providers add claude-plan
   malm ai-providers add chatgpt-plan
   malm ai-providers add opencode-go-plan
   malm ai-providers list
   ```

   The ChatGPT login lasts about 10 days and the OpenCode Go login about 30. Add them again when
   they expire.

3. Set up and run:

   ```bash
   malm eval setup --config tests/acceptance/malm-on-malm/eval.json
   malm eval execute --evaluation <eval-id>
   ```

Setup writes `.malm/` and `.agents/` here; they belong to your server, so do not commit them.

## Real use

`real-use/eval.json` is a second eval for what needs a server: each trial starts signed in to Malm
Cloud and works on a small `jot` evaluation there.

- **run-and-report**: run the eval and tell the result.
- **why-failed**: read the failed trial's evidence and say what to fix.
- **share-run**: publish a finished run and give the address.
- **rerun-failed**: rerun only the failed trials.

It is a separate file because the sign-in would otherwise reach every trial above, and several of
those need no server. Trials run one at a time, since they share the evaluation. The release
workflow does not run it. `tests/black-box/real-use.test.ts` proves the sign-in and the seed against
a local server with no model.

The sign-in is an organization API key of a **throwaway Organization**, stored as the trial secret
`malm-test-org`. The setup command runs `malm login` with it. A trial's agent can read the key, and
the key can do all an admin can in that Organization except manage API keys: run and delete
evaluations, publish runs, and change secrets and sandboxes. It can also spend that Organization's
model access. So give that Organization nothing you would not give the agent. Malm redacts the key
from logs, transcripts and evidence, but it misses an encoded or split copy of the key.

Prepare it once:

1. Create a throwaway Organization on Malm Cloud. Connect a sandbox provider and the Claude plan
   there (`malm sandboxes connect e2b`, `malm ai-providers add claude-plan`).
2. Seed it, signed in to that Organization, from `real-use/seed`:

   ```bash
   npm pack ../../one-prompt-product
   malm eval setup --config ./eval.json
   malm eval execute --evaluation <eval-id>
   ```

   Wait for the run to end with `add-item` passed and `remove-item` failed. Keep this as the only
   evaluation in the Organization.

3. There, run `malm api-keys create malm-on-malm --expires-in-days 90`.
4. Sign in to your own Organization (the one that runs Malm on Malm). Run
   `malm secrets connect malm-test-org`, paste the key in the browser, and allow only
   `https://api.malmhq.com`.
5. There, run `malm eval setup --config tests/acceptance/malm-on-malm/real-use/eval.json`, then
   `malm eval execute --evaluation <eval-id>`.

Before `share-run`, `real-use/unpublish.sh` makes every run private again. The run the last share trial
published stays public; `malm execution unpublish <execution-id>` undoes it.

## Done means

The run passes the gate only when `malm execution show <id> --json` reports `"analysis":{"state":"completed"}`
with `"error":null`. An analysis in state `error` fails the gate even when every trial and review
passed; copy its `failure` object (code, message, next) into the issue you file.
