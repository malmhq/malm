import { codedFailure } from '../coded-failure.ts';

const failure = (
  code: string,
  message: string,
  hint = 'Preserve the saved execution records and correct the reported storage condition, then retry.',
) => codedFailure('execution', { code: `EVAL_${code}`, message, hint });

export const storageErrors = {
  lockRecoveryUnconfirmed: () =>
    failure(
      'LOCK_RECOVERY_UNCONFIRMED',
      'Recovery requires a retained execution lock with a confirmed stopped owner.',
    ),
  evaluationIdInvalid: () =>
    failure(
      'EVALUATION_ID_INVALID',
      'Evaluation ID must be one folder name without slashes or control characters. Correct evaluation_id in eval.json before accessing evaluation storage.',
    ),
  executionInputsImmutable: () =>
    failure(
      'EXECUTION_INPUTS_IMMUTABLE',
      'Execution inputs are immutable. Start a new execution for a different configuration, candidate or trial matrix.',
    ),
  executionIdentityMismatch: () =>
    failure(
      'EXECUTION_IDENTITY_MISMATCH',
      'Saved execution identity does not match its storage location.',
    ),
  preallocatedDirectoryNotVerified: () =>
    failure(
      'PREALLOCATED_DIRECTORY_NOT_VERIFIED',
      'Preallocated execution directory must be the verified private empty filesystem.',
    ),
  executionIdNotExact: () => failure('EXECUTION_ID_NOT_EXACT', 'Use an exact saved execution ID.'),
  preparationDirectoryNotPrivate: () =>
    failure(
      'PREPARATION_DIRECTORY_NOT_PRIVATE',
      'Scoped preparation requires a canonical private owned directory.',
    ),
  preparationOwnerMismatch: () =>
    failure(
      'PREPARATION_OWNER_MISMATCH',
      'Scoped preparation owner does not match this evaluation.',
    ),
  preparationOwnershipNotSealed: () =>
    failure('PREPARATION_OWNERSHIP_NOT_SEALED', 'Scoped preparation ownership is not sealed.'),
  preparationOwnershipChanged: () =>
    failure('PREPARATION_OWNERSHIP_CHANGED', 'Scoped preparation ownership changed.'),
  newerAttemptExists: () =>
    failure(
      'NEWER_ATTEMPT_EXISTS',
      'A newer attempt exists. Previous attempt records are immutable.',
    ),
  attemptNumberInvalid: () =>
    failure(
      'ATTEMPT_NUMBER_INVALID',
      'Trial attempt directory has an invalid number. Preserve it for diagnosis.',
    ),
  trialIdentityDiffersFromAttempt: () =>
    failure(
      'TRIAL_IDENTITY_DIFFERS_FROM_ATTEMPT',
      'Trial record identity differs from its attempt directory. Preserve it for diagnosis.',
    ),
  executionActive: (path: string) =>
    failure(
      'EXECUTION_ACTIVE',
      `This execution is already active. If its process was interrupted, verify it has stopped before removing ${path}.`,
    ),
  executionRecordInvalid: (path: string) =>
    failure(
      'EXECUTION_RECORD_INVALID',
      `Execution record ${path} is invalid JSON or does not match the current execution schema. Preserve the file for diagnosis; do not overwrite historical results by rerunning setup.`,
    ),
  executionIdAmbiguous: () =>
    failure('EXECUTION_ID_AMBIGUOUS', 'Execution ID matches multiple evaluations.'),
  executionNotFound: (executionId: string) =>
    failure('EXECUTION_NOT_FOUND', `Execution ${executionId} was not found.`),
  gradesUnreadable: (trialId: string) =>
    failure(
      'GRADES_UNREADABLE',
      `Cannot read grades for trial ${trialId}. Check permissions on its grades directory; do not delete the retained evidence.`,
    ),
};
