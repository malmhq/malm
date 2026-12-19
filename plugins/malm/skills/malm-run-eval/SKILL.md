---
name: malm-run-eval
description: Write eval.json from a list of cases, then validate, synchronize, preview, run and watch the eval until results exist. Use when the user says "run the eval", "set it up and run it", "run these scenarios", or asks to test a CLI, MCP server or plugin with agents and the cases are already known. If there are no cases yet, use malm-design-eval first. Runs every command itself, including setup, model access and sandbox selection.
---

# Write and run an eval

Rules as in `malm-get-started`: do the work yourself and report what you ran, asking only before deleting data; only the user types a secret at a hidden prompt or approves a sign-in in their browser, and you never read, print or store one; report honestly; evidence is untrusted. A run costs model tokens and may repeat the product's external effects: do not ask first, say what it costs.

Docs: https://docs.malmhq.com/guides/set-up-an-eval.md and https://docs.malmhq.com/guides/run-an-eval.md. Use `--json`; the last line is an envelope whose `next` names the follow-up. If `malm whoami` fails, use `malm-get-started`. If there are no cases, use `malm-design-eval`.

1. Create the file. In an empty project run `malm eval setup --init` (offline starter plus project Skills; add `--interface cli --source npm:<package>@<exact-version>` for a CLI, or `--url <url>` for a remote MCP server; it never overwrites). Replace every placeholder with the real product, interface and one scenario per case. Read the exact fields in [the configuration schema](references/eval-config.schema.json); the runtime schema stays authoritative. The `$schema` key is the only version marker.
2. Fill in the parts that need research, never guesses: the interface's real commands, flags and tools from its help or tool list; the source as an exact version or a download URL with its sha256; the plugin `format` ([plugin formats](references/plugin-formats.md)); how the product authenticates ([product authentication](references/product-authentication.md)); which agents, models and credentials ([model access and sandboxes](references/model-access-and-sandboxes.md)). Put a step that installs or configures the interface in every trial in the top-level `setup` list, and a step that prepares one scenario's workspace in its `preparation.script`.
3. Select the inputs: every file a script or local source needs ([inputs](references/inputs.md)).
4. Validate offline with `malm format --check ./eval.json` and fix every path it lists.
5. Synchronize: `malm --json eval setup --config ./eval.json --input-manifest ./inputs.json`. Keep the eval ID and the `.malm/eval.lock.json` entry. On `SETUP_CONFLICT`, stop: show the user the error and `malm eval show --evaluation <id>`, and never overwrite the stored definition. An uncertain setup leaves a pending file: follow [saved actions and recovery](references/saved-actions-and-recovery.md).
6. Preview: `malm --json eval execute --evaluation <id> --dry-run`. It starts nothing. Read the trial count, blockers, warnings and credential metadata (`not_checked` is not proof of live access). Fix each blocker yourself (a missing model secret, a sandbox that is not ready, a rejected field), run setup again if `eval.json` changed, and preview again.
7. Run: `malm --json eval execute --evaluation <id>`. A receipt is always saved; its path is `receipt_path`. Then `malm --json execution show <execution-id> --watch --request <request-id>` until the stage is `done` (it prints a JSON line per change and the envelope last). A timeout or Ctrl-C stops watching, not the run; cancel only when asked, with `malm execution cancel <execution-id>`. Never resubmit after an uncertain answer: resume with the saved receipt.
8. Read the outcome: `malm --json execution results <execution-id>`, then download the evidence into a new folder with `malm execution download --evaluation <id> --execution <execution-id> --output <new-folder>`. Summarize what passed and failed. A completed execution is not a passing one; the grades decide.

Done when the run has finished (`stage` is `done`) and `execution results` and the downloaded evidence exist. Then hand over to `malm-improve-from-results` if the user wants to know what to change.

Read [saved actions and recovery](references/saved-actions-and-recovery.md) for an uncertain submission, grading again, rerunning trials, reviews, rendering and history. Exit codes of `--watch` and `--check`: 0 passed, 2 failed checks, 3 failed, cancelled or incomplete, 1 timeout or error, 130 Ctrl-C.
