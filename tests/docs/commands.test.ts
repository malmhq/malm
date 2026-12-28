import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { createCli } from '../../apps/cli/src/cli.ts';

// The setup Skills and pages tell agents what to run, so every command and flag in them must exist.
// Only code is read: fenced blocks and inline code.
const files = execFileSync(
  'git',
  [
    'ls-files',
    '-z',
    'README.md',
    'apps/cli/README.md',
    'apps/cli/skills/*.md',
    'docs/site/*.mdx',
    'docs/site/llms.txt',
  ],
  { encoding: 'utf8' },
)
  .split('\0')
  // The changelog names commands that older releases had.
  .filter((file) => file !== '' && !file.endsWith('/changelog.mdx'));

const codeIn = (contents: string) => {
  const fence = /^[ \t]*```[^\n]*\n([\s\S]*?)^[ \t]*```/gmu;
  const fenced = [...contents.matchAll(fence)].flatMap((match) =>
    (match[1] ?? '').replaceAll(/\\\n\s*/gu, ' ').split('\n'),
  );
  const inline = [...contents.replaceAll(fence, '').matchAll(/`([^`]+)`/gu)].map((match) =>
    (match[1] ?? '').replaceAll(/\s+/gu, ' '),
  );
  return [...fenced, ...inline].flatMap((code) => {
    const found = /(?:^\s*|\$\()malm (.*)$/u.exec(code);
    return found?.[1] === undefined ? [] : [found[1].split(/\s*(?:[|;&)#]|2?>\s)/u)[0] ?? ''];
  });
};

type Command = ReturnType<typeof createCli>;

// A flag may belong to the command or to one above it.
const optionOf = (command: Command, flag: string): Command['options'][number] | undefined =>
  command.options.find((option) => option.long === flag || option.short === flag) ??
  (command.parent ? optionOf(command.parent, flag) : undefined);

// How many of the following words the flag takes as its value, or the problem with it.
const readFlag = (command: Command, word: string) => {
  const flag = word.split('=')[0] ?? word;
  if (flag === '--help' || flag === '--version') {
    return 0;
  }
  const option = optionOf(command, flag);
  if (option === undefined) {
    return `${command.name()} has no ${word}`;
  }
  return option.required && !word.includes('=') ? 1 : 0;
};

// The command the word leads to; a placeholder or an ellipsis ends the check.
const readWord = (command: Command, word: string) => {
  if (word === 'help' || command.commands.length === 0) {
    return command;
  }
  const next = command.commands.find((item) => item.name() === word);
  if (next !== undefined) {
    return next;
  }
  return /^[a-z]/u.test(word) ? `${command.name()} has no command ${word}` : null;
};

const problemIn = (program: Command, line: string) => {
  let command = program;
  const words = line.split(/\s+/u).filter(Boolean);
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index] ?? '';
    if (/^--?[a-z]/iu.test(word)) {
      const taken = readFlag(command, word);
      if (typeof taken === 'string') {
        return taken;
      }
      index += taken;
      continue;
    }
    const next = readWord(command, word);
    if (next === null || typeof next === 'string') {
      return next;
    }
    command = next;
  }
  return null;
};

test('every malm command and flag in the Skills and setup docs exists in the CLI', () => {
  Object.defineProperty(globalThis, 'MALM_CLI_VERSION', { configurable: true, value: 'fixture' });
  const program = createCli('/unused-package-root');
  const lines = files.flatMap((file) =>
    codeIn(readFileSync(file, 'utf8')).map((line) => ({ file, line })),
  );
  expect(lines.length).toBeGreaterThan(100);
  expect(
    lines.flatMap(({ file, line }) => {
      const problem = problemIn(program, line);
      return problem === null ? [] : [`${file}: malm ${line} (${problem})`];
    }),
  ).toStrictEqual([]);
  expect(problemIn(program, 'eval execute --evaluation ID --start-now')).not.toBeNull();
  expect(problemIn(program, 'ai-providers disconnect')).not.toBeNull();
});
