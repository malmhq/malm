/**
 * The automatic Malm Skills installation, against the packed npm package: the
 * install script, the first use of the CLI when scripts were off, and an
 * upgrade from the old Skill names. No server and no Docker: every test uses a
 * temporary home and a temporary npm prefix, never the developer's own.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { repoRoot } from './support/cli.ts';
import { removeScratch, scratchDirectory } from './support/scratch.ts';
import {
  packageVersionSchema,
  skillsMarkerSchema,
  accountSkillsSchema,
} from './support/shapes.schema.ts';

const exec = promisify(execFile);

const skills = [
  'malm-design-eval',
  'malm-get-started',
  'malm-improve-from-results',
  'malm-run-eval',
];
const markerName = '.malm-managed.json';

let tarball: string;
let version: string;

// The artifact a release packs: the build into a clean directory, then `npm pack`.
beforeAll(async () => {
  const artifact = await scratchDirectory('malm-skills-artifact-');
  await exec(
    process.execPath,
    ['--experimental-strip-types', join(repoRoot, 'apps/cli/build.ts'), '--output', artifact],
    { cwd: repoRoot },
  );
  version = packageVersionSchema.parse(
    JSON.parse(await readFile(join(artifact, 'package.json'), 'utf8')),
  ).version;
  const packed = await scratchDirectory('malm-skills-tarball-');
  await exec('npm', ['pack', artifact, '--pack-destination', packed, '--ignore-scripts']);
  tarball = join(packed, (await readdir(packed))[0] ?? '');
}, 300_000);

afterAll(removeScratch);

const newHome = async () => {
  const prefix = await scratchDirectory('malm-skills-prefix-');
  const home = await scratchDirectory('malm-skills-home-');
  const env = { ...process.env, HOME: home, USERPROFILE: home, npm_config_prefix: prefix };
  return { prefix, home, env };
};

const install = (setup: Awaited<ReturnType<typeof newHome>>, flags: string[]) =>
  exec('npm', ['install', '--global', '--prefix', setup.prefix, ...flags, tarball], {
    env: setup.env,
    timeout: 240_000,
  });

const list = async (path: string) => (await readdir(path).catch(() => [])).sort();

/** Both folders and the marker, as a user's agent sees them. */
const snapshot = async (home: string) => {
  const links = join(home, '.claude/skills');
  const names = await list(links);
  const broken: string[] = [];
  for (const name of names) {
    await stat(join(links, name)).catch(() => broken.push(name));
  }
  const marker = await readFile(join(home, '.agents/skills', markerName), 'utf8').catch(() => null);
  return {
    agents: (await list(join(home, '.agents/skills'))).filter((name) => name !== markerName),
    claude: names,
    broken,
    markerVersion: marker === null ? null : skillsMarkerSchema.parse(JSON.parse(marker)).version,
  };
};

const installed = (markerVersion: string | null) => ({
  agents: skills,
  claude: skills,
  broken: [],
  markerVersion,
});

