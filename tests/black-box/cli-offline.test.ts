/**
 * Group 3 of #464, the cases that need no server: `malm format`, the removed
 * `execution watch` command and the envelope of an argument error. No Docker and
 * no model: every test runs the built CLI in a temporary home and checks the
 * exit code, the JSON envelope and the bytes of the file.
 */
import { execFile } from 'node:child_process';
import { copyFile, mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { promisify } from 'node:util';
import { realpathSync } from 'node:fs';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { dataOf, malm, malmIntoClosedPipe, repoRoot } from './support/cli.ts';
import type { Account, CliResult } from './support/cli.ts';
import { emptyServer } from './support/lifecycle.ts';
import { writeBrokenEval, writeIndentedCanary, writeRepeatedIdEval } from './support/runs.ts';
import { removeScratch, scratchDirectory } from './support/scratch.ts';
import {
  failureEnvelopeSchema,
  filesSchema,
  formatDetailsSchema,
  formatSchema,
  initSchema,
  jsonObjectSchema,
  nextActionDetailsSchema,
  successEnvelopeSchema,
} from './support/shapes.schema.ts';

const parseJson = (text: string): unknown => JSON.parse(text);

let account: Account;

beforeAll(async () => {
  account = await emptyServer();
});

afterAll(async () => {
  await removeScratch();
});

/** A directory holding a canary `eval.json` that is written badly indented. */
const indentedEval = async () => {
  const directory = await scratchDirectory('malm-black-box-format-');
  return { directory, original: await writeIndentedCanary(directory) };
};

describe('malm format', () => {
  test('3.1 --check on a valid file reports it valid and leaves its bytes alone', async () => {
    const { directory, original } = await indentedEval();
    const run = await malm(account, ['format', 'eval.json', '--check'], { cwd: directory });
    expect({
      code: run.code,
      valid: dataOf(formatSchema, run).valid,
      formatted: dataOf(formatSchema, run).formatted,
      bytes: await readFile(join(directory, 'eval.json'), 'utf8'),
    }).toStrictEqual({
      code: 0,
      valid: true,
      formatted: undefined,
      bytes: original,
    });
  });

  test('3.2 format rewrites a badly indented file to the same content, and a second run changes nothing', async () => {
    const { directory, original } = await indentedEval();
    const path = join(directory, 'eval.json');
    const run = await malm(account, ['format', 'eval.json'], { cwd: directory });
    const formatted = await readFile(path, 'utf8');
    expect({
      code: run.code,
      formatted: dataOf(formatSchema, run).formatted,
      changed: formatted !== original,
      sameContent: parseJson(formatted),
    }).toStrictEqual({
      code: 0,
      formatted: true,
      changed: true,
      sameContent: parseJson(original),
    });
    const check = await malm(account, ['format', 'eval.json', '--check'], { cwd: directory });
    await malm(account, ['format', 'eval.json'], { cwd: directory });
    expect({ check: check.code, again: await readFile(path, 'utf8') }).toStrictEqual({
      check: 0,
      again: formatted,
    });
  });

  test('3.3 a file with schema errors is refused with every bad path listed and is not rewritten', async () => {
    const { directory, original } = await writeBrokenEval();
    const run = await malm(account, ['format', 'eval.json'], { cwd: directory });
    const paths = formatDetailsSchema
      .parse(run.envelope.error?.['details'])
      .fields.map((field) => field.path.join('.'));
    expect({
      code: run.code,
      ok: run.envelope.ok,
      error: run.envelope.error?.code,
      paths,
      bytes: await readFile(join(directory, 'eval.json'), 'utf8'),
    }).toStrictEqual({
      code: 2,
      ok: false,
      error: 'INVALID_ARGUMENTS',
      paths: ['name', 'interface.kind', 'settings.repetitions'],
      bytes: original,
    });
    for (const path of paths) {
      expect(run.envelope.error?.message).toContain(path);
    }
  });

  test('3.4 invalid JSON and a JSON file that is not an eval are coded errors that say which', async () => {
    const directory = await scratchDirectory('malm-black-box-format-json-');
    await writeFile(join(directory, 'eval.json'), '{ not json');
    await writeFile(join(directory, 'other.json'), '{"not":"an eval"}');
    const notJson = await malm(account, ['format', 'eval.json'], { cwd: directory });
    const wrongName = await malm(account, ['format', 'other.json'], { cwd: directory });
    expect({
      notJson: [notJson.code, notJson.envelope.error?.code, notJson.envelope.error?.message],
      wrongName: [
        wrongName.code,
        wrongName.envelope.error?.code,
        wrongName.envelope.error?.message,
      ],
    }).toStrictEqual({
      notJson: [2, 'INVALID_ARGUMENTS', 'eval.json is not valid JSON.'],
      wrongName: [2, 'INVALID_ARGUMENTS', expect.stringContaining('other.json is not a valid')],
    });
  });

  test('3.4b format accepts an eval file under any name', async () => {
    const directory = await scratchDirectory('malm-black-box-format-name-');
    await copyFile(
      join(repoRoot, 'tests/acceptance/canary/evals/claude-cli-npm/eval.json'),
      join(directory, 'draft.json'),
    );
    const run = await malm(account, ['format', 'draft.json', '--check'], { cwd: directory });
    expect({ code: run.code, valid: dataOf(formatSchema, run).valid }).toStrictEqual({
      code: 0,
      valid: true,
    });
  });

  test('3.4c an id used twice is refused, naming both places', async () => {
    const directory = await scratchDirectory('malm-black-box-format-ids-');
    await writeRepeatedIdEval(directory);
    const run = await malm(account, ['format', 'eval.json', '--check'], { cwd: directory });
    expect({ code: run.code, error: run.envelope.error?.code }).toStrictEqual({
      code: 2,
      error: 'INVALID_ARGUMENTS',
    });
    const message = String(run.envelope.error?.message);
    // Across scenarios, then between a requirement and an expectation of one scenario.
    expect(message).toContain('scenarios.1.expectations.0.id: Duplicate id "shared"');
    expect(message).toContain('already used at scenarios.0.expectations.0.id');
    expect(message).toContain('scenarios.0.expectations.1.id: Duplicate id "call"');
    expect(message).toContain('already used at scenarios.0.requirements.0.id');
  });

  test('3.4d an http:// MCP address is refused at validation, naming the field', async () => {
    const directory = await scratchDirectory('malm-black-box-format-http-');
    const canary = jsonObjectSchema.parse(
      parseJson(await writeIndentedCanary(directory, 'claude-mcp-http')),
    );
    const target = { kind: 'mcp-http', server_name: 'docs', url: 'http://example.com/mcp' };
    await writeFile(join(directory, 'eval.json'), JSON.stringify({ ...canary, interface: target }));
    const run = await malm(account, ['format', 'eval.json', '--check'], { cwd: directory });
    expect({ code: run.code, error: run.envelope.error?.code }).toStrictEqual({
      code: 2,
      error: 'INVALID_ARGUMENTS',
    });
    expect(String(run.envelope.error?.message)).toContain(
      'interface.url: The MCP server address must start with https://.',
    );
  });

  test('3.5 the starter from eval setup --init pays with a plan and passes format --check', async () => {
    const directory = await scratchDirectory('malm-black-box-starter-');
    const init = await malm(account, ['eval', 'setup', '--init'], { cwd: directory });
    const check = await malm(account, ['format', 'eval.json', '--check'], { cwd: directory });
    const starter = await readFile(join(directory, 'eval.json'), 'utf8');
    expect(starter).toContain('"claude-plan"');
    expect(starter).not.toContain('ANTHROPIC_API_KEY');
    expect(init.stdout).toContain('ai-providers add claude-plan');
    expect({
      init: init.code,
      check: check.code,
      valid: dataOf(formatSchema, check).valid,
    }).toStrictEqual({
      init: 0,
      check: 0,
      valid: true,
    });
  });

  test('3.5b for a shared server the plan login step names that server', async () => {
    const directory = await scratchDirectory('malm-black-box-starter-shared-');
    const init = await malm(
      account,
      ['--api-origin', 'https://malm.example.com', 'eval', 'setup', '--init'],
      { cwd: directory },
    );
    expect(dataOf(initSchema, init).review[1]).toContain(
      'malm --api-origin https://malm.example.com --profile default ai-providers add claude-plan,',
    );
  });
});

/** A folder with a valid eval.json at two depths and an installed package's own, broken one. */
const evalTree = async () => {
  const directory = await scratchDirectory('malm-black-box-format-tree-');
  for (const folder of ['evals/a', 'evals/b/nested', 'evals/node_modules/pkg']) {
    await mkdir(join(directory, folder), { recursive: true });
  }
  await writeIndentedCanary(join(directory, 'evals/a'));
  await writeIndentedCanary(join(directory, 'evals/b/nested'));
  await writeFile(join(directory, 'evals/node_modules/pkg/eval.json'), '{}');
  return directory;
};

describe('malm format on several files, folders and globs', () => {
  const found = (directory: string, run: CliResult) =>
    dataOf(filesSchema, run).files.map((file) => relative(realpathSync(directory), file));
  const both = ['evals/a/eval.json', 'evals/b/nested/eval.json'];

  test('3.6 a folder, a glob and several files each check every eval.json once', async () => {
    const directory = await evalTree();
    for (const paths of [['evals'], ['evals/*/**/eval.json'], ['evals/*'], [...both, 'evals/a']]) {
      const run = await malm(account, ['format', '--check', ...paths], { cwd: directory });
      expect({
        paths,
        code: run.code,
        files: run.code === 0 && found(directory, run),
      }).toStrictEqual({ paths, code: 0, files: both });
    }
  });

  test('3.7 --check with no path checks ./eval.json and says setup needs a server', async () => {
    const { directory } = await indentedEval();
    const run = await malm(account, ['format', '--check'], { cwd: directory });
    expect({ code: run.code, files: found(directory, run) }).toStrictEqual({
      code: 0,
      files: ['eval.json'],
    });
    expect(run.envelope.next).toContain('malm server up');
  });

  test('3.8 every bad file is named, and the good ones are still formatted', async () => {
    const directory = await evalTree();
    const before = await readFile(join(directory, 'evals/a/eval.json'), 'utf8');
    await writeFile(join(directory, 'evals/one.json'), '{}');
    await writeFile(join(directory, 'evals/two.json'), '{ not json');
    const run = await malm(account, ['format', 'evals', 'evals/*.json'], { cwd: directory });
    expect({
      code: run.code,
      error: run.envelope.error?.code,
      formatted: (await readFile(join(directory, 'evals/a/eval.json'), 'utf8')) !== before,
    }).toStrictEqual({ code: 2, error: 'INVALID_ARGUMENTS', formatted: true });
    expect(run.envelope.error?.message).toContain('evals/one.json is not a valid evaluation');
    expect(run.envelope.error?.message).toContain('evals/two.json is not valid JSON.');
  });

  test('3.9 nothing to check is an error, and format without a path never guesses', async () => {
    const directory = await scratchDirectory('malm-black-box-format-empty-');
    for (const args of [['--check', '.'], ['--check', 'none/*.json'], ['--check'], []]) {
      const run = await malm(account, ['format', ...args], { cwd: directory });
      expect({ args, code: run.code, error: run.envelope.error?.code }).toStrictEqual({
        args,
        code: 2,
        error: 'INVALID_ARGUMENTS',
      });
    }
  });
});

describe('commands that fail before they reach a server', () => {
  test('--help names the offline check for eval.json', async () => {
    const run = await malm(account, ['--help']);
    expect(run.stdout).toContain('malm format --check ./eval.json');
  });

  test('3.10 show --timeout without --watch is EXECUTION_OPTIONS_INVALID, not silently ignored', async () => {
    const run = await malm(account, [
      'execution',
      'show',
      '11111111-1111-4111-8111-111111111111',
      '--timeout',
      '5',
    ]);
    expect({ code: run.code, error: run.envelope.error?.code }).toStrictEqual({
      code: 1,
      error: 'EXECUTION_OPTIONS_INVALID',
    });
    expect(run.envelope.error?.hint).toContain('--watch');
  });

  // The product's hint is "Run malm execution --help."; its message lists `show`
  // among the commands, and the next action it names runs.
  test('3.11 the removed execution watch command fails with exit 2 and a runnable next action', async () => {
    const run = await malm(account, ['execution', 'watch', '11111111-1111-4111-8111-111111111111']);
    const { argv } = nextActionDetailsSchema.parse(run.envelope.error?.['details']).next_action;
    expect({
      code: run.code,
      error: run.envelope.error?.code,
      listsShow: /Commands: [^.]*\bshow\b/u.test(run.envelope.error?.message ?? ''),
      argv,
    }).toStrictEqual({
      code: 2,
      error: 'INVALID_ARGUMENTS',
      listsShow: true,
      argv: ['malm', 'execution', '--help'],
    });
    const followed = await malm(account, argv.slice(1));
    expect({ code: followed.code, ok: followed.envelope.ok }).toStrictEqual({ code: 0, ok: true });
    expect(JSON.stringify(followed.envelope.data)).toContain('show');
  });
});

describe('3.17 the envelope of the commands that need no server', () => {
  test('every success names its next step and every failure has a code, a hint and a retry flag', async () => {
    const directory = await scratchDirectory('malm-black-box-envelope-');
    const { directory: formatDirectory } = await indentedEval();
    const { directory: brokenDirectory } = await writeBrokenEval();
    const runs = {
      'eval setup --init': await malm(account, ['eval', 'setup', '--init'], { cwd: directory }),
      'format --check': await malm(account, ['format', 'eval.json', '--check'], {
        cwd: formatDirectory,
      }),
      format: await malm(account, ['format', 'eval.json'], { cwd: formatDirectory }),
    };
    const failures = {
      'format (schema errors)': await malm(account, ['format', 'eval.json'], {
        cwd: brokenDirectory,
      }),
      'execution show --timeout': await malm(account, [
        'execution',
        'show',
        '11111111-1111-4111-8111-111111111111',
        '--timeout',
        '5',
      ]),
      'execution watch': await malm(account, ['execution', 'watch', 'x']),
    };
    const broken = [
      ...Object.entries(runs).filter(
        ([, run]) => !successEnvelopeSchema.safeParse(run.envelope).success,
      ),
      ...Object.entries(failures).filter(
        ([, run]) => !failureEnvelopeSchema.safeParse(run.envelope).success,
      ),
    ].map(([command]) => command);
    expect(broken).toStrictEqual([]);
  });
});

describe('server logs', () => {
  test('3.12 --json prints each log line as progress and ends with the envelope', async () => {
    // A stand-in for Docker: the command only has to relay what Compose prints.
    const bin = await scratchDirectory('malm-black-box-docker-');
    await writeFile(
      join(bin, 'docker'),
      '#!/bin/sh\necho "api-1  | one"\necho "api-1  | two" >&2\n',
      { mode: 0o755 },
    );
    const run = await malm(account, ['server', 'logs', 'api', '--tail', '2'], {
      env: { PATH: `${bin}:${process.env['PATH'] ?? ''}` },
    });
    expect({ code: run.code, ok: run.envelope.ok, data: run.envelope.data }).toStrictEqual({
      code: 0,
      ok: true,
      data: { service: 'api' },
    });
    // stdout and stderr are two pipes, so their relative order is not fixed.
    expect(run.progress).toHaveLength(2);
    expect(run.progress).toStrictEqual(
      expect.arrayContaining([
        { event: 'progress', line: 'api-1  | one' },
        { event: 'progress', line: 'api-1  | two' },
      ]),
    );
  });

  test('3.14 a reader that closes the pipe ends server logs quietly', async () => {
    // Endless, as --follow is, so the command also has to stop Docker.
    const bin = await scratchDirectory('malm-black-box-docker-pipe-');
    await writeFile(join(bin, 'docker'), '#!/bin/sh\nexec yes "api-1  | line"\n', { mode: 0o755 });
    const run = await malmIntoClosedPipe(account, ['server', 'logs', 'api', '--follow'], {
      env: { PATH: `${bin}:${process.env['PATH'] ?? ''}` },
    });
    expect(run).toStrictEqual({ code: 0, stderr: '' });
  });
});

describe('eval setup', () => {
  test('3.13 a setup script file that does not exist is refused by name', async () => {
    const canary = jsonObjectSchema.parse(
      parseJson(
        await readFile(
          join(repoRoot, 'tests/acceptance/canary/evals/claude-cli-npm/eval.json'),
          'utf8',
        ),
      ),
    );
    const scenario = { id: 'a', prompt: 'Do the task.', expectations: [{ id: 'b', text: 'Ok.' }] };
    const cases = {
      'install.sh': { setup: [{ script: 'install.sh' }], scenarios: [scenario] },
      'prepare.sh': { scenarios: [{ ...scenario, preparation: { script: 'prepare.sh' } }] },
    };
    for (const [missing, change] of Object.entries(cases)) {
      const directory = await scratchDirectory('malm-black-box-missing-script-');
      await writeFile(join(directory, 'eval.json'), JSON.stringify({ ...canary, ...change }));
      const run = await malm(account, ['eval', 'setup', '--config', 'eval.json'], {
        cwd: directory,
      });
      expect(run.envelope.error).toMatchObject({
        code: 'INPUT_INVALID',
        details: { stage: 'validate_input', input_path: missing },
      });
    }
  });
});

/** A canary whose product name, id and first prompt come from files beside it, in a Git repository. */
const referencingEval = async () => {
  const repository = await scratchDirectory('malm-black-box-reference-');
  const directory = join(repository, 'evals');
  await mkdir(directory);
  await promisify(execFile)('git', ['-C', repository, 'init', '--quiet']);
  await writeFile(join(repository, 'package.json'), '{"name":"semver","nested":{"a/b":[7]}}');
  await writeFile(join(directory, 'prompt.md'), 'Say which version 1.2.3 bumps to.');
  const canary = jsonObjectSchema.parse(
    parseJson(
      await readFile(
        join(repoRoot, 'tests/acceptance/canary/evals/claude-cli-npm/eval.json'),
        'utf8',
      ),
    ),
  );
  /** Checks the canary with `name` as the evaluation name. */
  const check = async (name: unknown, fields: Record<string, unknown> = {}) => {
    await writeFile(join(directory, 'eval.json'), JSON.stringify({ ...canary, ...fields, name }));
    return malm(account, ['format', 'eval.json', '--check'], { cwd: directory });
  };
  return { repository, directory, check };
};

const failure = (run: CliResult) => ({
  code: run.envelope.error?.['code'],
  message: run.envelope.error?.['message'],
});

describe('file references in eval.json', () => {
  test('a text file and a JSON pointer are accepted, and format keeps the references', async () => {
    const { directory, check } = await referencingEval();
    const text = await check({ $file: 'prompt.md' });
    const pointer = await check({ $file: '../package.json', pointer: '/nested/a~1b/0' });
    const before = await readFile(join(directory, 'eval.json'), 'utf8');
    const format = await malm(account, ['format', 'eval.json'], { cwd: directory });
    expect({
      text: text.code,
      pointer: pointer.code,
      format: format.code,
      after: parseJson(await readFile(join(directory, 'eval.json'), 'utf8')),
    }).toStrictEqual({ text: 0, pointer: 0, format: 0, after: parseJson(before) });
  });

  test('a text reference drops one final line ending and no more', async () => {
    const { directory, check } = await referencingEval();
    /** An npm version must be exact, so it passes only when no line ending is left on it. */
    const versioned = async (text: string) => {
      await writeFile(join(directory, 'VERSION'), text);
      const source = { kind: 'npm', package: 'semver', version: { $file: 'VERSION' } };
      return (await check('version', { source })).code;
    };
    expect({
      lf: await versioned('1.2.3\n'),
      crlf: await versioned('1.2.3\r\n'),
      two: await versioned('1.2.3\n\n'),
    }).toStrictEqual({ lf: 0, crlf: 0, two: 2 });
  });

  test('a reference that cannot be used is refused with a reason', async () => {
    const { repository, directory, check } = await referencingEval();
    await writeFile(join(directory, '.env'), 'KEY=fake');
    await writeFile(join(directory, 'long.txt'), 'x'.repeat(200));
    await symlink('/etc/hosts', join(directory, 'hosts.txt'));
    await writeFile(join(repository, '.gitignore'), 'local.txt\n');
    await writeFile(join(directory, 'local.txt'), 'ignored');
    await symlink('prompt.md', join(directory, 'inside.txt'));
    const namesEnvFile: unknown = expect.stringMatching(
      /^eval\.json: name \(\.env\): .*evals\/\.env/u,
    );
    const namesLongFile: unknown = expect.stringMatching(/name: .*\(from long\.txt\)/u);
    const namesInsideLink: unknown = expect.stringMatching(/^eval\.json: name \(inside\.txt\): /u);
    const anyCode: unknown = expect.any(String);
    const refused = async (reference: Record<string, string>) => failure(await check(reference));
    expect({
      outside: await refused({ $file: '../../outside.txt' }),
      absolute: await refused({ $file: '/etc/hosts' }),
      link: await refused({ $file: 'hosts.txt' }),
      secret: await refused({ $file: '.env' }),
      insideLink: await refused({ $file: 'inside.txt' }),
      ignored: await refused({ $file: 'local.txt' }),
      pointer: await refused({ $file: '../package.json', pointer: '/version' }),
      object: await refused({ $file: '../package.json', pointer: '/nested' }),
      tooLong: await refused({ $file: 'long.txt' }),
    }).toStrictEqual({
      outside: {
        code: 'EVAL_REFERENCE_INVALID',
        message:
          'eval.json: name (../../outside.txt): Referenced file ../../outside.txt is outside the repository.',
      },
      absolute: {
        code: 'EVAL_REFERENCE_INVALID',
        message:
          'eval.json: name (/etc/hosts): Referenced file /etc/hosts must be a path relative to eval.json.',
      },
      link: {
        code: 'EVAL_REFERENCE_INVALID',
        message:
          'eval.json: name (hosts.txt): Referenced file hosts.txt is a link that points outside the repository.',
      },
      secret: { code: 'INPUT_FORBIDDEN', message: namesEnvFile },
      insideLink: { code: anyCode, message: namesInsideLink },
      ignored: {
        code: 'EVAL_REFERENCE_INVALID',
        message:
          'eval.json: name (local.txt): Referenced file local.txt is left out of uploads: ignored by Git.',
      },
      pointer: {
        code: 'EVAL_REFERENCE_INVALID',
        message:
          'eval.json: name (../package.json#/version): The file has no value at this pointer.',
      },
      object: {
        code: 'EVAL_REFERENCE_INVALID',
        message:
          'eval.json: name (../package.json#/nested): The value at this pointer is not a string or a number.',
      },
      tooLong: {
        code: 'INVALID_ARGUMENTS',
        message: namesLongFile,
      },
    });
  });
});
