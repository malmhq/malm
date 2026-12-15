import { inspectCompatibilityLinks, synchronizeCompatibilityPlan } from './compatibility.ts';
import {
  PartialSkillInstallationError,
  type CompatibilityPlan,
  type DestinationReceipt,
  type InstallationReceipt,
} from './installation-types.ts';
import { SkillInstallerError, type BundledSuite } from '../manifest.ts';
import { synchronizeRoot } from './synchronization/synchronize-root.ts';
import type { SkillDestination } from '../targets.ts';

export {
  CompatibilitySkillError,
  PartialSkillInstallationError,
  type InstallationReceipt,
} from './installation-types.ts';
export { inspectCompatibilityLinks } from './compatibility.ts';

function failedReceipt(destination: SkillDestination): DestinationReceipt {
  return {
    agents: destination.agents,
    scope: destination.scope,
    location: destination.location,
    status: 'failed',
    code: 'SKILL_INSTALLATION_FAILED',
  };
}

function receiptForSuite(suite: BundledSuite): InstallationReceipt {
  return {
    package: suite.packageName,
    binary: suite.binary,
    version: suite.version,
    skills: suite.skills,
    destinations: [],
  };
}

const failureCode = (error: unknown) =>
  error instanceof SkillInstallerError ? error.code : 'SKILL_INSTALLATION_FAILED';

async function installDestination(
  suite: BundledSuite,
  destination: SkillDestination,
): Promise<DestinationReceipt> {
  try {
    await synchronizeRoot(suite, destination);
    return {
      agents: destination.agents,
      scope: destination.scope,
      location: destination.location,
      status: 'installed',
    };
  } catch (error) {
    return { ...failedReceipt(destination), code: failureCode(error) };
  }
}

async function installCompatibility(
  suite: BundledSuite,
  plan: CompatibilityPlan,
  sourceInstalled: boolean,
): Promise<DestinationReceipt> {
  const target = { agents: plan.agents, scope: plan.scope, location: plan.location };
  if (!sourceInstalled) {
    return { ...target, status: 'failed', code: 'SKILL_INSTALLATION_FAILED' };
  }
  try {
    await synchronizeCompatibilityPlan(suite, plan);
    return { ...target, status: 'installed' };
  } catch (error) {
    return { ...target, status: 'failed', code: failureCode(error) };
  }
}

export async function synchronizeSkillSuite(
  suite: BundledSuite,
  destinations: readonly SkillDestination[],
): Promise<InstallationReceipt> {
  const compatibilityPlans = await inspectCompatibilityLinks(suite, destinations);
  const receipt = receiptForSuite(suite);
  const installedRoots = new Set<string>();
  for (const destination of destinations) {
    const installed = await installDestination(suite, destination);
    if (installed.status === 'installed') {
      installedRoots.add(destination.root);
    }
    receipt.destinations.push(installed);
  }
  for (const plan of compatibilityPlans) {
    receipt.destinations.push(
      await installCompatibility(suite, plan, installedRoots.has(plan.sourceRoot)),
    );
  }
  if (receipt.destinations.some((destination) => destination.status === 'failed')) {
    throw new PartialSkillInstallationError(receipt);
  }
  return receipt;
}
