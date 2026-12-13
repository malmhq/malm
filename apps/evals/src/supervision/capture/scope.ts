import { basename, join, resolve } from 'node:path';
import { controllerRuntimeGroupId } from '@malm/eval-contracts';
import { trialCollectionSchema, CaptureError } from './capture.schema.ts';
import type { TrialCollection } from './capture.schema.ts';

export const invalid = () => new CaptureError('TRIAL_CHECKPOINT_SCOPE_INVALID');

type Request = TrialCollection;
type Group = NonNullable<TrialCollection['runtime_group']>;

/** The validated invocation and the runtime group it belongs to, if any. */
export type CaptureScope = {
  request: Request;
  identity: Request['identity'];
  group: Group | undefined;
  groupTrial: Request['selected_trials'][number] | undefined;
};

const controllerRuntimeDirectory = (request: TrialCollection, group: Group | undefined) =>
  join(
    request.controller_directory,
    ...(group
      ? ['groups', request.identity.execution_id, controllerRuntimeGroupId(group)]
      : [
          'runs',
          request.identity.execution_id,
          request.identity.trial_id,
          String(request.identity.attempt),
        ]),
    'runtime',
    'run',
  );

const expectedSpool = (request: Request) =>
  join(
    request.controller_directory,
    'runs',
    request.identity.execution_id,
    request.identity.trial_id,
    String(request.identity.attempt),
    'capture',
    'sealed',
  );

const foreignControllerDirectory = (request: Request) =>
  resolve(request.controller_directory) !== request.controller_directory ||
  // The Compose controller's state directory is named `controller`.
  (basename(request.controller_directory) !== 'controller' &&
    basename(request.controller_directory) !== request.identity.controller_id);

const outsideGroup = (group: Group, identity: Request['identity']) =>
  !group.some(
    (scope) =>
      scope.org_id === identity.org_id &&
      scope.execution_id === identity.execution_id &&
      scope.request_id === identity.request_id &&
      scope.controller_id === identity.controller_id &&
      scope.trial_id === identity.trial_id &&
      scope.attempt === identity.attempt,
  );

const unsafeSpool = (request: Request) =>
  resolve(request.spool_directory) !== request.spool_directory ||
  request.spool_directory.startsWith(`${request.directory}/`) ||
  request.spool_directory === request.directory;

const duplicateTrials = (request: Request) =>
  new Set(request.selected_trials.map((trial) => trial.trial_id)).size !==
  request.selected_trials.length;

const misplaced = (request: Request, group: Group | undefined) => {
  const spool = expectedSpool(request);
  return (
    foreignControllerDirectory(request) ||
    request.directory !== controllerRuntimeDirectory(request, group) ||
    Boolean(spool && request.spool_directory !== spool)
  );
};

/** Parses the invocation and refuses any path or member outside the owned attempt. */
export const captureScope = (input: Request): CaptureScope => {
  const request = trialCollectionSchema.parse(input);
  const group = request.runtime_group;
  if (
    misplaced(request, group) ||
    (group && outsideGroup(group, request.identity)) ||
    unsafeSpool(request) ||
    duplicateTrials(request)
  ) {
    throw invalid();
  }
  return {
    request,
    identity: request.identity,
    group,
    groupTrial: group ? request.selected_trials[0] : undefined,
  };
};
