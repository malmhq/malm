# jot

A to-do list in your terminal, by Acorn Labs. A shell script: no dependencies and no account.

```bash
npm install -g .
jot add "Buy milk"
jot list
jot done 1
```

Items are saved in `.jot` in the current folder; set `JOT_FILE` to use another file. `jot` is not
published to npm.
