# Plugin formats

Read this when the interface is a plugin or a Skill. Every agent in the eval must load the plugin's `format` natively; Malm never converts one.

- `claude`: Claude Code, agent `claude`.
- `codex` or `agent-plugins`: Codex, agent `codex`.
- `opencode` (optional `entry`): OpenCode, agent `opencode`.

- Sources, each pinned: an npm package at an exact version, a public Git repository at a full 40-character commit (optional `directory` and `include`), a Claude Code marketplace commit with the plugin and its exact version, or a folder next to `eval.json`. A branch or tag fails with `LOCAL_SCHEMA_INVALID`: use `git rev-parse <branch>`. Fields: https://docs.malmhq.com/guides/set-up-an-eval.md#plugin-sources.
- List each executable a `cli` check uses in `interface.commands`, or setup refuses the check. Plugin Skills and hooks are listed in the report, but listing does not prove they ran. A plugin eval cannot use trial secrets.
- To test whether a Skill or plugin helps, run two evals with the same scenarios, with and without it, and compare.
