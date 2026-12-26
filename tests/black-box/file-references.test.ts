/**
 * A value eval.json takes from a file reaches the server as a plain value, and a changed
 * source file is seen as a change. A real server, no trial and no model call.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';

import { dataOf, malm, malmRaw } from './support/cli.ts';
import { setupDirectory, writeIndentedCanary } from './support/runs.ts';
import { scratchDirectory } from './support/scratch.ts';
import {
  lockReferencesSchema,
  namedSchema,
  referencesSchema,
  synchronizationSchema,
} from './support/shapes.schema.ts';
import { addPlaceholderModelSecret, startStack } from './support/stack.ts';
import type { Stack } from './support/stack.ts';

let stack: Stack;
// startStack cleans up after itself when the server never comes up.
let started = false;

beforeAll(async () => {
  stack = await startStack();
  started = true;
  expect((await addPlaceholderModelSecret(stack.account)).code).toBe(0);
});

afterEach(async ({ task }) => {
  if (started && task.result?.state === 'fail') {
    await stack.saveLogs();
  }
});

afterAll(async () => {
  if (started) {
    await stack.dispose();
  }
});

test('eval setup sends file references as values and records a changed source file', async () => {
  const directory = await scratchDirectory('malm-black-box-reference-setup-');
  await writeIndentedCanary(directory);
  const path = join(directory, 'eval.json');
  const authored = (await readFile(path, 'utf8')).replace(
    /"name": "[^"]*"/u,
    '"name": {"$file": "package.json", "pointer": "/version"}',
  );
  await writeFile(path, authored);
  const source = (version: string, other: string) =>
    writeFile(join(directory, 'package.json'), JSON.stringify({ version, other }));
  const synchronized = async () => {
    const { id } = await setupDirectory(stack.account, directory);
    return {
      name: dataOf(namedSchema, await malm(stack.account, ['eval', 'show', '--evaluation', id]))
        .config.name,
      lock: lockReferencesSchema.parse(
        JSON.parse(await readFile(join(directory, '.malm/eval.lock.json'), 'utf8')),
      ).entries[0]?.references,
    };
  };
  const matches = async () =>
    dataOf(synchronizationSchema, await malm(stack.account, ['status', '--project-dir', directory]))
      .last_synchronization.matches_local_configuration;

  await source('1.0.0', 'a');
  const first = await synchronized();
  const unchanged = await matches();
  await source('1.0.0', 'b');
  const touched = await matches();
  await source('2.0.0', 'b');
  const second = await synchronized();
  const anyHash: unknown = expect.any(String);
  const reference = { path: 'package.json', pointer: '/version', sha256: anyHash };
  expect({ first, unchanged, touched, second }).toStrictEqual({
    first: { name: '1.0.0', lock: [reference] },
    unchanged: true,
    touched: false,
    second: { name: '2.0.0', lock: [reference] },
  });
  expect(second.lock).not.toStrictEqual(first.lock);
});

test('eval setup lists what it reads from files, never the values', async () => {
  const directory = await scratchDirectory('malm-black-box-reference-list-');
  await writeIndentedCanary(directory);
  const path = join(directory, 'eval.json');
  const authored = (await readFile(path, 'utf8')).replace(
    /"name": "[^"]*"/u,
    '"name": {"$file": "name.txt"}',
  );
  await writeFile(path, authored);
  await writeFile(join(directory, 'name.txt'), 'fake-value-not-to-print\n');
  const { setup } = await setupDirectory(stack.account, directory);
  const human = await malmRaw(stack.account, ['eval', 'setup', '--config', './eval.json'], {
    cwd: directory,
    human: true,
  });
  expect({
    references: dataOf(referencesSchema, setup).references,
    code: human.code,
    listed: human.stderr.includes('name.txt (name)'),
    value: `${human.stderr}${setup.stdout}`.includes('fake-value-not-to-print'),
  }).toStrictEqual({
    references: [{ path: 'name.txt', field: 'name' }],
    code: 0,
    listed: true,
    value: false,
  });
});
