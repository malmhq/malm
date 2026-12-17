import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { z } from 'zod';
import { InvariantError, parseJson } from '@malm/contracts';
import {
  controllerCaptureInvocationSchema,
  controllerCaptureResultSchema,
} from '@malm/eval-contracts';
import { controllerLaunchFactSchema, controllerRequestedFactSchema } from '../config.schema.ts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { readControllerFact, optionalControllerFact, saveControllerFact } from '../state.ts';
import { controllerRuntimeLocation } from '../runtime/paths.ts';
import { runBoundedChild } from '../runtime/child.ts';
import { readDeliveredSecrets } from '../runtime/provider-runtime.ts';
import { readCaptureOutcome } from './outcome.ts';
import { readControllerCaptureWork } from './work.ts';
import { controllerRuntimeExitSchema } from './capture.schema.ts';
import {
  captureIdentity,
  outcomeConfirmed,
  readCaptureSecrets,
  recordCaptureIntent,
  scopeHash,
} from './collect.shared.ts';
import type { CaptureSubject } from './collect.shared.ts';

type CaptureOutcome = Awaited<ReturnType<typeof readCaptureOutcome>>;
type RuntimeLocation = ReturnType<typeof controllerRuntimeLocation>;

type ProviderCaptureContext = {
  outcome: CaptureOutcome;
  runtime: RuntimeLocation;
  root: string;
  signal: AbortSignal;
};

type ProviderLaunchFact = z.infer<typeof controllerLaunchFactSchema>;
type ProviderRequestedFact = z.infer<typeof controllerRequestedFactSchema>;

const savedScopeMatches = (scope: CaptureSubject['scope'], saved: CaptureSubject['scope']) =>
  scopeHash(saved) === scopeHash(scope);

const attemptsShareOneScope = (
  scope: CaptureSubject['scope'],
  saved: (CaptureSubject['scope'] | undefined)[],
) => saved.every((entry) => !entry || savedScopeMatches(scope, entry));

const savedExecutionMatches = (
  config: ExecutionControllerConfig,
  requested: ProviderRequestedFact,
  runtime: RuntimeLocation,
) =>
  requested.artifact_sha256 === config.CONTROLLER_RUNTIME_SHA256 &&
  requested.unit === runtime.unit &&
  requested.runtime_directory === runtime.directory;

const providerOutcomeMatches = (
  config: ExecutionControllerConfig,
  scope: CaptureSubject['scope'],
  {
    launch,
    outcome,
    requested,
    runtime,
    exited,
  }: {
    launch: ProviderLaunchFact;
    outcome: CaptureOutcome;
    requested: ProviderRequestedFact;
    runtime: RuntimeLocation;
    exited: z.infer<typeof controllerRuntimeExitSchema> | null;
  },
) =>
  attemptsShareOneScope(scope, [launch.scope, outcome.scope, requested.scope, exited?.scope]) &&
  savedExecutionMatches(config, requested, runtime) &&
  outcomeConfirmed(outcome, exited) &&
  outcome.directory === join(runtime.directory, 'run');

/** The provider run's acknowledged outcome, with no compute placement or cluster identity. */
const readProviderOutcome = async (
  config: ExecutionControllerConfig,
  subject: CaptureSubject,
  root: string,
): Promise<Omit<ProviderCaptureContext, 'root' | 'signal'>> => {
  const { scope } = subject;
  const outcome = await readCaptureOutcome(config, subject.pool, scope);
  const launch = await readControllerFact(
    join(root, 'launch-intent.json'),
    controllerLaunchFactSchema,
  );
  const requested = await readControllerFact(
    join(root, 'runtime-requested.json'),
    controllerRequestedFactSchema,
  );
  const exited = await optionalControllerFact(
    join(root, 'runtime-exit.json'),
    controllerRuntimeExitSchema,
  );
  const runtime = controllerRuntimeLocation(config.CONTROLLER_STATE_DIRECTORY, scope);
  if (!providerOutcomeMatches(config, scope, { launch, outcome, requested, runtime, exited })) {
    throw new InvariantError(
      'Provider capture requires the original acknowledged runtime outcome.',
    );
  }
  return { outcome, runtime };
};

/** Seal the evidence that already sits on the controller's disk; nothing is downloaded. */
const sealProviderCapture = async (
  config: ExecutionControllerConfig,
  subject: CaptureSubject,
  { outcome, runtime, root, signal }: ProviderCaptureContext,
) => {
  const { scope } = subject;
  const work = await readControllerCaptureWork(subject.pool, scope);
  const { identity } = await captureIdentity(config, subject, outcome.result.status);
  const redaction = await readCaptureSecrets(config, root, undefined);
  // The key a delivered sandbox received is redacted like a trial secret, so evidence can be checked.
  const delivered = await readDeliveredSecrets(root);
  const secrets = [...redaction.secrets, ...delivered.secrets];
  const ephemeralSecrets = [...redaction.ephemeralSecrets, ...delivered.ephemeral];
  const invocation = controllerCaptureInvocationSchema.parse({
    protocol: 'controller_capture_v1',
    collection: {
      directory: outcome.directory,
      controller_directory: config.CONTROLLER_STATE_DIRECTORY,
      spool_directory: join(root, 'capture', 'sealed'),
      identity,
      selected_trials: [work.selected],
      secrets,
      ephemeral_secrets: ephemeralSecrets,
    },
  });
  // The collector requires the spool's parent to exist and be private.
  await mkdir(join(root, 'capture'), { mode: 0o700, recursive: true });
  const unit = 'malm-capture-' + scopeHash(scope).slice(0, 32);
  // The collector publishes its spool into this directory but does not create it.
  await mkdir(join(root, 'capture'), { recursive: true, mode: 0o700 });
  await recordCaptureIntent(config, { scope, unit, root }, invocation);
  const child = await runBoundedChild(
    config,
    {
      unit,
      directory: join(runtime.directory, 'run'),
      entry: 'trial-capture.js',
      local: true,
      invocation,
    },
    signal,
  );
  if (child.code !== 0) {
    // The stored failure keeps only the first line, so the child's reason leads.
    const reason = child.stderr.trim().split('\n').at(-1) ?? '';
    throw new InvariantError(
      `Provider capture failed (exit ${String(child.code)}): ${reason.slice(0, 250)}\nRetain its source and workspace.\n${child.stderr.slice(-1500)}`,
    );
  }
  const captured = controllerCaptureResultSchema.parse(parseJson(child.stdout.trim()));
  if (captured.directory !== invocation.collection.spool_directory) {
    throw new InvariantError('Provider capture returned a different spool.');
  }
  await saveControllerFact(join(root, 'capture-collected.json'), {
    scope,
    artifact_sha256: config.CONTROLLER_RUNTIME_SHA256,
    result: captured,
  });
  return captured;
};

/**
 * A provider keeps its evidence on the controller's disk. The collector seals it in
 * place; there is no compute pod, workspace download or cluster identity to prove.
 */
export const collectProviderCapture = async (
  config: ExecutionControllerConfig,
  subject: CaptureSubject,
  { root, signal }: { root: string; signal: AbortSignal },
) => {
  const context = await readProviderOutcome(config, subject, root);
  return sealProviderCapture(config, subject, { ...context, root, signal });
};
