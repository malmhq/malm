import { existsSync } from 'node:fs';
import { cp, lstat, mkdir, readdir, readFile, realpath, rename, symlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { parseJson } from '@malm/contracts';
import { homedir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { errorCode } from '@malm/os-compat';
import type { z } from 'zod';
import {
  acquireMutationLock,
  aggregateDiscoveryStatus,
  CompatibilitySkillError,
  inspectBundledSuite,
  inspectCompatibilityLinks,
  inspectDiscoveryCopies,
  PartialSkillInstallationError,
  readManagedManifest,
  resolveDestinations,
  SkillInstallerError,
  synchronizeSkillSuite,
  type InstallScope,
  type SkillDestination,
} from './installer/index.ts';

import { CliError, cliErrors, type ErrorDetails } from '../errors.ts';
import { pathExists } from '../files.ts';
import { packageIdentitySchema } from './skill-lifecycle.schema.ts';
import type { lifecycleResultSchema } from './skill-lifecycle.schema.ts';

export type LifecycleResult = z.infer<typeof lifecycleResultSchema>;

const sharedAgents = ['codex', 'claude', 'opencode', 'cursor'];
export const hasManagedSkills = (projectDir: string): boolean =>
  existsSync(join(projectDir, '.agents/skills/.malm-managed.json'));

/** MALM_SKIP_SKILLS_INSTALL=1: never install into the account by itself; explicit commands still do. */
export const skillsAutoInstallOff = (): boolean => process.env['MALM_SKIP_SKILLS_INSTALL'] === '1';

export const skillsAutoInstallOffNotice =
  'MALM_SKIP_SKILLS_INSTALL=1 turns off installing and upgrading them automatically. Run malm skills install --global to install or upgrade them.';

export const packageIdentity = async (
  packageRoot: string,
): Promise<z.infer<typeof packageIdentitySchema>> => {
  const value = packageIdentitySchema.safeParse(
    parseJson(await readFile(join(packageRoot, 'package.json'), 'utf8')),
  );
  if (!value.success) {
    throw cliErrors.internal();
  }
  return value.data;
};

const bundledSuite = async (packageRoot: string) => {
  const identity = await packageIdentity(packageRoot);
  return inspectBundledSuite({
    sourceRoot: join(packageRoot, 'skills'),
    packageName: identity.name,
    previousPackageNames: ['@malm/cli'],
    binary: 'malm',
    version: identity.version,
  });
};

const installerError = (error: SkillInstallerError): CliError => {
  const details: ErrorDetails =
    error instanceof PartialSkillInstallationError
      ? {
          destinations: error.receipt.destinations.map((destination) => ({
            agents: destination.agents,
            scope: destination.scope,
            location: destination.location,
            status: destination.status,
            ...(destination.code === undefined ? {} : { code: destination.code }),
          })),
        }
      : {};
  return new CliError({
    code: error.code,
    message: error.message,
    hint: error.hint,
    ...(Object.keys(details).length === 0 ? {} : { details }),
  });
};

const realPath = async (path: string): Promise<string | undefined> => {
  try {
    return await realpath(path);
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(errorCode(error) ?? '')) {
      return undefined;
    }
    throw error;
  }
};

const isLink = async (path: string): Promise<boolean> =>
  (await lstat(path).catch(() => undefined))?.isSymbolicLink() ?? false;

// A missing path resolves through its parent, so a linked ~/.claude still counts as its target.
const resolvedPath = async (path: string): Promise<string | undefined> => {
  const actual = await realPath(path);
  if (actual !== undefined) {
    return actual;
  }
  const parent = await realPath(dirname(path));
  return parent === undefined ? undefined : join(parent, basename(path));
};

// True when `path` (or its parent) already links to `target`. A link that does not resolve yet
// counts too: planning it as a separate directory would later delete the Skills it points to.
const linksTo = async (path: string, target: string): Promise<boolean> => {
  if ((await realPath(path)) === undefined && (await isLink(path))) {
    return true;
  }
  const actual = await resolvedPath(path);
  if (actual === undefined) {
    return isLink(dirname(path));
  }
  return actual === (await resolvedPath(target));
};

// Claude Code reads only .claude/skills at project scope; Codex, Cursor and OpenCode read
// .agents/skills. A .claude/skills that already links to .agents/skills needs no per-Skill links.
const projectCompatibility = async (destination: SkillDestination) => {
  const claude = (destination.compatibility ?? []).filter((link) => link.agents.includes('claude'));
  const aliased = await Promise.all(claude.map((link) => linksTo(link.root, destination.root)));
  return claude.filter((_, index) => !aliased[index]);
};

const accountFolder = (folder: '.agents' | '.claude') => join(homedir(), folder, 'skills');

/** `ifFile` is the answer when `root`, or a folder above it, is a plain file. */
const absentFrom = async (root: string, names: string[], ifFile: string[]) => {
  try {
    const present = await Promise.all(names.map((name) => pathExists(join(root, name))));
    return names.filter((_, index) => !present[index]);
  } catch (error) {
    if (errorCode(error) === 'ENOTDIR') {
      return ifFile;
    }
    throw error;
  }
};

/** The bundled Skills with no account folder, and with no Claude Code link. */
export const absentAccountSkills = async (packageRoot: string) => {
  const bundled = await readdir(join(packageRoot, 'skills'));
  const claude = accountFolder('.claude');
  return {
    folders: await absentFrom(accountFolder('.agents'), bundled, bundled),
    // A linked or plain-file ~/.claude is the person's own layout: nothing to add there.
    links: (await isLink(claude)) ? [] : await absentFrom(claude, bundled, []),
  };
};

const copySkill = async (packageRoot: string, name: string) => {
  const root = accountFolder('.agents');
  // Copy aside first: a half-copied folder would count as present and never be repaired.
  const stage = join(root, `.malm-stage-${randomUUID()}`);
  await cp(join(packageRoot, 'skills', name), stage, { recursive: true });
  await rename(stage, join(root, name));
};

const linkSkill = async (name: string) => {
  const claude = accountFolder('.claude');
  const source = join(accountFolder('.agents'), name);
  const windows = process.platform === 'win32';
  await mkdir(claude, { recursive: true });
  await symlink(
    windows ? source : relative(claude, source),
    join(claude, name),
    windows ? 'junction' : 'dir',
  );
};

/**
 * Put back what was deleted from an installed account. A folder or link that exists is never
 * touched, so edits survive; upgrades stay with npm install and skills install --global.
 */
export const restoreAbsentSkills = async (packageRoot: string): Promise<boolean> => {
  const root = accountFolder('.agents');
  const recorded = (await readManagedManifest(root, 'malm'))?.skills ?? {};
  const absent = await absentAccountSkills(packageRoot);
  const folders = absent.folders.filter((name) => recorded[name]);
  const links = absent.links.filter((name) => recorded[name]);
  if (folders.length === 0 && links.length === 0) {
    return false;
  }
  const lock = await acquireMutationLock(root, 'malm');
  try {
    for (const name of folders) {
      await copySkill(packageRoot, name);
    }
    for (const name of links) {
      await linkSkill(name);
    }
  } finally {
    await lock.release();
  }
  return true;
};

const planSkillInstallation = async (
  projectDir: string,
  packageRoot: string,
  scope: InstallScope,
) => {
  const suite = await bundledSuite(packageRoot);
  const copies = await inspectDiscoveryCopies({
    suite,
    projectDir,
    homeDir: homedir(),
    scope,
  });
  if (copies.some((copy) => copy.state === 'unmanaged' || copy.state === 'different_owner')) {
    throw new CliError({
      code: 'SKILL_CONFLICT',
      message: 'A same-named Skill is not managed by this CLI',
      hint: 'Remove the conflicting Skill or choose another destination.',
      details: {
        destinations: copies
          .filter((copy) => copy.state === 'unmanaged' || copy.state === 'different_owner')
          .map(({ agent, scope: copyScope, location, skill, state }) => ({
            agent,
            scope: copyScope,
            location,
            skill,
            state,
          })),
      },
    });
  }
  const resolved = await Promise.all(
    resolveDestinations({ scope, projectDir, homeDir: homedir() }).map(async (destination) => ({
      ...destination,
      compatibility: await projectCompatibility(destination),
    })),
  );
  try {
    const compatibility = await inspectCompatibilityLinks(suite, resolved);
    return { suite, destinations: resolved, copies, compatibility };
  } catch (error) {
    if (!(error instanceof CompatibilitySkillError)) {
      throw error;
    }
    throw new CliError({
      code: error.code,
      message: error.message,
      hint: error.hint,
      details: { destinations: [error.destination] },
    });
  }
};

export const setupLifecycle = async (
  projectDir: string,
  packageRoot: string,
  scope: InstallScope = 'project',
): Promise<LifecycleResult> => {
  const { suite, destinations } = await planSkillInstallation(
    resolve(projectDir),
    packageRoot,
    scope,
  );
  let receipt;
  try {
    receipt = await synchronizeSkillSuite(suite, destinations);
  } catch (error) {
    if (error instanceof SkillInstallerError) {
      throw installerError(error);
    }
    throw error;
  }
  return {
    ready: true,
    skills: {
      status: 'installed',
      package_version: suite.version,
      destinations: receipt.destinations.map((destination) => ({
        agents: destination.agents,
        scope: destination.scope,
        location: destination.location,
        skill_hashes: suite.skills,
      })),
    },
  };
};

export const inspectLifecycle = async (
  projectDir: string,
  packageRoot: string,
): Promise<LifecycleResult> => {
  const suite = await bundledSuite(packageRoot);
  const copies = (
    await inspectDiscoveryCopies({
      suite,
      projectDir: resolve(projectDir),
      homeDir: homedir(),
      scope: 'project',
    })
  ).filter((copy) => copy.scope === 'project' && copy.location === '.agents/skills');
  const status = aggregateDiscoveryStatus(copies, Object.keys(suite.skills));
  const installedDestinations = new Map<
    string,
    { agents: Set<string>; scope: string; location: string }
  >();
  for (const copy of copies) {
    const key = `${copy.scope}:${copy.location}`;
    const destination = installedDestinations.get(key) ?? {
      agents: new Set<string>(),
      scope: copy.scope,
      location: copy.location,
    };
    for (const agent of sharedAgents) {
      destination.agents.add(agent);
    }
    installedDestinations.set(key, destination);
  }
  return {
    ready: status === 'installed',
    skills: {
      status,
      package_version: suite.version,
      destinations: [...installedDestinations.values()].map((destination) => ({
        agents: [...destination.agents],
        scope: destination.scope,
        location: destination.location,
        skill_hashes: suite.skills,
      })),
    },
  };
};
