import { lstat, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { relative, resolve } from 'node:path';
import {
  containedPath,
  inspectInstalledSkill,
  ownsManifest,
  readManagedManifest,
  SkillInstallerError,
  type BundledSuite,
  type ManagedManifest,
} from './manifest.ts';
import type {
  agentTargetSchema,
  compatibilityDestinationSchema,
  discoveryCopySchema,
  installScopeSchema,
  skillDestinationSchema,
  skillLifecycleStatusSchema,
} from './targets.schema.ts';
import type { z } from 'zod';
import { errorCode } from '@malm/os-compat';

export type AgentTarget = z.infer<typeof agentTargetSchema>;
export type InstallScope = z.infer<typeof installScopeSchema>;
export type CompatibilityDestination = z.infer<typeof compatibilityDestinationSchema>;

const sharedAgents: AgentTarget[] = ['codex', 'claude', 'opencode', 'cursor'];

export type SkillDestination = z.infer<typeof skillDestinationSchema>;

export type DiscoveryCopy = z.infer<typeof discoveryCopySchema>;

const projectLocations: Record<AgentTarget, string> = {
  codex: '.agents/skills',
  claude: '.claude/skills',
  opencode: '.opencode/skills',
  cursor: '.cursor/skills',
};

const globalLocations: Record<AgentTarget, string> = {
  codex: '.agents/skills',
  claude: '.claude/skills',
  opencode: '.config/opencode/skills',
  cursor: '.cursor/skills',
};

function destinationRoot(input: {
  agent: AgentTarget;
  scope: InstallScope;
  projectDir?: string;
  homeDir: string;
}): { root: string; location: string } {
  const location =
    input.scope === 'project' ? projectLocations[input.agent] : globalLocations[input.agent];
  if (input.scope === 'project') {
    if (!input.projectDir) {
      throw new SkillInstallerError(
        'SKILL_PATH_UNSAFE',
        'Project directory is required for project Skill installation',
        'Provide an explicit project directory and retry setup.',
      );
    }
    return { root: resolve(input.projectDir, location), location };
  }
  return { root: resolve(input.homeDir, location), location: `~/${location}` };
}

export function resolveDestinations(input: {
  scope: InstallScope;
  projectDir?: string;
  homeDir?: string;
}): SkillDestination[] {
  const shared = destinationRoot({
    agent: 'codex',
    scope: input.scope,
    ...(input.projectDir ? { projectDir: input.projectDir } : {}),
    homeDir: input.homeDir ?? homedir(),
  });
  const compatibilityAgents: AgentTarget[] = ['claude', 'opencode', 'cursor'];
  const compatibility = compatibilityAgents.map((agent) => ({
    agents: [agent],
    ...destinationRoot({
      agent,
      scope: input.scope,
      ...(input.projectDir ? { projectDir: input.projectDir } : {}),
      homeDir: input.homeDir ?? homedir(),
    }),
  }));
  return [
    {
      agents: sharedAgents,
      scope: input.scope,
      ...shared,
      compatibility,
    },
  ];
}

function discoveryDestinations(input: {
  projectDir: string;
  homeDir: string;
  scope?: InstallScope;
}): Array<SkillDestination & { agent: AgentTarget }> {
  const scopes: InstallScope[] = input.scope ? [input.scope] : ['project', 'global'];
  return scopes.map((scope) => ({
    agent: 'codex',
    agents: sharedAgents,
    scope,
    ...destinationRoot({
      agent: 'codex',
      scope,
      projectDir: input.projectDir,
      homeDir: input.homeDir,
    }),
  }));
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (errorCode(error) === 'ENOENT') {
      return false;
    }
    throw error;
  }
}

export async function inspectDiscoveryCopies(input: {
  suite: BundledSuite;
  projectDir: string;
  homeDir?: string;
  scope?: InstallScope;
}): Promise<DiscoveryCopy[]> {
  const copies: DiscoveryCopy[] = [];
  for (const destination of discoveryDestinations({
    projectDir: resolve(input.projectDir),
    homeDir: resolve(input.homeDir ?? homedir()),
    ...(input.scope ? { scope: input.scope } : {}),
  })) {
    const manifest = await readManagedManifest(destination.root, input.suite.binary);
    const context = { suite: input.suite, projectDir: input.projectDir, destination, manifest };
    for (const [skill, expectedHash] of Object.entries(input.suite.skills)) {
      const copy = await inspectDiscoveryCopy(context, skill, expectedHash);
      if (copy) {
        copies.push(copy);
      }
    }
  }
  return copies;
}

