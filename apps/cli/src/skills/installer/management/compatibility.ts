import { lstat, readlink, rm, symlink } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';
import {
  CompatibilitySkillError,
  type CompatibilityLinkAction,
  type CompatibilityPlan,
} from './installation-types.ts';
import { acquireMutationLock } from './lock.ts';
import {
  containedPath,
  hashSkillDirectory,
  manifestFilename,
  ownsManifest,
  readManagedManifest,
  SkillInstallerError,
  type BundledSuite,
} from '../manifest.ts';
import { pathExists } from '../../../files.ts';
import type { CompatibilityDestination, SkillDestination } from '../targets.ts';

function destinationForPlan(plan: CompatibilityPlan): SkillDestination {
  return {
    agents: plan.agents,
    scope: plan.scope,
    root: plan.sourceRoot,
    location: plan.location,
  };
}

function compatibilityForPlan(plan: CompatibilityPlan): CompatibilityDestination {
  return { agents: plan.agents, root: plan.root, location: plan.location };
}

type Roots = { source: string; target: string };
type SkillPaths = { name: string; source: string; target: string };
type PreviousManifest = Awaited<ReturnType<typeof readManagedManifest>>;

const conflict = (message: string, hint: string): SkillInstallerError =>
  new SkillInstallerError('SKILL_CONFLICT', message, hint);

const skillPaths = (roots: Roots, name: string): SkillPaths => ({
  name,
  source: containedPath(roots.source, name),
  target: containedPath(roots.target, name),
});

async function planExistingLink(paths: SkillPaths): Promise<CompatibilityLinkAction> {
  const linked = resolve(dirname(paths.target), await readlink(paths.target));
  if (linked === paths.source) {
    return { action: 'reuse', ...paths };
  }
  throw conflict(
    'A compatibility Skill links to another location',
    'Remove the conflicting link and retry setup.',
  );
}

async function planExistingDirectory(
  paths: SkillPaths,
  recordedHash: string | undefined,
): Promise<CompatibilityLinkAction> {
  if (!recordedHash) {
    throw conflict(
      'A same-named compatibility Skill already exists',
      'Remove the conflicting Skill and retry setup.',
    );
  }
  if ((await hashSkillDirectory(paths.target)) === recordedHash) {
    return { action: 'replace', ...paths };
  }
  throw conflict(
    'A managed compatibility Skill was modified',
    'Review the modified Skill before retrying setup.',
  );
}

async function planSuiteSkill(
  roots: Roots,
  previous: PreviousManifest,
  name: string,
): Promise<CompatibilityLinkAction> {
  const paths = skillPaths(roots, name);
  if (!(await pathExists(paths.target))) {
    return { action: 'create', ...paths };
  }
  const info = await lstat(paths.target);
  if (info.isSymbolicLink()) {
    return planExistingLink(paths);
  }
  return planExistingDirectory(paths, previous?.skills[name]);
}

async function assertObsoleteUntouched(
  paths: SkillPaths,
  recordedHash: string | undefined,
): Promise<void> {
  if (!(await lstat(paths.target)).isSymbolicLink()) {
    if ((await hashSkillDirectory(paths.target)) !== recordedHash) {
      throw conflict(
        'An obsolete managed compatibility Skill was modified',
        'Review the modified Skill before retrying setup.',
      );
    }
    return;
  }
  if (resolve(dirname(paths.target), await readlink(paths.target)) !== paths.source) {
    throw conflict(
      'An obsolete compatibility Skill links to another location',
      'Review the conflicting link before retrying setup.',
    );
  }
}

async function planObsoleteSkill(
  roots: Roots,
  previous: PreviousManifest,
  name: string,
): Promise<CompatibilityLinkAction | undefined> {
  const paths = skillPaths(roots, name);
  if (!(await pathExists(paths.target))) {
    return undefined;
  }
  await assertObsoleteUntouched(paths, previous?.skills[name]);
  return { action: 'remove', ...paths };
}

async function planActions(
  suite: BundledSuite,
  roots: Roots,
  previous: PreviousManifest,
): Promise<CompatibilityLinkAction[]> {
  const actions: CompatibilityLinkAction[] = [];
  for (const name of Object.keys(suite.skills)) {
    actions.push(await planSuiteSkill(roots, previous, name));
  }
  for (const name of Object.keys(previous?.skills ?? {}).filter(
    (name) => suite.skills[name] === undefined,
  )) {
    const action = await planObsoleteSkill(roots, previous, name);
    if (action) {
      actions.push(action);
    }
  }
  return actions;
}

async function inspectCompatibilityRoot(
  suite: BundledSuite,
  destination: SkillDestination,
  compatibility: CompatibilityDestination,
): Promise<CompatibilityPlan> {
  try {
    const previous = await readManagedManifest(compatibility.root, suite.binary);
    if (previous && !ownsManifest(suite, previous)) {
      throw conflict(
        'A compatibility destination is managed by another CLI package',
        'Remove the conflicting installation and retry setup.',
      );
    }
    const roots = { source: destination.root, target: compatibility.root };
    return {
      agents: compatibility.agents,
      scope: destination.scope,
      root: compatibility.root,
      location: compatibility.location,
      sourceRoot: destination.root,
      actions: await planActions(suite, roots, previous),
    };
  } catch (error) {
    if (error instanceof CompatibilitySkillError) {
      throw error;
    }
    const failure =
      error instanceof SkillInstallerError
        ? error
        : new SkillInstallerError(
            'SKILL_INSTALLATION_FAILED',
            'A compatibility destination could not be inspected',
            'Check the destination permissions and retry setup.',
          );
    throw new CompatibilitySkillError(failure, {
      agents: compatibility.agents,
      scope: destination.scope,
      location: compatibility.location,
    });
  }
}

export async function inspectCompatibilityLinks(
  suite: BundledSuite,
  destinations: readonly SkillDestination[],
): Promise<CompatibilityPlan[]> {
  const plans: CompatibilityPlan[] = [];
  for (const destination of destinations) {
    for (const compatibility of destination.compatibility ?? []) {
      plans.push(await inspectCompatibilityRoot(suite, destination, compatibility));
    }
  }
  return plans;
}

async function applyLinkAction(root: string, action: CompatibilityLinkAction): Promise<void> {
  if (action.action === 'reuse') {
    return;
  }
  if (action.action === 'replace' || action.action === 'remove') {
    await rm(action.target, { recursive: true });
  }
  if (action.action === 'create' || action.action === 'replace') {
    await symlink(
      process.platform === 'win32' ? action.source : relative(root, action.source),
      action.target,
      process.platform === 'win32' ? 'junction' : 'dir',
    );
  }
}

export async function synchronizeCompatibilityPlan(
  suite: BundledSuite,
  plan: CompatibilityPlan,
): Promise<void> {
  const lock = await acquireMutationLock(plan.root, suite.binary);
  try {
    const current = await inspectCompatibilityRoot(
      suite,
      destinationForPlan(plan),
      compatibilityForPlan(plan),
    );
    for (const action of current.actions) {
      await applyLinkAction(plan.root, action);
    }
    await rm(containedPath(plan.root, manifestFilename(suite.binary)), { force: true });
  } finally {
    await lock.release();
  }
}
