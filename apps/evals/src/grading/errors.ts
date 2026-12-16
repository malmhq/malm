import { codedFailure } from '../coded-failure.ts';

const failure = (
  code: string,
  message: string,
  hint = 'Preserve the saved records, then repeat grading with a matching execution, trial and frozen checks.',
) => codedFailure('execution', { code: `EVAL_${code}`, message, hint });

export const gradingErrors = {
  trialStillActive: () =>
    failure(
      'TRIAL_STILL_ACTIVE',
      'This trial is still active. Wait until it finishes before saving a grading revision.',
    ),
  frozenSourcePathUnsafe: () =>
    failure('FROZEN_SOURCE_PATH_UNSAFE', 'A frozen source has an unsafe original path.'),
  checkEvidenceChanged: () =>
    failure(
      'CHECK_EVIDENCE_CHANGED',
      'The original check evidence changed after capture or lacks its captured digest.',
    ),
  frozenChecksWrongExecution: () =>
    failure('FROZEN_CHECKS_WRONG_EXECUTION', 'Frozen checks must use this exact task execution.'),
  savedScenarioMissing: () => failure('SAVED_SCENARIO_MISSING', 'The saved scenario is missing.'),
  frozenEvidenceOtherTrial: () =>
    failure('FROZEN_EVIDENCE_OTHER_TRIAL', 'Frozen check evidence belongs to another trial.'),
  frozenChecksChanged: () => failure('FROZEN_CHECKS_CHANGED', 'Frozen checks changed.'),
  frozenChecksOtherInputs: () =>
    failure('FROZEN_CHECKS_OTHER_INPUTS', 'Frozen checks belong to different task inputs.'),
  frozenManifestOtherTrial: () =>
    failure('FROZEN_MANIFEST_OTHER_TRIAL', 'The frozen manifest belongs to another trial.'),
  gradeExceedsHostedLimit: () =>
    failure('GRADE_EXCEEDS_HOSTED_LIMIT', 'Assigned grade exceeds the hosted metadata limit.'),
  independentPolicyMissing: () =>
    failure(
      'INDEPENDENT_POLICY_MISSING',
      'Independent grading requires the saved independent policy and scenario.',
    ),
  selectedReviewOtherInputs: () =>
    failure(
      'SELECTED_REVIEW_OTHER_INPUTS',
      'The selected review belongs to different task inputs.',
    ),
  evidenceManifestOtherTrial: () =>
    failure('EVIDENCE_MANIFEST_OTHER_TRIAL', 'The evidence manifest belongs to another trial.'),
  reviewProviderAmbiguous: () =>
    failure(
      'REVIEW_PROVIDER_AMBIGUOUS',
      'Multiple authentication bindings match this review provider. Select an unambiguous evaluation configuration.',
    ),
  reviewerAgentRequired: () =>
    failure(
      'REVIEWER_AGENT_REQUIRED',
      'Select --coding-agent codex, claude or opencode with configured authentication. A model override does not require adding it to the task matrix.',
      'Repeat the command with --coding-agent set to codex, claude or opencode and its authentication configured.',
    ),
  opencodeOverrideProvider: () =>
    failure(
      'OPENCODE_OVERRIDE_PROVIDER',
      'An OpenCode review override must use the configured credential provider.',
    ),
  trialSelectedTwice: () =>
    failure(
      'TRIAL_SELECTED_TWICE',
      'Select each saved trial only once.',
      'Remove the repeated trial from the selection, then repeat the command.',
    ),
  executionNotFinalized: () =>
    failure(
      'EXECUTION_NOT_FINALIZED',
      'Wait until the saved execution has finalized before reviewing its evidence.',
    ),
  noExpectationsMatch: () =>
    failure('NO_EXPECTATIONS_MATCH', 'No saved review expectations match this selection.'),
  manifestChangedAfterSnapshot: () =>
    failure(
      'MANIFEST_CHANGED_AFTER_SNAPSHOT',
      'The evidence manifest changed after snapshot publication.',
    ),
  evidenceChangedAfterSnapshot: () =>
    failure('EVIDENCE_CHANGED_AFTER_SNAPSHOT', 'Evidence changed after snapshot publication.'),
  lineCitationNeedsText: () =>
    failure(
      'LINE_CITATION_NEEDS_TEXT',
      'Line citations require a textual source.',
      'Cite this source by JSON pointer or whole source, or cite a textual source by line.',
    ),
  jsonPointerInvalid: () =>
    failure('JSON_POINTER_INVALID', 'The citation is not a valid JSON pointer for this source.'),
  jsonLocationMissing: () =>
    failure('JSON_LOCATION_MISSING', 'The cited JSON location does not exist.'),
  citedSourceUnknown: () =>
    failure('CITED_SOURCE_UNKNOWN', 'The reviewer cited an unknown or unavailable source.'),
  expectationIdDiffers: () =>
    failure('EXPECTATION_ID_DIFFERS', 'The reviewer returned a different expectation ID.'),
  callSequenceReferenceInvalid: () =>
    failure('CALL_SEQUENCE_REFERENCE_INVALID', 'Invalid call sequence reference.'),
  savedTrialNotRecorded: (trialId: string) =>
    failure(
      'SAVED_TRIAL_NOT_RECORDED',
      `Trial ${trialId} is not recorded in this execution. Select a trial from the saved results before regrading.`,
    ),
  trialNotInExecution: (trialId: string) =>
    failure('TRIAL_NOT_IN_EXECUTION', `Trial ${trialId} is not recorded in this execution.`),
  trialActiveOrOtherExecution: (trialId: string) =>
    failure(
      'TRIAL_ACTIVE_OR_OTHER_EXECUTION',
      `Trial ${trialId} is active or belongs to another execution.`,
    ),
  savedScenarioMissingForTrial: (trialId: string) =>
    failure('SAVED_SCENARIO_MISSING_FOR_TRIAL', `The saved scenario for ${trialId} is missing.`),
  savedTaskAgentMissing: (trialId: string) =>
    failure('SAVED_TASK_AGENT_MISSING', `The saved task agent for ${trialId} is missing.`),
  citedLineMissing: (sourceId: string, line: string, lineCount: string) =>
    failure(
      'CITED_LINE_MISSING',
      `The cited line does not exist (${sourceId} line ${line}; that source has ${lineCount} ${lineCount === '1' ? 'line' : 'lines'}).`,
      'Cite a line that exists in the source, then submit the reviewer output again.',
    ),
  assignedDirectoryNotAbsolute: () =>
    failure(
      'ASSIGNED_DIRECTORY_NOT_ABSOLUTE',
      'Assigned grading requires an absolute saved execution directory.',
      'Assign the absolute path of the saved execution directory, then retry.',
    ),
  assignedExecutionSnapshotInexact: () =>
    failure(
      'ASSIGNED_EXECUTION_SNAPSHOT_INEXACT',
      'Assigned grading requires the exact finalized execution snapshot.',
      'Preserve the saved execution and assign grading against its finalized snapshot, then retry.',
    ),
  assignedTrialSnapshotInexact: () =>
    failure(
      'ASSIGNED_TRIAL_SNAPSHOT_INEXACT',
      'Assigned grading requires the exact terminal trial attempt snapshot.',
      'Preserve the saved trial and assign grading against its terminal attempt snapshot, then retry.',
    ),
  trialAppearsTwice: (trialId: string) =>
    failure(
      'TRIAL_APPEARS_TWICE',
      `Trial ${trialId} appears twice. Select one grade per trial before summarizing results.`,
    ),
};
