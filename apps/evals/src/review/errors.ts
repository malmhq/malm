import { codedFailure } from '../coded-failure.ts';

const failure = (
  code: string,
  message: string,
  hint = 'Preserve the saved review records, then repeat the review with the reported selection corrected.',
) => codedFailure('execution', { code: `EVAL_${code}`, message, hint });

export const reviewErrors = {
  /** `cause` is why the task left no snapshot, as its saved review state records it. */
  assignedNeedsSealedSnapshot: (cause?: string | null) =>
    failure(
      'ASSIGNED_NEEDS_SEALED_SNAPSHOT',
      'Assigned reviews require a verified sealed task snapshot and frozen checks.' +
        (cause ? ` ${cause}` : ''),
    ),
  assignedFrozenChecksChanged: () =>
    failure(
      'ASSIGNED_FROZEN_CHECKS_CHANGED',
      'Frozen checks changed or belong to different task inputs.',
    ),
  assignedSnapshotOtherInputs: () =>
    failure(
      'ASSIGNED_SNAPSHOT_OTHER_INPUTS',
      'The assigned review snapshot belongs to different task inputs.',
    ),
  assignedNeedsSnapshotNamespace: () =>
    failure(
      'ASSIGNED_NEEDS_SNAPSHOT_NAMESPACE',
      'Assigned reviews require the saved trial snapshot namespace.',
    ),
  assignedNeedsExactTrials: () =>
    failure(
      'ASSIGNED_NEEDS_EXACT_TRIALS',
      'Assigned reviews require exact saved trials and a supported reviewer.',
    ),
  assignedNeedsNativeExecution: () =>
    failure('ASSIGNED_NEEDS_NATIVE_EXECUTION', 'Assigned reviews require a native task execution.'),
  noUnresolvedReviews: () =>
    failure('NO_UNRESOLVED_REVIEWS', 'The selected trial has no unresolved independent reviews.'),
  admissionCancelled: () => failure('ADMISSION_CANCELLED', 'The model admission was cancelled.'),
  expectationHoldsCredentials: () =>
    failure(
      'EXPECTATION_HOLDS_CREDENTIALS',
      'The saved expectation contains credential material. Select an expectation that can be safely supplied to the reviewer.',
    ),
  savedExpectationHoldsCredentials: () =>
    failure(
      'SAVED_EXPECTATION_HOLDS_CREDENTIALS',
      'The saved expectation contains credential material.',
    ),
  reviewAttemptNotPersisted: () =>
    failure(
      'REVIEW_ATTEMPT_NOT_PERSISTED',
      'A review attempt could not be persisted. Preserve the review directories and correct storage access before retrying; completed sibling records remain available.',
    ),
  reviewerCredentialUnavailable: () =>
    failure('REVIEWER_CREDENTIAL_UNAVAILABLE', 'The selected reviewer credential is unavailable.'),
};
