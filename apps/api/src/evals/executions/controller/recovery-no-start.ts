import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { InvariantError, canonicalJson, toJsonValue } from '@malm/contracts';
import { controllerNoStartProofSchema, controllerLaunchAbandonedCause } from '@malm/eval-contracts';
import type { ControllerFailureCause, ControllerScope } from '@malm/eval-contracts';
import { releaseUnstartedTrial } from './ownership-release.ts';
import { ControllerOperationError, reportControllerError } from './diagnostics.ts';
import { optionalControllerFact, saveControllerFact } from './state.ts';
import { readControllerLaunchFailure } from './launch-failure.ts';
import { removeProviderKeyFile } from './sandbox/provider-profile.ts';
import { removeDeliveredCredentials } from './runtime/credentials.ts';
import type { RecoveryFacts } from './recovery-facts.ts';

const readPreviousNoStart = async (root: string, scope: ControllerScope) => {
  await mkdir(root, { recursive: true, mode: 0o750 });
  const previous = await optionalControllerFact(
    join(root, 'no-start.json'),
    controllerNoStartProofSchema,
  );
  if (
    previous &&
    canonicalJson(toJsonValue(previous.scope)).hash !== canonicalJson(toJsonValue(scope)).hash
  ) {
    throw new InvariantError('Retained no-start proof belongs to another scope.');
  }
  return previous;
};

const noStartProof = (facts: RecoveryFacts, removed: boolean, cause: ControllerFailureCause) => {
  const { scope, runtime } = facts;
  return controllerNoStartProofSchema.parse({
    protocol: 'controller_no_start_v1',
    scope,
    workspace_absent: true,
    placement: removed ? 'removed' : 'not_requested',
    host: { unit: runtime.unit, observed_at: new Date().toISOString() },
    cause,
    observed_at: new Date().toISOString(),
  });
};

const releaseProviderKey = async (facts: RecoveryFacts) => {
  if (facts.fact?.operation.protocol === 'controller_provider_v1') {
    await removeProviderKeyFile(facts.config, facts.fact.operation.key_file);
  }
};

/** Records the no-start proof with its cause and releases the trial as never started. */
const recordNoStart = async (
  facts: RecoveryFacts,
  removed: boolean,
  cause?: ControllerFailureCause,
) => {
  const { config, pool, scope, root } = facts;
  const previous = await readPreviousNoStart(root, scope);
  // The cause survives the process that observed it; an unrecorded release
  // (a lost controller) still names its own cause so the CLI can show it.
  const launchFailure = await readControllerLaunchFailure(config, scope);
  const recordedCause = launchFailure?.cause ?? cause ?? controllerLaunchAbandonedCause;
  const proof = noStartProof(facts, removed, recordedCause);
  if (!previous) {
    await saveControllerFact(join(root, 'no-start.json'), proof);
  }
  if (!launchFailure) {
    await reportControllerError(
      config,
      new ControllerOperationError(recordedCause.code, recordedCause.message),
      { scope, event: 'controller_launch_abandoned' },
    ).catch(() => {});
  }
  await releaseUnstartedTrial(pool, scope, proof);
  await releaseProviderKey(facts);
  await removeDeliveredCredentials(root);
  return 'released-unstarted';
};

/** Releases an attempt whose task never started, after its compute group settles. */
export const releaseNoStart = async (
  facts: RecoveryFacts,
  removed: boolean,
  cause?: ControllerFailureCause,
) => {
  return recordNoStart(facts, removed, cause);
};
