import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { jsonObjectSchema } from '@malm/contracts';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { CommanderError } from 'commander';
import { commandInputError, createCli } from '../cli.ts';
import { printError } from '../presentation.ts';
import { registerSkillsHint } from './skills-hint.ts';

const packageRoot = join(import.meta.dirname, '../..');
let home: string;
let cwd: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'malm-skills-home-'));
  cwd = await mkdtemp(join(tmpdir(), 'malm-skills-cwd-'));
  vi.stubGlobal('MALM_CLI_VERSION', 'fixture');
  vi.stubEnv('HOME', home);
  vi.spyOn(process, 'cwd').mockReturnValue(cwd);
  for (const stream of [process.stdout, process.stdin]) {
    Object.defineProperty(stream, 'isTTY', { value: false, configurable: true });
  }
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  process.exitCode = undefined;
  await rm(home, { recursive: true, force: true });
  await rm(cwd, { recursive: true, force: true });
});

// Runs the real program the way index.ts does for `malm <argv>`, with stdout piped (not a terminal).
const malm = async (...argv: string[]) => {
  let stdout = '';
  vi.spyOn(process, 'argv', 'get').mockReturnValue(['node', 'malm', ...argv]);
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    stdout += String(chunk);
    return true;
  });
  const program = createCli(packageRoot);
  registerSkillsHint(program);
  await program.parseAsync(argv, { from: 'user' }).catch((error: Error) => {
    if (!(error instanceof CommanderError) || error.exitCode !== 0) {
      printError(
        error instanceof CommanderError ? commandInputError(program, error) : error,
        'json',
      );
    }
  });
  return stdout;
};

test('piped malm --help is plain text that explains Malm and points agents to the docs', async () => {
  const help = await malm('--help');
  expect(help).toContain('Malm runs agents on real tasks');
  expect(help).toContain('https://docs.malmhq.com/llms.txt');
  expect(help).toContain('malm skills install --global');
  expect(help.startsWith('Usage: malm')).toBe(true);
});

test('piped subcommand help and --version are plain text', async () => {
  expect(await malm('skills', 'install', '--help')).toContain('Usage: malm skills install');
  expect(await malm('--version')).toBe('fixture\n');
});

test('malm --help --json is one JSON result', async () => {
  const result = jsonObjectSchema.parse(JSON.parse(await malm('--help', '--json')));
  expect(result['ok']).toBe(true);
  expect(JSON.stringify(result['data'])).toContain('Malm runs');
});

test('skills install --global writes the Skills under HOME and nothing in the directory', async () => {
  const result: unknown = JSON.parse(await malm('skills', 'install', '--global', '--json'));
  expect(result).toMatchObject({
    ok: true,
    data: { ready: true, skills: { status: 'installed' } },
    next: 'Read the SKILL.md files under the printed locations and go on; a new agent session loads them by itself.',
  });
  expect(await readdir(join(home, '.agents/skills'))).toContain('malm-run-eval');
  expect(await readdir(cwd)).toStrictEqual([]);
});

test('skills install --global refuses a same-named Skill it does not manage', async () => {
  await mkdir(join(home, '.agents/skills/malm-run-eval'), { recursive: true });
  await writeFile(join(home, '.agents/skills/malm-run-eval/SKILL.md'), 'mine');
  const result: unknown = JSON.parse(await malm('skills', 'install', '--global', '--json'));
  expect(result).toMatchObject({ ok: false, error: { code: 'SKILL_CONFLICT' } });
  expect(await readdir(join(home, '.agents/skills'))).toStrictEqual(['malm-run-eval']);
});

test('skills install --global in a terminal prints the absolute install paths', async () => {
  for (const stream of [process.stdout, process.stdin]) {
    Object.defineProperty(stream, 'isTTY', { value: true, configurable: true });
  }
  const output = await malm('skills', 'install', '--global');
  expect(output).toContain(join(home, '.agents/skills'));
  expect(output).toContain(join(home, '.claude/skills'));
  expect(output).not.toContain('~/');
});

test('skills install --global installs Claude Skills through a linked ~/.claude', async () => {
  await mkdir(join(home, 'dotfiles/claude'), { recursive: true });
  await symlink(join(home, 'dotfiles/claude'), join(home, '.claude'));
  const result: unknown = JSON.parse(await malm('skills', 'install', '--global', '--json'));
  expect(result).toMatchObject({
    ok: true,
    data: {
      skills: {
        destinations: [
          { location: join(home, '.agents/skills') },
          { location: join(home, '.claude/skills') },
        ],
      },
    },
  });
  expect(await readdir(join(home, 'dotfiles/claude/skills'))).toContain('malm-run-eval');
});

test('skills install without --global names the missing option and writes nothing', async () => {
  const result: unknown = JSON.parse(await malm('skills', 'install', '--json'));
  expect(result).toMatchObject({
    ok: false,
    error: { code: 'INVALID_ARGUMENTS', hint: 'Run malm skills install --help.' },
  });
  expect(await readdir(home)).toStrictEqual([]);
  expect(await readdir(cwd)).toStrictEqual([]);
});

test('the first command installs the Skills under HOME and keeps stdout one JSON envelope', async () => {
  const stdout = await malm('format', 'missing.json', '--json');
  expect(stdout.trimEnd().split('\n')).toHaveLength(1);
  jsonObjectSchema.parse(JSON.parse(stdout));
  expect(await readdir(join(home, '.agents/skills'))).toContain('.malm-managed.json');
});
