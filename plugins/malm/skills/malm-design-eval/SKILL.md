---
name: malm-design-eval
description: Decide what to test when measuring how AI agents use a product, and write the scenarios. Use when the user asks "what should we test?", "write scenarios for my product", "what would a real user ask an agent to do with this?", or wants an eval for a CLI, MCP server, plugin, docs or Skill. Researches the product itself first, then proposes a broad case list and asks only what research could not answer. Hand the finished cases to malm-run-eval to write and run.
---

# Design an eval

A scenario is a task a real user would give their agent, plus an observable way to tell it succeeded. Weak scenarios come from guessing at the product; strong ones come from knowing it. Do not ask the user anything until you have researched.

1. Research the product before any question. Read everything you can reach: the repo you are in and the code it runs, specs and ADRs, the docs site, README, `llms.txt`, API, CLI and MCP reference, changelog, existing tests and examples, open issues. Then use the interface itself: `<command> --help` and every subcommand (`npx <package> --help` if it is not installed), the MCP server's real tool list with its descriptions and input schemas, or the plugin's manifest, commands and Skills. Run read-only commands freely; change no real account or data.
2. Map what real users do with it: who they are, the jobs they come for (the quickstart and the most used commands or tools show these), what each job needs first (an account, data, a key, a running service) and where users usually get stuck.
3. Brainstorm cases across all of these, not only the simple ones:
   - the main jobs, in the user's words;
   - multi-step tasks that need several commands or tools in an order, or a result passed from one to the next;
   - failure paths: bad input, an empty result, a missing permission, a limit. The right behaviour is to recover or say so honestly;
   - sign-in paths: no authentication, a missing or wrong key, an expired credential, OAuth;
   - discovery: does the agent find the right command or tool, or the right docs page, without being told its name.
4. Check each case can be graded. Every case needs a prompt written as a goal, not a tool name, the data or state it starts from, the valid ways to do it, and what you can observe afterwards: a command that ran with an exit code, a tool called with certain arguments, a file, an answer that must say something specific. The checks are in https://docs.malmhq.com/guides/write-scenarios.md. Drop or reshape what Malm cannot check or reach, such as a browser-only sign-in.
5. Run `malm ai-providers list` first. Then ask the user once, in one message with the proposed case list: only what research could not answer or a choice only they can make (which jobs matter most, how the product signs in), each with a default. State these defaults: agents are those the list shows ready; repetitions 3; a test account or test data, so cases that write or delete are dropped if the key points at real data. If a key or plan login is missing, put its exact command in the same message (see Secrets in `malm-get-started`). If you run non-interactively, continue on the defaults; otherwise wait for this one reply, the only stop before results.
6. Write the case list to `eval-cases.md`: for each case its id, the prompt, the starting state, how to tell it succeeded, and what it covers (job, multi-step, failure or sign-in).
7. Continue into `malm-run-eval` in the same turn; it writes `eval.json` from these cases and runs it. Stop here only if the user asked only for ideas.

Done when a case list exists and every case says how to tell it succeeded.

## A strong case next to a weak one

For a project-tracker CLI `tasks`:

- Weak: prompt "Run `tasks list`." Passes when the command exits 0. It names the command, so it tests nothing about discovery, and it cannot fail in an interesting way.
- Strong: prompt "Last Friday's release slipped. Move everything still open in the Billing project to the next sprint and tell me what moved." It starts from a project with a known set of open and closed tasks. It succeeds when a `tasks` command that moves tasks ran successfully, a later `tasks list` shows the open ones in the next sprint and the closed ones untouched, and the answer names the moved count. Its failure twin starts with no Billing project and succeeds when the agent says so instead of inventing one.

Only "list", "show" and "create" cases prove nothing a quickstart does not. Keep each case to one job, allow every valid route, and leave room for retries in the call limit.
