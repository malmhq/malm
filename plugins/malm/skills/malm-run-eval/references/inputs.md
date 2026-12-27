# Inputs

Read this when a script, a scenario directory or a local source needs files.

- Setup uploads by itself what `eval.json` names: `setup` script files (`{"script": "setup/x.sh"}`), `preparation.directory`, `preparation.script` and a `local` or `package` source. Most evals need no `inputs.json`.
- A string in `eval.json` can come from a file: `{"$file": "../package.json", "pointer": "/version"}`, or without `pointer` the file's text without its final line ending. Use it for a value that must follow its source, such as a version under test. The path is relative to `eval.json`, stays inside the repository and never names a secret or Git-ignored file. After the file changes, run setup again. Setup lists each referenced file and the field that uses it (`data.references` with `--json`); check that list.
- List only other files, such as one a setup script reads, relative to the directory of `eval.json`. An entry is a file, a folder or a glob (`fixtures/**`).
- Either `--input-manifest ./inputs.json` with `{ "files": ["fixtures/example.json"] }` (the manifest path is relative to the current directory, its entries to `eval.json`), or repeat `--input <path>`. Do not combine them.
- In a Git work tree a preparation or input folder or glob uploads only what Git does not ignore (a plugin folder keeps ignored files such as `dist/`); outside one, hidden files are skipped except a few safe ones such as `.gitignore` and `.github/`. Skipped names are listed. Secret-looking files (env files, keys, credential and state files; `.env.example`, `.env.sample` and `.env.template` are fine) and links are refused even when committed; source files such as `src/auth.ts` can be inputs through a folder or glob, but not named alone. With `--json`, the result lists uploaded files in `data.files` and skipped ones in `data.skipped`.
- A `local` source file must be a raw 64-bit Linux ELF executable. Scripts, archives and macOS binaries fail with `PREPARATION_LOCAL_SOURCE_INVALID`.
- Never migrate a local `.env` file wholesale.
