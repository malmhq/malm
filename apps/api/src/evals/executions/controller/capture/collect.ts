import { join } from 'node:path';
import { parseJson } from '@malm/contracts';
import {
  computeCaptureDirectory,
  controllerComputeWorkspace,
  controllerCaptureInvocationSchema,
  controllerCaptureResultSchema,
} from '@malm/eval-contracts';
import type { ControllerScope } from '@malm/eval-contracts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { controllerLaunchFactSchema, controllerRequestedFactSchema } from '../config.schema.ts';
import { optionalControllerFact, readControllerFact, saveControllerFact } from '../state.ts';
import { controllerAttemptDirectory } from '../runtime.ts';
import { runBoundedChild } from '../runtime/child.ts';
import { controllerRuntimeLocation } from '../runtime/paths.ts';
import {
  computeCollectionFailureSchema,
  readComputeCollectionFailure,
  controllerCollectedCaptureSchema,
  controllerRuntimeExitSchema,
} from './capture.schema.ts';
import { readCaptureOutcome } from './outcome.ts';
import { computeName } from '../runtime/compute-placement.ts';
import { computeAllocationSchema, computeCaptureExecSchema } from '../runtime/compute.schema.ts';
import type { ComputeAllocation } from '../runtime/compute.schema.ts';
import { downloadComputeCapture } from './compute-download.ts';
import {
  captureIdentity,
  outcomeConfirmed,
  readCaptureSecrets,
  recordCaptureIntent,
  scopeHash,
} from './collect.shared.ts';
import type { CaptureInvocation, CaptureSubject } from './collect.shared.ts';
import { collectProviderCapture } from './collect-provider.ts';

type CaptureCall = { root: string; signal: AbortSignal };

const readRetainedCapture = async (
  config: ExecutionControllerConfig,
  scope: ControllerScope,
  root: string,
) => {
  const previous = await optionalControllerFact(
    join(root, 'capture-collected.json'),
    controllerCollectedCaptureSchema,
  );
  if (
    previous &&
    (scopeHash(previous.scope) !== scopeHash(scope) ||
      previous.artifact_sha256 !== config.CONTROLLER_RUNTIME_SHA256 ||
      previous.result.directory !== join(root, 'capture', 'sealed'))
  ) {
    throw new Error('Retained capture belongs to another scope or release.');
  }
  return previous?.result;
};

const readComputeAllocation = async (
  config: ExecutionControllerConfig,
  scope: ControllerScope,
  requested: ReturnType<typeof controllerRequestedFactSchema.parse>,
) => {
  if (
    requested.compute_name &&
    requested.compute_name !== computeName(config, scope, requested.runtime_group)
  ) {
    throw new Error('Capture differs from its original compute runtime name.');
  }
  if (!requested.compute_name) {
    throw new Error('Capture requires its original compute runtime placement.');
  }
  return readControllerFact(
    join(config.CONTROLLER_STATE_DIRECTORY, 'compute', requested.compute_name, 'placement.json'),
    computeAllocationSchema,
  );
};

/** The capture reads only the runtime whose outcome the controller acknowledged. */
const readAcknowledgedRuntime = async (
  config: ExecutionControllerConfig,
  { pool, scope }: CaptureSubject,
  root: string,
) => {
  const outcome = await readCaptureOutcome(config, pool, scope);
  const requested = await readControllerFact(
    join(root, 'runtime-requested.json'),
    controllerRequestedFactSchema,
  );
  const exited = await optionalControllerFact(
    join(root, 'runtime-exit.json'),
    controllerRuntimeExitSchema,
  );
  const runtime = controllerRuntimeLocation(
    config.CONTROLLER_STATE_DIRECTORY,
    scope,
    requested.runtime_group,
  );
  const compute = await readComputeAllocation(config, scope, requested);
  if (
    [outcome.scope, requested.scope, ...(exited ? [exited.scope] : [])].some(
      (saved) => scopeHash(saved) !== scopeHash(scope),
    ) ||
    requested.artifact_sha256 !== config.CONTROLLER_RUNTIME_SHA256 ||
    !outcomeConfirmed(outcome, exited) ||
    requested.unit !== runtime.unit ||
    requested.runtime_directory !== runtime.directory ||
    outcome.directory !== join(controllerComputeWorkspace, 'run')
  ) {
    throw new Error('Capture requires the original acknowledged runtime outcome.');
  }
  return { outcome, requested, compute };
};

const buildCaptureInvocation = async (
  config: ExecutionControllerConfig,
  subject: CaptureSubject,
  { root, runtime }: { root: string; runtime: Awaited<ReturnType<typeof readAcknowledgedRuntime>> },
) => {
  const { outcome, requested } = runtime;
  const { work, identity } = await captureIdentity(config, subject, outcome.result.status);
  const { secrets, ephemeralSecrets } = await readCaptureSecrets(
    config,
    root,
    requested.runtime_group,
  );
  return controllerCaptureInvocationSchema.parse({
    protocol: 'controller_capture_v1',
    collection: {
      directory: outcome.directory,
      controller_directory: controllerComputeWorkspace,
      compute_workspace: true,
      ...(requested.runtime_group ? { runtime_group: requested.runtime_group } : {}),
      spool_directory: join(computeCaptureDirectory(subject.scope), 'checkpoint'),
      identity,
      selected_trials: [work.selected],
      secrets,
      ephemeral_secrets: ephemeralSecrets,
    },
  });
};

