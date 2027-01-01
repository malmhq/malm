<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/malm-tile-lockup-dark.svg">
    <img alt="malm" src="docs/assets/malm-tile-lockup-light.svg" height="88">
  </picture>
</p>

<h3 align="center">Agents are users too.</h3>

<p align="center">
  <a href="https://github.com/malmhq/malm/actions/workflows/quality.yml"><img alt="Checks run with GitHub Actions" src="https://img.shields.io/badge/checks-GitHub%20Actions-5369D8?style=flat-square&labelColor=2D2D2D&logo=githubactions&logoColor=white"></a>
  <a href="LICENSE"><img alt="License Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-B74747?style=flat-square&labelColor=2D2D2D"></a>
  <a href="https://www.npmjs.com/package/@malmhq/malm"><img alt="npm @malmhq/malm" src="https://img.shields.io/npm/v/@malmhq/malm?style=flat-square&labelColor=2D2D2D&color=A1D0F9"></a>
</p>

<p align="center">
  <a href="https://docs.malmhq.com/">Docs</a> |
  <a href="https://docs.malmhq.com/getting-started">Quickstart</a> |
  <a href="https://malmhq.com/">Website</a>
</p>

Malm is open-source evals for AI agents. It gives agents like Claude Code, Codex and OpenCode real tasks with your product, records every command and tool call, and shows where they get stuck.

What Malm includes:

- **Evals** for your CLI, MCP server, plugin or docs, described in one `eval.json`.
- **Reports** that grade each task from the recorded evidence, never from what the agent says it did.
- **The Malm plugin**, with Skills that help your coding agent set up, run and read evals.

Open source under Apache 2.0. Runs on your own machine.

## Get started

To let your coding agent do it, follow [the setup flow](https://docs.malmhq.com/getting-started#let-your-agent-set-it-up).

No server of your own? Try [Malm Cloud](https://docs.malmhq.com/guides/malm-cloud). To run your own server:

You need:

- macOS or glibc Linux
- Node.js 22.14+
- Git
- Docker Desktop, OrbStack or Colima, with 6 GiB of memory
- A Claude, ChatGPT or OpenCode Go plan, or an Anthropic, OpenAI, DeepSeek or OpenCode Go API key, before your first run

Install the CLI and start a local server:

```sh
npm install -g @malmhq/malm@latest
malm server up
```

`server up` asks nothing. It saves the web UI password for `admin@malm.local` to `~/.malm/server/admin-password`. The CLI is ready to use.

Before your first run, save the login for each agent's plan: `malm ai-providers add claude-plan` (or `chatgpt-plan`, `opencode-go-plan`). With an API key instead, add the organization's model secret: `malm secrets add anthropic --use model --from-env ANTHROPIC_API_KEY`. It also accepts `openai`, `deepseek` and `opencode-go`. `opencode-go` takes a key from the OpenCode console and bills your OpenCode Go subscription.

Trials run in local Docker by default. To run them in a hosted sandbox instead, store its key and select it:

```sh
malm secrets add e2b --use sandbox --from-env E2B_API_KEY
malm sandboxes use e2b --secret e2b
```

For SlashInfra, run the same two commands with `slashinfra` and `SI_API_KEY` ([steps](docs/site/reference/sandbox-providers/slashinfra.mdx)). Every other hosted provider has its own page in [`docs/site/reference/sandbox-providers/`](docs/site/reference/sandbox-providers).

**Linux:** Ubuntu's apt Node is too old: use [nodejs.org](https://nodejs.org)
or nvm, and run `sudo apt install libatomic1 docker.io docker-compose-v2`. Then run
`sudo usermod -aG docker $USER` and log in again.

The [Quickstart](https://docs.malmhq.com/getting-started) walks through your
first eval.

## Learn more

- [Documentation](https://docs.malmhq.com/)
- [Website](https://malmhq.com/) and [published evaluations](https://malmhq.com/evaluations) of real products

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md), [GOVERNANCE.md](GOVERNANCE.md) and,
if you use AI tools, [AI_POLICY.md](AI_POLICY.md). Share
[ideas](https://github.com/malmhq/malm/discussions/categories/ideas),
raise [issues](https://github.com/malmhq/malm/issues) or open a pull
request.

## License

Malm is licensed under the [Apache License 2.0](LICENSE). The docs in `docs/` are licensed under [CC-BY-4.0](docs/LICENSE). Copyright 2026 Malm Wealth Oy. Each first-party package's `license` field says `Apache-2.0`; CI checks these fields and the licenses of shipped dependencies (see [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md)).
