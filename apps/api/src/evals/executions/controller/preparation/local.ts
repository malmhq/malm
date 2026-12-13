import { join } from 'node:path';
import { parseJson } from '@malm/contracts';
import {
  controllerFailureCauseSchema,
  controllerPreparationInvocationSchema,
  preparedEvalCandidateSchema,
} from '@malm/eval-contracts';
import {
  commitLocalControllerPreparation,
  failControllerPreparation,
} from '../actions/preparation.ts';
import { controlStrippedText } from '../diagnostics.ts';
import { runBoundedChild } from '../runtime/child.ts';
import { saveControllerFact } from '../state.ts';
import type { PreparationContext } from './context.ts';
import { localPreparationReplySchema } from './local.schema.ts';
import { reportPreparationFailure, userRefusals } from './refusals.ts';

/** A controller-local preparation's exit and, when it succeeded, the candidate it recorded. */
export type LocalPreparation = {
  code: number | null;
  stdout: string;
  stderr: string;
  candidate: ReturnType<typeof preparedEvalCandidateSchema.parse> | undefined;
};

/**
 * Run preparation in this controller's own container. It has the Docker socket,
 * so the sealed entry installs the candidate and checks it there; the request is
 * the same one a builder pod would receive.
 */
export const runLocalPreparation = (
  context: PreparationContext,
): Promise<{ code: number | null; stdout: string; stderr: string }> => {
  const { runtime, unit, directory, request, signal } = context;
  const invocation = controllerPreparationInvocationSchema.parse({
    operation: 'prepare',
    request,
  });
  return runBoundedChild(
    runtime,
    { unit, directory, entry: 'controller-prepare.js', local: true, invocation },
    signal,
  );
};

/** Stage the local result and, only on a clean exit, the candidate it recorded. */
export const launchLocalPreparation = async (
  context: PreparationContext,
  setupEnvironment: Record<string, string> | undefined,
) => {
  if (setupEnvironment && Object.keys(setupEnvironment).length) {
    context.request = { ...context.request, environment: setupEnvironment };
  }
  const result = await runLocalPreparation(context);
  context.local = { ...result, candidate: undefined };
  await saveControllerFact(join(context.directory, 'prepare-exit.json'), { code: result.code });
  if (result.code === 0) {
    context.local.candidate = preparedEvalCandidateSchema.parse(parseJson(result.stdout));
  }
};

const lastJsonLine = (stderr: string) => {
  const last = stderr.trim().split('\n').at(-1);
  if (!last) {
    return undefined;
  }
  try {
    return parseJson(last);
  } catch {
    return undefined;
  }
};

/** The stable refusal a local child writes as its last stderr line. */
const localRefusal = (stderr: string) => {
  const reply = localPreparationReplySchema.safeParse(lastJsonLine(stderr));
  return reply.success ? reply.data : undefined;
};

const genericPreparationFailure = 'Preparation failed before any trial could start.';

/** A refusal keeps its own user-facing text only when Malm has a next step for its code. */
const refusalMessage = (refusal: ReturnType<typeof localRefusal>, code: string) => {
  const next = userRefusals[code];
  if (!next || !refusal?.message) {
    return genericPreparationFailure;
  }
  return controlStrippedText(refusal.message).slice(0, 512) || genericPreparationFailure;
};

/** The cause of a local preparation that did not commit a candidate. */
const localFailureCause = (input: { code: number | null; stderr: string }) => {
  const refusal = localRefusal(input.stderr);
  const code = refusal?.error ?? 'PREPARATION_FAILED';
  return {
    code,
    reason: refusal?.message ?? 'Local preparation did not complete.',
    cause: controllerFailureCauseSchema.parse({
      code,
      message: refusalMessage(refusal, code),
      next:
        userRefusals[code] ??
        'Retry the execution. If it fails again, ask the server operator to read the controller diagnostics for this execution.',
    }),
  };
};

const commitLocal = async (
  context: PreparationContext,
  candidate: NonNullable<LocalPreparation['candidate']>,
) => {
  const scope = context.action.scope;
  const committed = await commitLocalControllerPreparation(context.pool, scope, candidate);
  if (committed === 'cancelled') {
    return;
  }
  console.log(
    JSON.stringify({
      event: 'controller_preparation_finished',
      execution_id: scope.execution_id,
      image: candidate.runtime.image,
    }),
  );
};

const failLocal = async (
  context: PreparationContext,
  input: { code: number | null; stderr: string },
) => {
  const scope = context.action.scope;
  const failure = localFailureCause(input);
  const status = await failControllerPreparation(context.pool, scope, { cause: failure.cause });
  if (status !== 'failed') {
    return;
  }
  await reportPreparationFailure(context.config, scope, {
    code: failure.code,
    reason: failure.reason,
    exitCode: input.code,
    stderr: input.stderr,
  });
};

/**
 * A local preparation launches no sandbox: it commits its candidate, or closes
 * with a cause. There is never a pod stop proof to record or recover.
 */
export const finishLocalPreparation = async (context: PreparationContext) => {
  const local = context.local;
  if (local?.code === 0 && local.candidate) {
    await commitLocal(context, local.candidate);
    return;
  }
  await failLocal(context, { code: local?.code ?? null, stderr: local?.stderr ?? '' });
};