describe('the Skills the packed package installs', () => {
  test('A. an install with scripts on installs the four Skills and links them', async () => {
    const setup = await newHome();
    await install(setup, []);
    expect(await snapshot(setup.home)).toStrictEqual(installed(version));
  }, 300_000);

  test('B. an install with scripts off installs them once, on the first use, without noise', async () => {
    const setup = await newHome();
    await install(setup, ['--ignore-scripts']);
    expect(await snapshot(setup.home)).toStrictEqual({
      agents: [],
      claude: [],
      broken: [],
      markerVersion: null,
    });
    const file = join(setup.home, 'eval.json');
    await writeFile(file, '{"name":"x"}');
    const run = () =>
      exec(join(setup.prefix, 'bin/malm'), ['format', '--check', file, '--json'], {
        cwd: setup.home,
        env: setup.env,
      }).catch((error: { stdout: string; stderr: string }) => error);
    const first = await run();
    expect({
      lines: first.stdout.split('\n').filter((line) => line !== '').length,
      stderr: first.stderr,
      ...(await snapshot(setup.home)),
    }).toStrictEqual({ lines: 1, stderr: '', ...installed(version) });
    const second = await run();
    expect({ stderr: second.stderr, ...(await snapshot(setup.home)) }).toStrictEqual({
      stderr: '',
      ...installed(version),
    });
  }, 300_000);

  test('C. an upgrade from the old Skill names leaves only the four new Skills', async () => {
    const setup = await newHome();
    const oldNames = ['malm-cli-management', 'malm-eval-setup', 'malm-evaluation'];
    const agents = join(setup.home, '.agents/skills');
    const claude = join(setup.home, '.claude/skills');
    await mkdir(claude, { recursive: true });
    const hashes: Record<string, string> = {};
    for (const name of oldNames) {
      const text = `---\nname: ${name}\ndescription: Old ${name}.\n---\n`;
      await mkdir(join(agents, name), { recursive: true });
      await writeFile(join(agents, name, 'SKILL.md'), text);
      await symlink(`../../.agents/skills/${name}`, join(claude, name));
      // The installer's hash of a directory: each file's name and bytes, NUL separated.
      hashes[name] =
        `sha256:${createHash('sha256').update('SKILL.md\0').update(text).update('\0').digest('hex')}`;
    }
    await writeFile(
      join(agents, markerName),
      JSON.stringify({
        schema_version: '1.0.0',
        package: '@malmhq/malm',
        binary: 'malm',
        version: '0.4.20',
        skills: hashes,
      }),
    );
    await install(setup, []);
    expect(await snapshot(setup.home)).toStrictEqual(installed(version));
  }, 300_000);

  test('D. a Skill or link deleted from the account is put back by the next command', async () => {
    const setup = await newHome();
    await install(setup, []);
    await rm(join(setup.home, '.agents/skills/malm-run-eval'), { recursive: true });
    await rm(join(setup.home, '.claude/skills/malm-get-started'));
    await exec(join(setup.prefix, 'bin/malm'), ['status', '--json'], {
      cwd: setup.home,
      env: setup.env,
    });
    expect(await snapshot(setup.home)).toStrictEqual(installed(version));
  }, 300_000);

  test('E. MALM_SKIP_SKILLS_INSTALL=1 stops both automatic installs and says so', async () => {
    const setup = await newHome();
    const off = { ...setup, env: { ...setup.env, MALM_SKIP_SKILLS_INSTALL: '1' } };
    const npm = await install(off, ['--foreground-scripts']);
    const malm = async (args: string[]) => {
      const run = await exec(join(setup.prefix, 'bin/malm'), [...args, '--json'], {
        cwd: setup.home,
        env: off.env,
      });
      return accountSkillsSchema.parse(JSON.parse(run.stdout)).data;
    };
    const status = await malm(['status']);
    expect(`${npm.stdout}${npm.stderr}`).toContain('MALM_SKIP_SKILLS_INSTALL');
    expect(status.account_skills).toContain('MALM_SKIP_SKILLS_INSTALL');
    expect(await snapshot(setup.home)).toStrictEqual({
      agents: [],
      claude: [],
      broken: [],
      markerVersion: null,
    });
    await malm(['skills', 'install', '--global']);
    expect(await snapshot(setup.home)).toStrictEqual(installed(version));
    expect((await malm(['status'])).account_skills).toBeUndefined();
  }, 300_000);

  test('F. a repair puts back what is absent and leaves an edited Skill alone', async () => {
    const setup = await newHome();
    await install(setup, []);
    const skill = join(setup.home, '.agents/skills/malm-get-started');
    await writeFile(join(skill, 'SKILL.md'), 'my own text\n');
    await writeFile(join(skill, 'my-notes.md'), 'my notes\n');
    await rm(join(setup.home, '.agents/skills/malm-run-eval'), { recursive: true });
    await rm(join(setup.home, '.claude/skills/malm-design-eval'));
    await exec(join(setup.prefix, 'bin/malm'), ['status', '--json'], {
      cwd: setup.home,
      env: setup.env,
    });
    expect({
      text: await readFile(join(skill, 'SKILL.md'), 'utf8'),
      notes: await readFile(join(skill, 'my-notes.md'), 'utf8'),
      ...(await snapshot(setup.home)),
    }).toStrictEqual({ text: 'my own text\n', notes: 'my notes\n', ...installed(version) });
  }, 300_000);

  test('G. a ~/.claude/skills linked elsewhere is left alone and nothing is rewritten again', async () => {
    const setup = await newHome();
    await install(setup, ['--ignore-scripts']);
    const elsewhere = join(setup.home, 'dotfiles');
    await mkdir(elsewhere);
    await mkdir(join(setup.home, '.claude'));
    await symlink(elsewhere, join(setup.home, '.claude/skills'));
    const run = () =>
      exec(join(setup.prefix, 'bin/malm'), ['status', '--json'], {
        cwd: setup.home,
        env: setup.env,
      });
    await run();
    const skill = join(setup.home, '.agents/skills/malm-get-started');
    await writeFile(join(skill, 'SKILL.md'), 'my own text\n');
    const marker = join(setup.home, '.agents/skills', markerName);
    const before = (await stat(marker)).mtimeMs;
    await run();
    await run();
    expect({
      text: await readFile(join(skill, 'SKILL.md'), 'utf8'),
      rewritten: (await stat(marker)).mtimeMs !== before,
      elsewhere: await list(elsewhere),
      agents: await list(join(setup.home, '.agents/skills')),
    }).toStrictEqual({
      text: 'my own text\n',
      rewritten: false,
      elsewhere: [],
      agents: [markerName, ...skills],
    });
  }, 300_000);

  test.each(['.claude', '.claude/skills'])(
    'H. status still answers with the variable set when ~/%s is a plain file',
    async (path) => {
      const setup = await newHome();
      const env = { ...setup.env, MALM_SKIP_SKILLS_INSTALL: '1' };
      await install({ ...setup, env }, []);
      await mkdir(join(setup.home, path, '..'), { recursive: true });
      await writeFile(join(setup.home, path), 'mine\n');
      const run = await exec(join(setup.prefix, 'bin/malm'), ['status', '--json'], {
        cwd: setup.home,
        env,
      });
      expect(accountSkillsSchema.parse(JSON.parse(run.stdout)).data.account_skills).toContain(
        'MALM_SKIP_SKILLS_INSTALL',
      );
    },
    300_000,
  );
});
