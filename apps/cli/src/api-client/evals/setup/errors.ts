import { isErrorCode } from '../../../error-codes.ts';
import { CliError } from '../../../errors.ts';
import { ApiHttpError, unsupportedCliVersion } from '../../client.ts';
import { accountArguments, accountCommand } from '../../account.ts';
import { shellArgument } from '../../../presentation.ts';

type SetupConflictRecovery = {
  /** The account the conflicting setup ran with; the printed commands reach the same server. */
  account: Parameters<typeof accountCommand>[0];
  evaluationId?: string;
  firstCreate?: boolean;
  evaluationDeleted?: boolean;
  /** Set when the server rewrote the definition without a new revision: the lock entry is stale. */
  staleLock?: { fix: string };
};

const conflictHint = (recovery: SetupConflictRecovery) => {
  const malm = accountCommand(recovery.account);
  if (recovery.staleLock) {
    return `${recovery.staleLock.fix} Then commit the new .malm/eval.lock.json if your repository tracks it.`;
  }
  if (recovery.firstCreate) {
    return 'Repeat setup with the evaluation that matches this configuration.';
  }
  if (recovery.evaluationDeleted) {
    return `Remove the .malm/eval.lock.json entry for this configuration, then run ${malm} eval setup without --evaluation to create a new evaluation.`;
  }
  const id = recovery.evaluationId ?? '<id>';
  return `Read the newer cloud definition with ${malm} eval show --evaluation ${id} before removing the .malm/eval.lock.json entry, then run ${malm} eval setup --evaluation ${id} to update the existing evaluation.`;
};

/**
 * The cloud revision or stored definition no longer agrees with the local
 * receipt or lock entry. `firstCreate: true` marks a first create, where no
 * lock entry exists yet and only the evaluation selected with `--evaluation`
 * is wrong. `evaluationDeleted: true` marks a lock entry whose evaluation the
 * server no longer returns.
 */
export const setupConflict = (message: string, recovery: SetupConflictRecovery) => {
  // A revision conflict means someone else changed the cloud definition. The
  // next action must read it before the lock entry goes away, or a retry of the
  // same command loops on the same conflict.
  const nextArgv =
    !recovery.firstCreate && !recovery.evaluationDeleted && recovery.evaluationId
      ? [
          'malm',
          ...accountArguments(recovery.account),
          'eval',
          'show',
          '--evaluation',
          recovery.evaluationId,
        ]
      : null;
  return new CliError({
    code: 'SETUP_CONFLICT',
    message,
    hint: conflictHint(recovery),
    ...(nextArgv ? { details: { next_action: { argv: nextArgv, cwd: process.cwd() } } } : {}),
  });
};

type SetupFailureContext = {
  stage: string;
  config: string;
  pending?: string;
  /** `malm` with the server flags of this setup. */
  malm: string;
  argv: string[];
  input?: string;
  index?: number;
};

const lostResponseHint = (malm: string) =>
  `If creation lost its response, locate the existing definition with ${malm} eval list and add --evaluation <id>.`;

// A resume that cannot match the receipt repeats SETUP_SCOPE_INVALID; the way
// out is deleting the local receipt, which discards the unfinished request.
const isMismatched = (cause: CliError | null, pending: string | undefined) =>
  isErrorCode(cause?.code, 'SETUP_SCOPE_INVALID') && pending !== undefined;

/** The hint a recognised setup failure carries, or undefined when the failure has none. */
const knownFailureHint = (cause: CliError, { pending, malm }: SetupFailureContext) => {
  if (isErrorCode(cause.code, 'SETUP_SCOPE_INVALID') && pending !== undefined) {
    return `${cause.hint}. To discard the unfinished request instead, delete the retained setup receipt at ${pending}, then repeat setup without --resume. ${lostResponseHint(malm)}`;
  }
  if (isErrorCode(cause.code, 'SETUP_CONFLICT')) {
    // Resuming a retained receipt repeats the same conflict; a conflict must also
    // name the receipt so the user can clear it before the conflict-free retry.
    return pending
      ? `${cause.hint} Delete the retained setup receipt at ${pending} before repeating setup.`
      : cause.hint;
  }
  // A held guard is a local prerequisite: resuming before it clears repeats the
  // same error, so its "delete the guard" hint must reach the user unchanged.
  return isErrorCode(cause.code, 'SETUP_LOCKED') ? cause.hint : undefined;
};

