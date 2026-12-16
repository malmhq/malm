import { codedFailure } from '../coded-failure.ts';

const failure = (
  code: string,
  message: string,
  hint = 'Preserve the saved trial evidence and correct the reported mismatch, then repeat the command.',
) => codedFailure('execution', { code: `EVAL_${code}`, message, hint });

export const evidenceErrors = {
  trialOtherExecution: () =>
    failure(
      'TRIAL_OTHER_EXECUTION',
      'The selected trial belongs to another execution. Read it using its recorded execution directory; evidence from different executions must not be combined.',
    ),
  trialIdentityMismatch: () =>
    failure(
      'TRIAL_IDENTITY_MISMATCH',
      'Trial identity does not match the saved execution configuration. Preserve the records and correct their association before grading.',
    ),
  evidenceSourceCountExceeded: () =>
    failure(
      'EVIDENCE_SOURCE_COUNT_EXCEEDED',
      'Evidence source count exceeds the supported snapshot budget; no partial snapshot was published.',
      'Review fewer trials or a smaller selection of evidence sources, then repeat the command.',
    ),
  originalTaskBudgetExceeded: () =>
    failure(
      'ORIGINAL_TASK_BUDGET_EXCEEDED',
      'The original task could not be packaged within the supported evidence budget.',
      'Reduce the size of the original task inputs, then repeat the command.',
    ),
  reviewTargetNotFinalized: () =>
    failure(
      'REVIEW_TARGET_NOT_FINALIZED',
      'Review evidence requires a recorded trial from a finalized execution.',
    ),
  originalScenarioMissing: () =>
    failure('ORIGINAL_SCENARIO_MISSING', 'The original saved scenario is missing.'),
  handoffNoNativeDirectory: () =>
    failure('HANDOFF_NO_NATIVE_DIRECTORY', 'The task evidence handoff has no native directory.'),
  handoffExecutionMismatch: () =>
    failure(
      'HANDOFF_EXECUTION_MISMATCH',
      'The task evidence handoff does not match the current execution.',
    ),
  cliRecorderEvidenceMissing: () =>
    failure(
      'CLI_RECORDER_EVIDENCE_MISSING',
      'CLI_RECORDER_EVIDENCE_MISSING: The completed trial has no readable CLI recorder evidence. The recorder is authoritative for a completed trial; preserve the trial evidence and repair the recorder setup before grading.',
    ),
};
