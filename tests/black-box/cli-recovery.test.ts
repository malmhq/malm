/**
 * How the built CLI helps after a wrong command or a fresh start (#719): no
 * server, no Docker, no model.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { malm, malmRaw } from './support/cli.ts';
import type { Account } from './support/cli.ts';
import { emptyServer } from './support/lifecycle.ts';
import { removeScratch, scratchDirectory } from './support/scratch.ts';
import { nextActionDetailsSchema, starterSchema } from './support/shapes.schema.ts';

let account: Account;

beforeAll(async () => {
  account = await emptyServer();
});

afterAll(async () => {
  await removeScratch();
});

describe('unknown commands', () => {
  test.each([
    { args: ['evaluations'], next: ['malm', 'eval'] },
    { args: ['secret', 'list'], next: ['malm', 'secrets'] },
    { args: ['init'], next: ['malm', 'eval', 'setup', '--init'] },
    { args: ['auth'], next: ['malm', 'login'] },
    { args: ['mcp'], next: ['malm', 'eval', 'setup', '--init'] },
    { args: ['init', '--help'], next: ['malm', 'eval', 'setup', '--init'] },
    { args: ['evaluations', '--help'], next: ['malm', 'eval'] },
    { args: ['eval', 'sho', '--help'], next: ['malm', 'eval', 'show'] },
    { args: ['nonsense', '-h'], next: ['malm', '--help'] },
    { args: ['eval', 'sho'], next: ['malm', 'eval', 'show'] },
    { args: ['help', 'secret'], next: ['malm', 'secrets'] },
  ])('$args fails with a recovery command', async ({ args, next }) => {
    const run = await malm(account, args);
    expect({
      code: run.code,
      error: run.envelope.error?.code,
      next: nextActionDetailsSchema.parse(run.envelope.error?.['details']).next_action.argv,
    }).toStrictEqual({ code: 2, error: 'INVALID_ARGUMENTS', next });
  });

  test('--help still works on real commands', async () => {
    for (const args of [['--help'], ['eval', '--help'], ['eval', 'show', '--help'], ['help']]) {
      const run = await malmRaw(account, args);
      expect({ args, code: run.code }).toStrictEqual({ args, code: 0 });
    }
  });

  test('help <command> prints that command’s help', async () => {
    const run = await malmRaw(account, ['help', 'format']);
    expect(run.code).toBe(0);
    expect(run.stdout).toContain('malm format [options]');
  });

  test('secrets add --help shows the three ways to give a value', async () => {
    const run = await malmRaw(account, ['secrets', 'add', '--help']);
    expect(run.code).toBe(0);
    expect(run.stdout).toContain('--from-env ANTHROPIC_API_KEY');
    expect(run.stdout).toContain('--secret-stdin');
    expect(run.stdout).toContain('hidden prompt');
  });
});

describe('eval setup --init', () => {
  test.each([
    {
      kind: 'mcp-stdio',
      interface: { kind: 'mcp-stdio', server_name: 'semver', command: 'semver' },
    },
    { kind: 'plugin', interface: { kind: 'plugin' } },
  ])('--interface $kind writes a starter that passes format --check', async (expected) => {
    const directory = await scratchDirectory('malm-black-box-init-');
    const init = await malm(
      account,
      ['eval', 'setup', '--init', '--interface', expected.kind, '--source', 'npm:semver@7.8.6'],
      { cwd: directory },
    );
    const check = await malm(account, ['format', 'eval.json', '--check'], { cwd: directory });
    const starter = starterSchema.parse(
      JSON.parse(await readFile(join(directory, 'eval.json'), 'utf8')),
    );
    expect({ init: init.code, check: check.code, ...starter }).toStrictEqual({
      init: 0,
      check: 0,
      interface: expected.interface,
      source: { kind: 'npm', package: 'semver', version: '7.8.6' },
    });
  });

  test('a starter that installs a package refuses to run without --source', async () => {
    const directory = await scratchDirectory('malm-black-box-init-refused-');
    for (const kind of ['mcp-stdio', 'plugin']) {
      const run = await malm(account, ['eval', 'setup', '--init', '--interface', kind], {
        cwd: directory,
      });
      expect([run.code, run.envelope.error?.code]).toStrictEqual([1, 'SETUP_OPTIONS_INVALID']);
    }
  });
});
