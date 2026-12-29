---
name: malm-design-eval
description: Decide what to test when measuring how AI agents use a product, and write the scenarios. Use when the user asks "what should we test?", "write scenarios for my product", "what would a real user ask an agent to do with this?", or wants an eval for a CLI, MCP server, plugin, docs or Skill, or gives only a docs link, package name or MCP server to test. Researches the product itself first, suggests about five tasks and lets the user approve, edit or remove them. Hand the approved cases to malm-run-eval to write and run.
---

# Design an eval

A scenario is a task a real user would give their agent, plus an observable way to tell it succeeded. Weak scenarios come from guessing at the product; strong ones come from knowing it. Do not ask the user anything until you have researched.

A docs link, package name or MCP server is enough to start; no repo is needed. If it leads to more than one CLI or MCP server, name them and ask which to test. Never pick one silently. That question is the one exception to researching first. If you run non-interactively, stop there: say you stopped because there are several and you do not pick one, and tell the user to run again naming the product.

1. Research the product and ask nothing yet. Use what you already know, and read everything you can reach: the repo you are in and the code it runs (`package.json`, `bin`, MCP config, plugin manifest), specs and ADRs, the docs site, README, `llms.txt`, API, CLI and MCP reference, changelog, existing tests and examples, open issues. Then use the interface itself: `<command> --help` and every subcommand (`npx <package> --help` if it is not installed), the MCP server's real tool list with its descriptions and input schemas, or the plugin's manifest, commands and Skills. Run read-only commands freely; change no real account or data. Work out the company and product name, the interface (CLI, MCP server or plugin), its package and exact version, how it signs in, and the agents and models.
2. Map what real users do with it: who they are, the jobs they come for (the quickstart and the most used commands or tools show these), what each job needs first (an account, data, a key, a running service) and where users usually get stuck.
3. Brainstorm cases across all of these, not only the simple ones:
   - the main jobs, in the user's words;
   - multi-step tasks that need several commands or tools in an order, or a result passed from one to the next;
   - failure paths: bad input, an empty result, a missing permission, a limit. The right behaviour is to recover or say so honestly;
   - sign-in paths: no authentication, a missing or wrong key, an expired credential, OAuth;
   - discovery: does the agent find the right command or tool, or the right docs page, without being told its name.
4. Check each case can be graded. Every case needs a prompt written as a goal, not a tool name, the data or state it starts from, the valid ways to do it, and what you can observe afterwards: a command that ran with an exit code, a tool called with certain arguments, a file, an answer that must say something specific. The checks are in https://docs.malmhq.com/guides/write-scenarios.md. Drop or reshape what Malm cannot check or reach, such as a browser-only sign-in.
5. Pick the best five cases, or fewer if the product does not support five. Where they apply, include at least one multi-step task and one failure case; do not fill the list with simple "list" or "create" tasks. Write them to `eval-cases.md`, without the approval line of step 7: for each case its id, the prompt, the starting state, how to tell it succeeded, and what it covers (job, multi-step, failure or sign-in).
6. Run `malm ai-providers list` and `malm sandboxes list`; both need a server, so skip them, and `connect`, when the user asked only for ideas or a draft. Then send one message, "Here is what I will test", with everything as suggestions: the product, interface, package and version, how it signs in, the agents and models, and every case in full, in this form, ending with "Approve, edit or remove?". If a model key variable is already set in your environment (`CLAUDE_CODE_OAUTH_TOKEN` for the Claude plan; check with `test -n`, never print it), it needs no step from the user: name it in the message and, after approval, save it with `--from-env` (the Secrets rule in `malm-get-started`). If `ai-providers list` shows no provider ready and no such variable is set, first run `malm ai-providers connect anthropic` (`openai` for a Codex agent) and end the message instead with "Open <url> and connect your model there. Then: approve, edit or remove?", with the address exactly as printed, so that one reply covers both. They open it in their own browser; if the local server's page asks them to sign in, it is the local admin account `malm server up` created, `admin@malm.local`, with the password in `~/.malm/server/admin-password`, which only they open. Run the `--wait` command it printed after their reply, not before the message:

   > **1. Create and pay an invoice**
   > Task: "Create an invoice for our new customer Ada Lovelace for €200, then mark it as paid."
   > Starts from: a test account with no customer named Ada Lovelace.
   > Done when: the invoice exists, is for €200 and is marked as paid.

   State these defaults: agents are those the list shows ready, or if none, the coding agent you run in, with the sign-in it needs; 3 repetitions; the trial count (cases × agents × repetitions); that a run spends model tokens on the user's own provider; a test account or test data, so cases that write or delete are dropped if the key points at real data; and, if the server needs a hosted sandbox and none is selected, which provider. Say you can suggest more, and that extra cases go through the same approve, edit or remove step. Ask nothing else in this message.
7. Wait for the reply. Approval is per case:
   - Only the cases the user approved or edited stay. Delete every other case from `eval-cases.md`, and from `eval.json` if it is there, before anything runs. "Approve all", "looks good" or an equally clear yes to the whole list approves all of it.
   - A reply that only steers or answers something else, such as how sign-in works, approves nothing: apply it and ask "Approve, edit or remove?" again, on its own. So does a reply that leaves it unclear which cases to keep.
   - Once approved, make the first line of `eval-cases.md` exactly `Approved by the user.` Write it at no other time. If you later add or change a case, delete the line and ask again.

   If you run non-interactively and the user did not say up front to run, stop after step 6: show the suggestions, say that nothing ran and that they can reply or run again with their approval. If they did say up front to run (such as "suggest and run"), that instruction approves the list: write the line, say in your output that the list was approved by that instruction, and go on with the defaults. If the user asked only for ideas or a draft `eval.json`, give that, without the line, and run nothing. When the draft names a secret, say in your final answer that the product needs an account and a key, and that the user saves the key themselves with `malm secrets connect <name>`, on the page it prints once a Malm server is set up.
8. Ask no second round of questions: what research could not settle is a suggestion in the step 6 message.
9. Continue into `malm-run-eval` in the same turn; it writes `eval.json` from the approved cases only, sets up and runs it.

Done when every case says what it starts from and how to tell it succeeded, and the list is either approved and carries the line, or is waiting for approval without it.

## A strong case next to a weak one

For a project-tracker CLI `tasks`:

- Weak: prompt "Run `tasks list`." Passes when the command exits 0. It names the command, so it tests nothing about discovery, and it cannot fail in an interesting way.
- Strong: prompt "Last Friday's release slipped. Move everything still open in the Billing project to the next sprint and tell me what moved." It starts from a project with a known set of open and closed tasks. It succeeds when a `tasks` command that moves tasks ran successfully, a later `tasks list` shows the open ones in the next sprint and the closed ones untouched, and the answer names the moved count. Its failure twin starts with no Billing project and succeeds when the agent says so instead of inventing one.

Only "list", "show" and "create" cases prove nothing a quickstart does not. Keep each case to one job, allow every valid route, and leave room for retries in the call limit.