const failureHint = (cause: CliError | null, context: SetupFailureContext, next: string[]) => {
  const known = cause ? knownFailureHint(cause, context) : undefined;
  if (known) {
    return known;
  }
  if (context.pending) {
    // The server says what to check first; resuming alone would fail again.
    const fix = cause?.code === 'OBJECT_STORE_UNAVAILABLE' ? `${cause.hint} ` : '';
    return `${fix}Resume the original setup: ${next.map(shellArgument).join(' ')}. ${lostResponseHint(context.malm)}`;
  }
  return cause?.hint ?? 'Correct the local prerequisite or account access, then repeat setup.';
};

const authenticateNextAction = (cause: CliError | null, stage: string) => {
  if (stage === 'authenticate' && cause?.details?.['next_action']) {
    return cause.details['next_action'];
  }
  return undefined;
};

const conflictNextAction = (cause: CliError | null) =>
  isErrorCode(cause?.code, 'SETUP_CONFLICT') ? cause?.details?.['next_action'] : undefined;

const failureNextAction = (
  cause: CliError | null,
  context: SetupFailureContext,
  next: string[],
) => {
  const keepsArgv =
    isErrorCode(cause?.code, 'SETUP_CONFLICT') || isMismatched(cause, context.pending);
  return (
    authenticateNextAction(cause, context.stage) ??
    conflictNextAction(cause) ?? { argv: keepsArgv ? context.argv : next, cwd: process.cwd() }
  );
};

const inputDetails = (context: SetupFailureContext) =>
  context.input === undefined
    ? {}
    : { input_path: context.input, input_index: context.index ?? null };

const submissionOutcome = (rejected: boolean, pending: string | undefined) => {
  if (rejected) {
    return 'rejected';
  }
  return pending ? 'uncertain' : 'not_submitted';
};

const failureDetails = (
  cause: CliError | null,
  context: SetupFailureContext,
  outcome: { rejected: boolean; next: string[] },
) => ({
  ...cause?.details,
  stage: context.stage,
  config_path: context.config,
  ...inputDetails(context),
  outcome: submissionOutcome(outcome.rejected, context.pending),
  ...(context.pending ? { receipt_path: context.pending } : {}),
  next_action: failureNextAction(cause, context, outcome.next),
});

const isRejected = (api: ApiHttpError | null) =>
  api !== null && api.status >= 400 && api.status < 500 && api.status !== 408;

const failureCode = (api: ApiHttpError | null) =>
  isRejected(api) ? 'SETUP_REJECTED' : 'SETUP_INCOMPLETE';

const failureDefinition = (
  api: ApiHttpError | null,
  cause: CliError | null,
  context: SetupFailureContext,
) => {
  const next = context.pending ? [...context.argv, '--resume'] : context.argv;
  return {
    message: cause?.message ?? 'Setup did not finish; the cause is not yet known.',
    hint: failureHint(cause, context, next),
    retryable: cause?.retryable ?? false,
    details: {
      ...failureDetails(cause, context, { rejected: isRejected(api), next }),
      ...(api ? { cause_code: api.code, status: api.status } : {}),
    },
  };
};

export const setupFailure = (error: unknown, context: SetupFailureContext) => {
  if (unsupportedCliVersion(error)) {
    return error;
  }
  const api = error instanceof ApiHttpError ? error : null;
  const cause = error instanceof CliError ? error : null;
  const definition = failureDefinition(api, cause, context);
  if (cause && !api) {
    return new CliError({ ...definition, code: cause.code }, 'external');
  }
  return new CliError({ ...definition, code: failureCode(api) });
};
