import { join } from 'node:path';
import { canonicalJson, toJsonValue } from '@malm/contracts';
import type { controllerCaptureInvocationSchema, ControllerScope } from '@malm/eval-contracts';
import type { Database } from '../../../../database/connection.ts';
import { readControllerCaptureWork } from './work.ts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { controllerCaptureRequestedSchema, runtimeExitConfirms } from './capture.schema.ts';
import { optionalControllerFact, saveControllerFact } from '../state.ts';
import { readControllerCaptureSecrets } from '../model.ts';
import type { readCaptureOutcome } from './outcome.ts';
import { controllerAttemptDirectory } from '../runtime.ts';

export type CaptureSubject = { pool: Database; scope: ControllerScope };
export type CaptureInvocation = ReturnType<typeof controllerCaptureInvocationSchema.parse>;

export const scopeHash = (scope: ControllerScope) => canonicalJson(toJsonValue(scope)).hash;

export const outcomeConfirmed = (
  outcome: Awaited<ReturnType<typeof readCaptureOutcome>>,
  exited: Parameters<typeof runtimeExitConfirms>[0],
) =>
  outcome.result.status === 'unknown' ||
  Boolean(outcome.member_completion_sha256) ||
  runtimeExitConfirms(exited, outcome.result.status);

export const captureIdentity = async (
  config: ExecutionControllerConfig,
  { pool, scope }: CaptureSubject,
  status: 'completed' | 'failed' | 'cancelled' | 'unknown',
) => {
  const work = await readControllerCaptureWork(pool, scope);
  return {
    work,
    identity: {
      ...scope,
      protocol: 'trial_capture_v1' as const,
      owner_epoch: scope.controller_epoch,
      schema_version: 1 as const,
      evaluation_id: work.evaluation_id,
      action_revision: work.work_request.action_revision,
      sequence: 1 as const,
      status,
      config_sha256: canonicalJson(toJsonValue(work.config)).hash,
      preparation_sha256: canonicalJson(toJsonValue(work.candidate)).hash,
      input_sha256: work.input_manifest.sha256,
      release_hash: config.CONTROLLER_RUNTIME_SHA256,
    },
  };
};

export const readCaptureSecrets = async (
  config: ExecutionControllerConfig,
  root: string,
  group: ControllerScope[] | undefined,
) => {
  const redactions = group
    ? await Promise.all(
        group.map((member) =>
          readControllerCaptureSecrets(config, controllerAttemptDirectory(config, member), member),
        ),
      )
    : [await readControllerCaptureSecrets(config, root)];
  const durable = new Set(redactions.flatMap((entry) => entry.durable));
  const secrets = [
    ...new Set(redactions.flatMap(({ grant, durable }) => (grant ? [grant, ...durable] : durable))),
  ];
  const ephemeralSecrets = [
    ...new Set(redactions.flatMap(({ grant }) => (grant && !durable.has(grant) ? [grant] : []))),
  ];
  return { secrets, ephemeralSecrets };
};

/** Returns the saved intent, or undefined when this call recorded it first. */
export const recordCaptureIntent = async (
  config: ExecutionControllerConfig,
  { scope, unit, root }: { scope: ControllerScope; unit: string; root: string },
  invocation: CaptureInvocation,
) => {
  const intent = controllerCaptureRequestedSchema.parse({
    scope,
    unit,
    artifact_sha256: config.CONTROLLER_RUNTIME_SHA256,
    fingerprint: canonicalJson(toJsonValue(invocation)).hash,
  });
  const existing = await optionalControllerFact(
    join(root, 'capture-requested.json'),
    controllerCaptureRequestedSchema,
  );
  if (
    existing &&
    canonicalJson(toJsonValue(existing)).hash !== canonicalJson(toJsonValue(intent)).hash
  ) {
    throw new Error('Capture request changed after its durable intent.');
  }
  if (!existing) {
    await saveControllerFact(join(root, 'capture-requested.json'), intent);
  }
  return existing;
};
