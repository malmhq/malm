import { parseJson, tryParseJson } from '@malm/contracts';
import type { ProviderPreparationSandbox } from '@malm/eval-contracts';
import {
  controllerPreparationInvocationSchema,
  preparedEvalCandidateSchema,
} from '@malm/eval-contracts';
import {
  commitLocalControllerPreparation,
  failControllerPreparation,
} from '../actions/preparation.ts';
import { controlStrippedText } from '../diagnostics.ts';
import { runBoundedChild } from '../runtime/child.ts';
import type { PreparationContext } from './context.ts';
import { providerPreparation } from './provider.ts';
import { localPreparationReplySchema } from './local.schema.ts';
import { preparationUserCause, reportPreparationFailure } from './refusals.ts';
import { controllerLogger } from '../../../../observability/logger.ts';

/** A controller-local preparation's exit and, when it succeeded, the candidate it recorded. */
export type LocalPreparation = {
  code: number | null;
  stdout: string;
  stderr: string;
  candidate: ReturnType<typeof preparedEvalCandidateSchema.parse> | undefined;
};

type LocalRequest = PreparationContext['request'];

/**
 * Run preparation in this controller's own container. On local Docker it has the
 * Docker socket, so the sealed entry installs the candidate and checks it there; on
 * a provider the entry drives a sandbox of that provider and calls no Docker. The request is
 * the same one a builder pod would receive, plus the setup secrets only a local
 * check may see.
 */
export const runLocalPreparation = (
  context: PreparationContext,
  request: LocalRequest,
  provider?: ProviderPreparationSandbox,
): Promise<{ code: number | null; stdout: string; stderr: string }> => {
  const { runtime, unit, directory, signal } = context;
  const invocation = controllerPreparationInvocationSchema.parse({
    operation: 'prepare',
    request,
    ...(provider ? { provider } : {}),
  });
  return runBoundedChild(
    runtime,
    { unit, directory, entry: 'controller-prepare.js', local: true, invocation },
    signal,
  );
};

const lastJsonLine = (stderr: string) => {
  const last = stderr.trim().split('\n').at(-1);
  if (!last) {
    return undefined;
  }
  return tryParseJson(last);
};

/** The stable refusal a local child writes as its last stderr line. */
const localRefusal = (stderr: string) => {
  const reply = localPreparationReplySchema.safeParse(lastJsonLine(stderr));
  return reply.success ? reply.data : undefined;
};

/**
 * Stage the local result and, only on a clean exit, the candidate it recorded.
 * The request with setup secrets is the child's alone; the durable intent keeps
 * the redacted one.
 */
export const launchLocalPreparation = async (
  context: PreparationContext,
  setupEnvironment: Record<string, string> | undefined,
) => {
  const request =
    setupEnvironment && Object.keys(setupEnvironment).length
      ? { ...context.request, environment: setupEnvironment }
      : context.request;
  const provider = await providerPreparation(context);
  let result;
  try {
    result = await runLocalPreparation(context, request, provider?.sandbox);
  } finally {
    await provider?.cleanup();
  }
  context.local = { ...result, candidate: undefined };
  if (result.code === 0) {
    context.local.candidate = preparedEvalCandidateSchema.parse(parseJson(result.stdout));
  }
};

const genericPreparationFailure = 'Preparation failed before any trial could start.';

/** The cause of a local preparation that did not commit a candidate. */
const localFailureCause = (input: { code: number | null; stderr: string; error?: unknown }) => {
  const refusal = localRefusal(input.stderr);
  const code = refusal?.error ?? 'PREPARATION_FAILED';
  const detail =
    refusal?.message ??
    (input.error instanceof Error ? controlStrippedText(input.error.message) : undefined);
  return {
    code,
    reason: detail ?? 'Local preparation did not complete.',
    cause: preparationUserCause(code, detail ?? genericPreparationFailure),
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
  controllerLogger.info({
    event: 'controller_preparation_finished',
    organization_id: scope.org_id,
    execution_id: scope.execution_id,
    image: candidate.runtime.image,
  });
};

const failLocal = async (
  context: PreparationContext,
  input: { code: number | null; stderr: string; error?: unknown },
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
    ...(input.error === undefined ? {} : { error: input.error }),
  });
};

/**
 * A local preparation launches no sandbox: it commits its candidate, or closes
 * with a cause. There is never a stop proof to record or recover.
 */
export const finishLocalPreparation = async (context: PreparationContext, error?: unknown) => {
  const local = context.local;
  if (local?.code === 0 && local.candidate) {
    await commitLocal(context, local.candidate);
    return;
  }
  await failLocal(context, { code: local?.code ?? null, stderr: local?.stderr ?? '', error });
};
