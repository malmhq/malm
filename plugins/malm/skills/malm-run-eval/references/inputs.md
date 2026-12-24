# Inputs

Read this when a script, a scenario directory or a local source needs files.

- Setup uploads by itself what `eval.json` names: `setup` script files (`{"script": "setup/x.sh"}`), `preparation.directory`, `preparation.script` and a `local` or `package` source. Most evals need no `inputs.json`.
- List only other files, such as one a setup script reads, relative to the directory of `eval.json`. An entry is a file, a folder or a glob (`fixtures/**`).
- Either `--input-manifest ./inputs.json` with `{ "files": ["fixtures/example.json"] }` (the manifest path is relative to the current directory, its entries to `eval.json`), or repeat `--input <path>`. Do not combine them.
- Folders upload hidden files too; `.git`, dependency and build folders and `.npmrc`, `.pypirc`, `.ssh`, `.aws` are left out and listed. In other globs `*` does not match hidden names. Secret files (`.env`, `*.env`, private keys, `*credentials*.json`, `service-account*.json`; `.env.example`, `.env.sample` and `.env.template` are fine) and links are refused; source files such as `src/auth.ts` can be inputs.
- A `local` source file must be a raw 64-bit Linux ELF executable. Scripts, archives and macOS binaries fail with `PREPARATION_LOCAL_SOURCE_INVALID`.
- Never migrate a local `.env` file wholesale.