type DiscoveryContext = {
  suite: BundledSuite;
  projectDir: string;
  destination: SkillDestination & { agent: AgentTarget };
  manifest: ManagedManifest | undefined;
};

async function isEmptySkillDirectory(path: string): Promise<boolean> {
  const info = await lstat(path);
  return (
    info.isDirectory() &&
    !info.isSymbolicLink() &&
    (await readdir(path, { recursive: true, withFileTypes: true })).every((entry) =>
      entry.isDirectory(),
    )
  );
}

function discoveryState(input: {
  suite: BundledSuite;
  manifest: ManagedManifest | undefined;
  skill: string;
  installed: boolean;
}): DiscoveryCopy['state'] {
  const { suite, manifest, skill } = input;
  if (!manifest?.skills[skill]) {
    return 'unmanaged';
  }
  if (!ownsManifest(suite, manifest)) {
    return 'different_owner';
  }
  if (manifest.version !== suite.version) {
    return 'outdated';
  }
  return input.installed ? 'managed' : 'managed_modified';
}

async function inspectDiscoveryCopy(
  context: DiscoveryContext,
  skill: string,
  expectedHash: string,
): Promise<DiscoveryCopy | undefined> {
  const { suite, projectDir, destination, manifest } = context;
  const skillPath = containedPath(destination.root, skill);
  if (!(await exists(skillPath)) || (await isEmptySkillDirectory(skillPath))) {
    return undefined;
  }
  const inspection = await inspectInstalledSkill(
    destination.root,
    { name: skill, expectedHash },
    manifest,
  );
  return {
    agent: destination.agent,
    scope: destination.scope,
    root: destination.root,
    location:
      destination.scope === 'global'
        ? destination.location
        : relative(projectDir, destination.root) || '.',
    skill,
    state: discoveryState({ suite, manifest, skill, installed: inspection.state === 'installed' }),
  };
}

export type SkillLifecycleStatus = z.infer<typeof skillLifecycleStatusSchema>;

/** Priority-ordered status derived from raw per-copy discovery states. */
export function aggregateDiscoveryStatus(
  copies: readonly DiscoveryCopy[],
  expectedSkills: readonly string[],
): SkillLifecycleStatus {
  const uniqueCopies = uniqueByLocation(copies);
  const conflicts = uniqueCopies.some(
    (copy) => copy.state === 'unmanaged' || copy.state === 'different_owner',
  );
  if (conflicts) {
    return 'conflicting';
  }
  if (isShadowed(uniqueCopies)) {
    return 'shadowed';
  }
  const modified = uniqueCopies.some(
    (copy) => copy.state === 'managed_modified' || copy.state === 'outdated',
  );
  return modified ? 'outdated' : completeness(uniqueCopies, expectedSkills);
}

function uniqueByLocation(copies: readonly DiscoveryCopy[]): DiscoveryCopy[] {
  const copiesByLocation = new Map<string, DiscoveryCopy>();
  for (const copy of copies) {
    const key = `${copy.root}:${copy.skill}`;
    if (!copiesByLocation.has(key)) {
      copiesByLocation.set(key, copy);
    }
  }
  return [...copiesByLocation.values()];
}

function isShadowed(uniqueCopies: readonly DiscoveryCopy[]): boolean {
  const skillRoots = new Map<string, Set<string>>();
  for (const copy of uniqueCopies) {
    const key = `${copy.agent}:${copy.skill}`;
    const roots = skillRoots.get(key) ?? new Set<string>();
    roots.add(copy.root);
    skillRoots.set(key, roots);
  }
  return [...skillRoots.entries()].some(
    ([key, roots]) =>
      roots.size > 1 &&
      uniqueCopies.some(
        (copy) => `${copy.agent}:${copy.skill}` === key && copy.state !== 'managed',
      ),
  );
}

function completeness(
  uniqueCopies: readonly DiscoveryCopy[],
  expectedSkills: readonly string[],
): SkillLifecycleStatus {
  const present = new Set(uniqueCopies.map((copy) => copy.skill));
  if (present.size === 0) {
    return 'missing';
  }
  return expectedSkills.every((skill) => present.has(skill)) ? 'installed' : 'partial';
}
