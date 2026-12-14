import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { ControllerScope } from '@malm/eval-contracts';
import {
  ControllerOperationError,
  describeControllerFailure,
  reportControllerError,
} from './diagnostics.ts';
import type { ExecutionControllerConfig } from './config.schema.ts';
import {
  controllerErrorObjectSchema,
  controllerLaunchFailureSchema,
} from './launch-failure.schema.ts';
import { optionalControllerFact, saveControllerFact } from './state.ts';
import { controllerAttemptDirectory } from './runtime.ts';

export const controllerLaunchFailurePath = (
  config: ExecutionControllerConfig,
  scope: ControllerScope,
) => join(controllerAttemptDirectory(config, scope), 'launch-failure.json');

export const readControllerLaunchFailure = (
  config: ExecutionControllerConfig,
  scope: ControllerScope,
) =>
  optionalControllerFact(controllerLaunchFailurePath(config, scope), controllerLaunchFailureSchema);

// The launch job reports one diagnostic; the generic job catch must not repeat it.
const recorded = new WeakSet<object>();

const recordedObject = (error: unknown) => controllerErrorObjectSchema.safeParse(error).data;

export const controllerLaunchFailureRecorded = (error: unknown) => {
  const value = recordedObject(error);
  return value !== undefined && recorded.has(value);
};

/**
 * Persist what ended a launch, then emit its one correlated diagnostic. A
 * controller restart reads the fact back when it proves the attempt unstarted,
 * so the cause survives the process that observed it. Reporting never blocks
 * the release: a failed write still leaves the diagnostic receipt.
 */
const persistLaunchFailure = async (
  config: ExecutionControllerConfig,
  member: ControllerScope,
  cause: ReturnType<typeof describeControllerFailure>,
) => {
  const root = controllerAttemptDirectory(config, member);
  await mkdir(root, { recursive: true, mode: 0o750 });
  if (await readControllerLaunchFailure(config, member)) {
    return root;
  }
  await saveControllerFact(
    controllerLaunchFailurePath(config, member),
    controllerLaunchFailureSchema.parse({
      protocol: 'controller_launch_failure_v1',
      scope: member,
      cause,
      observed_at: new Date().toISOString(),
    }),
  );
  return root;
};

const recordableFailure = (error: unknown): error is Error =>
  error instanceof Error && error.name !== 'AbortError' && !controllerLaunchFailureRecorded(error);

/** Record what ended a launch; a cancellation is not a launch failure. */
export const recordControllerLaunchFailure = async (
  config: ExecutionControllerConfig,
  scopes: ControllerScope[],
  failure: { error: unknown; secretValues?: readonly string[] },
) => {
  const { error, secretValues = [] } = failure;
  const scope = scopes[0];
  if (!scope || !recordableFailure(error)) {
    return;
  }
  recorded.add(error);
  const cause = describeControllerFailure(config, error, secretValues);
  const persisted = new Set<string>();
  for (const member of scopes) {
    try {
      persisted.add(await persistLaunchFailure(config, member, cause));
    } catch {
      // The diagnostic below still names the cause; release must not be blocked.
    }
  }
  // A cause that could not reach the primary attempt must not look like a lost
  // controller when recovery releases it without a fact.
  const recordedCause = persisted.has(controllerAttemptDirectory(config, scope))
    ? cause
    : {
        code: 'CONTROLLER_LAUNCH_CAUSE_UNRECORDED',
        message: `The launch failed (${cause.code}) and its cause could not be recorded: ${cause.message}`,
      };
  await reportControllerError(
    config,
    new ControllerOperationError(recordedCause.code, recordedCause.message, { cause: error }),
    { scope, event: 'controller_attempt_failed', secretValues },
  );
};