/** Capture only reads the stopped runtime and atomically publishes its checkpoint. */
const runCaptureCollector = async (
  config: ExecutionControllerConfig,
  input: {
    unit: string;
    directory: string;
    invocation: CaptureInvocation;
    compute: ComputeAllocation;
  },
  { root, signal }: CaptureCall,
) => {
  const { unit, directory, invocation, compute } = input;
  const child = await runBoundedChild(
    config,
    { unit, directory, entry: 'trial-capture.js', invocation, computeCapture: compute },
    signal,
  );
  if (child.code !== 0) {
    const failure = readComputeCollectionFailure(child.stderr);
    if (failure && failure.phase !== 'publish') {
      // Before publication, a confirmed collector error leaves no checkpoint to export.
      await saveControllerFact(join(root, 'compute-collection-failed.json'), failure);
    }
    throw new Error(
      failure
        ? `Compute capture failed during ${failure.phase} (${failure.code}); retain its source and workspace.`
        : 'Compute capture failed; retain its source and workspace.',
    );
  }
  const produced = controllerCaptureResultSchema.parse(parseJson(child.stdout.trim()));
  if (produced.directory !== invocation.collection.spool_directory) {
    throw new Error('Compute capture returned a different spool.');
  }
  return produced.sha256;
};

const computeCaptureExec = (
  config: ExecutionControllerConfig,
  compute: ComputeAllocation,
  scope: ControllerScope,
) =>
  optionalControllerFact(
    join(
      config.CONTROLLER_STATE_DIRECTORY,
      'compute',
      compute.name,
      'captures',
      'capture-' + scopeHash(scope).slice(0, 32),
      'exec-requested.json',
    ),
    computeCaptureExecSchema,
  );

const refuseKnownCollectionFailure = async (root: string) => {
  const knownFailure = await optionalControllerFact(
    join(root, 'compute-collection-failed.json'),
    computeCollectionFailureSchema,
  );
  if (knownFailure) {
    throw new Error(
      `Compute capture failed during ${knownFailure.phase} (${knownFailure.code}); retain its source and workspace.`,
    );
  }
};

const exportCheckpoint = async (
  config: ExecutionControllerConfig,
  input: {
    root: string;
    signal: AbortSignal;
    compute: ComputeAllocation;
    invocation: CaptureInvocation;
  },
  digest?: string,
) =>
  downloadComputeCapture(
    config,
    input.compute,
    input.invocation.collection.identity,
    input.root,
    input.signal,
    digest,
  );

/** Capture a Kubernetes compute runtime through its exec stream and workspace download. */
const collectComputeCapture = async (
  config: ExecutionControllerConfig,
  subject: CaptureSubject,
  { root, signal }: CaptureCall,
) => {
  const { scope } = subject;
  const runtime = await readAcknowledgedRuntime(config, subject, root);
  const { compute } = runtime;
  const invocation = await buildCaptureInvocation(config, subject, { root, runtime });
  const directory = join(root, 'capture-runtime');
  const unit = 'malm-capture-' + scopeHash(scope).slice(0, 32);
  await recordCaptureIntent(config, { scope, unit, root }, invocation);
  const exec = await computeCaptureExec(config, compute, scope);
  await refuseKnownCollectionFailure(root);
  const call = { root, signal, compute, invocation };
  let captured = exec ? await exportCheckpoint(config, call) : null;
  if (!captured) {
    const digest = await runCaptureCollector(
      config,
      { unit, directory, invocation, compute },
      { root, signal },
    );
    captured = await exportCheckpoint(config, call, digest);
    if (!captured) {
      throw new Error('Compute capture reported a checkpoint that could not be found.');
    }
  }
  await saveControllerFact(join(root, 'capture-collected.json'), {
    scope,
    artifact_sha256: config.CONTROLLER_RUNTIME_SHA256,
    result: captured,
  });
  return captured;
};

const launchIsProvider = async (root: string) => {
  const launch = await optionalControllerFact(
    join(root, 'launch-intent.json'),
    controllerLaunchFactSchema,
  );
  return launch?.operation.protocol === 'controller_provider_v1';
};

/** Offline capture reads saved trial evidence; this entry cannot launch an agent. */
export const collectControllerCapture = async (
  config: ExecutionControllerConfig,
  subject: CaptureSubject,
  signal: AbortSignal,
) => {
  const root = controllerAttemptDirectory(config, subject.scope);
  const previous = await readRetainedCapture(config, subject.scope, root);
  if (previous) {
    return previous;
  }
  return (await launchIsProvider(root))
    ? collectProviderCapture(config, subject, { root, signal })
    : collectComputeCapture(config, subject, { root, signal });
};
