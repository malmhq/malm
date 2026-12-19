# Inputs

Read this when a script, a scenario directory or a local source needs files.

- Setup uploads only `source.path` by itself. List every other file a `setup` script or `preparation` needs, relative to the directory of `eval.json`.
- Either `--input-manifest ./inputs.json` with `{ "files": ["fixtures/example.json"] }` (the manifest path is relative to the current directory, its entries to `eval.json`), or repeat `--input <path>`. Do not combine them.
- A directory path is rejected: list its files. Directories, `.env`, `.git`, login or credential files and links cannot be inputs.
- A `local` source file must be a raw 64-bit Linux ELF executable. Scripts, archives and macOS binaries fail with `PREPARATION_LOCAL_SOURCE_INVALID`.
- Never migrate a local `.env` file wholesale.
