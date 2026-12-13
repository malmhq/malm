# Evaluation fixtures

Synthetic evaluation inputs for the evaluation tests and for local server runs.

- `pass/` prints `ok`, so its `fixture-output` requirement passes. `fail/` prints `FAILED`, so it
  fails. Both use one Codex agent and feed the tests only; the tests run `project/index.js`
  directly.
- `claude-pass/` and `claude-fail/` use a static Linux executable and one Claude Code agent for a
  local server run with an Anthropic `model` secret or a saved Claude plan login.
- `semver-pass/` installs npm `semver` 7.8.6; one Claude Code trial checks that `semver 1.2.3`
  exits 0 and prints `1.2.3`. It is the fixture for a local server eval that installs
  a package from a registry.

Change `model` in an `eval.json` to a provider your organization holds a `model` secret for. The
[local server guide](../../docs/site/guides/local-server.mdx) covers keys and plan logins.

To run the Claude fixtures on a local Docker Compose server, build their executables with Docker, copy both
folders to scratch space so the relative paths still resolve, then set up and submit each one:

```bash
bash fixtures/local-eval-run/build-claude-fixtures.sh
fixture_dir=$(mktemp -d)
cp -R fixtures/local-eval-run/claude-pass fixtures/local-eval-run/claude-fail "$fixture_dir/"
sed -i.bak '/"evaluation_id"/d' "$fixture_dir"/claude-*/eval.json # setup rejects the test-only id
malm eval setup --config "$fixture_dir/claude-pass/eval.json"
malm eval execute --evaluation <evaluation_id>
malm execution watch --evaluation <evaluation_id> --execution <execution_id>
```

`claude-pass` should pass `fixture-output` and `claude-fail` should fail it. The built binaries
are ignored by Git.
