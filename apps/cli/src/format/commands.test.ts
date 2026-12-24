import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { CliError } from '../errors.ts';
import { formatWorkflowJson } from '../json.ts';
import { evaluationStarter } from '../api-client/evals/setup/starter.ts';

const fileWith = async (text: string): Promise<string> => {
  const path = join(await mkdtemp(join(tmpdir(), 'malm-format-')), 'eval.json');
  await writeFile(path, text);
  return path;
};

test('an invalid eval.json lists each problem with its path and stays unchanged', async () => {
  const text = '{"name":"x","interface":{"kind":"cli","cmd":"bru"}}';
  const path = await fileWith(text);
  const error = await formatWorkflowJson(path).catch((caught: unknown) => caught);
  if (!(error instanceof CliError)) {
    throw new TypeError('Expected a CliError');
  }
  const { code, message, hint, exitCode } = error;
  expect({ code, message, hint, exitCode }).toStrictEqual({
    code: 'INVALID_ARGUMENTS',
    message: [
      'eval.json is not a valid evaluation:',
      'company: Invalid input: expected object, received undefined',
      'interface.command: Invalid input: expected string, received undefined',
      'interface: Unrecognized key: "cmd"',
      'agents: Invalid input: expected object, received undefined',
      'scenarios: Invalid input: expected array, received undefined',
    ].join('\n'),
    hint: `Fix each listed path, then run malm format --check ${path} again.`,
    exitCode: 2,
  });
  expect(await readFile(path, 'utf8')).toStrictEqual(text);
});

test('--check passes a valid eval.json without changing it', async () => {
  const text = JSON.stringify(evaluationStarter);
  const path = await fileWith(text);
  await expect(formatWorkflowJson(path, true)).resolves.toStrictEqual([]);
  expect(await readFile(path, 'utf8')).toStrictEqual(text);
});

test('format rewrites a valid eval.json in place', async () => {
  const path = await fileWith(JSON.stringify(evaluationStarter));
  await formatWorkflowJson(path);
  expect(await readFile(path, 'utf8')).toStrictEqual(
    `${JSON.stringify(evaluationStarter, null, 2)}\n`,
  );
});

test('--check names each trial secret the file references, once', async () => {
  const env = {
    FIRST: { secret: 'example-api' },
    SECOND: { secret: 'example-api' },
    OTHER: { secret: 'other-api' },
  };
  const path = await fileWith(
    JSON.stringify({ ...evaluationStarter, env: { ...evaluationStarter.env, ...env } }),
  );
  await expect(formatWorkflowJson(path, true)).resolves.toStrictEqual(['example-api', 'other-api']);
});
