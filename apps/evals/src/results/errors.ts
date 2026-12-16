import { codedFailure } from '../coded-failure.ts';

const failure = (
  code: string,
  message: string,
  hint = 'Preserve the saved execution records and correct the reported input, then repeat the command.',
) => codedFailure('finalization', { code: `EVAL_${code}`, message, hint });

export const resultsErrors = {
  analystOutputOversized: () =>
    failure(
      'ANALYST_OUTPUT_OVERSIZED',
      'Analyst output exceeds 1 MiB.',
      'The analyst output failed validation; the saved evidence is intact. Rerun the analysis to get a corrected report.',
    ),
  traceIdentityMismatch: () =>
    failure('TRACE_IDENTITY_MISMATCH', 'A trace identity does not match its bundle manifest.'),
  resultSchemaUnsupported: () =>
    failure(
      'RESULT_SCHEMA_UNSUPPORTED',
      'Unsupported exported result schema. Preserve the source bundle.',
    ),
  sourceSelectedTwice: () =>
    failure('SOURCE_SELECTED_TWICE', 'The same source execution was selected twice.'),
  bundleRequired: () =>
    failure('BUNDLE_REQUIRED', 'Select at least one exported evaluation bundle.'),
  sourceArchiveMissing: () => failure('SOURCE_ARCHIVE_MISSING', 'Missing source archive.'),
  frozenArchiveOversized: () =>
    failure(
      'FROZEN_ARCHIVE_OVERSIZED',
      'Frozen archive exceeds 128 MiB. Select fewer explicit source executions.',
    ),
  analysisEvidenceOversized: () =>
    failure(
      'ANALYSIS_EVIDENCE_OVERSIZED',
      'Analysis evidence exceeds the 2 MiB index or 128 MiB archive limit. No source was silently omitted. Select a smaller explicit set of executions.',
    ),
  patternUnknownScope: () =>
    failure(
      'PATTERN_UNKNOWN_SCOPE',
      'A measurement pattern references an unknown execution or scenario.',
    ),
  findingUnknownMeasurement: () =>
    failure(
      'FINDING_UNKNOWN_MEASUREMENT',
      'A finding references an unknown measurement or pattern.',
    ),
  patternIdDuplicate: () => failure('PATTERN_ID_DUPLICATE', 'Duplicate measurement pattern ID.'),
  findingEvidenceOutOfScope: () =>
    failure(
      'FINDING_EVIDENCE_OUT_OF_SCOPE',
      'A finding references missing or out-of-scope evidence.',
    ),
  outcomeOnlySummary: () =>
    failure(
      'OUTCOME_ONLY_SUMMARY',
      'Outcome-only summaries are not insights; cite specific behavior.',
      'The analyst output failed validation; the saved evidence is intact. Rerun the analysis to get a corrected report.',
    ),
  supportNotInEvidence: () =>
    failure(
      'SUPPORT_NOT_IN_EVIDENCE',
      'The claimed support is not present in the cited evidence.',
      'The analyst output failed validation; the saved evidence is intact. Rerun the analysis to get a corrected report.',
    ),
  findingFactScopeWrong: () =>
    failure(
      'FINDING_FACT_SCOPE_WRONG',
      'A finding references a missing fact or the wrong numerical scope.',
    ),
  findingNotSpecific: () =>
    failure(
      'FINDING_NOT_SPECIFIC',
      'A finding must name a specific observed behavior, not summarize execution status.',
      'The analyst output failed validation; the saved evidence is intact. Rerun the analysis to get a corrected report.',
    ),
  findingUnknownTrial: () =>
    failure(
      'FINDING_UNKNOWN_TRIAL',
      'A finding references an unknown trial.',
      'The analyst output failed validation; the saved evidence is intact. Rerun the analysis to get a corrected report.',
    ),
  supportingTrialNeedsEvidence: () =>
    failure('SUPPORTING_TRIAL_NEEDS_EVIDENCE', 'Every supporting trial needs cited evidence.'),
  recommendationUnknownFinding: () =>
    failure('RECOMMENDATION_UNKNOWN_FINDING', 'A recommendation references an unknown finding.'),
  findingEvidenceMissing: () =>
    failure('FINDING_EVIDENCE_MISSING', 'A finding references missing evidence.'),
  trialMetadataInconsistent: () =>
    failure('TRIAL_METADATA_INCONSISTENT', 'Unavailable trial metadata is inconsistent.'),
  noRetainedEvidence: () =>
    failure('NO_RETAINED_EVIDENCE', 'No retained native evidence is available for analysis.'),
  gradeDiffersFromScenario: () =>
    failure('GRADE_DIFFERS_FROM_SCENARIO', 'Analysis grade differs from its original scenario.'),
  gradingRevisionNotSelected: () =>
    failure(
      'GRADING_REVISION_NOT_SELECTED',
      'Analysis did not select the acknowledged grading revision.',
    ),
  gradeVerdictNotReproduced: () =>
    failure(
      'GRADE_VERDICT_NOT_REPRODUCED',
      'Analysis grade does not reproduce the acknowledged grading verdict.',
    ),
  nativeRecordsOtherTrial: () =>
    failure(
      'NATIVE_RECORDS_OTHER_TRIAL',
      'Analysis native records belong to a different trial or attempt.',
    ),
  trialOutsideFrozenConfiguration: () =>
    failure(
      'TRIAL_OUTSIDE_FROZEN_CONFIGURATION',
      'Analysis trial is outside its frozen configuration.',
    ),
  documentHasNoTrial: () =>
    failure('DOCUMENT_HAS_NO_TRIAL', 'Document has no exact analysis trial.'),
  citationHasNoSource: () =>
    failure('CITATION_HAS_NO_SOURCE', 'Analysis citation has no immutable source attempt.'),
  evidenceExceedsTransport: () =>
    failure(
      'EVIDENCE_EXCEEDS_TRANSPORT',
      'Analysis evidence exceeds reviewer transport capacity. No files were silently dropped.',
    ),
  sourceAttemptDiffers: () =>
    failure(
      'SOURCE_ATTEMPT_DIFFERS',
      'Analysis source attempt differs from its frozen result entry.',
    ),
  sourceBytesDiffer: () =>
    failure('SOURCE_BYTES_DIFFER', 'Analysis source bytes differ from the acknowledged inventory.'),
  recoveryTraceOtherAttempt: () =>
    failure(
      'RECOVERY_TRACE_OTHER_ATTEMPT',
      'Analysis recovery trace belongs to a different attempt.',
    ),
  frozenSourceChanged: () => failure('FROZEN_SOURCE_CHANGED', 'Frozen evidence source changed.'),
  frozenManifestChanged: () =>
    failure('FROZEN_MANIFEST_CHANGED', 'Frozen evidence manifest changed.'),
  inventoryOtherSource: () =>
    failure('INVENTORY_OTHER_SOURCE', 'Analysis document inventory belongs to another source.'),
  frozenEvidenceOtherExecution: () =>
    failure(
      'FROZEN_EVIDENCE_OTHER_EXECUTION',
      'Analysis frozen review evidence belongs to another task execution.',
    ),
  traceDiffersFromSource: () =>
    failure('TRACE_DIFFERS_FROM_SOURCE', 'Analysis trace differs from its exact source attempt.'),
  analysisIdentityMismatch: () =>
    failure('ANALYSIS_IDENTITY_MISMATCH', 'Analysis record identity mismatch.'),
  artifactNeedsCompleteExecution: () =>
    failure(
      'ARTIFACT_NEEDS_COMPLETE_EXECUTION',
      'A result artifact requires one complete saved execution.',
    ),
  retainedTraceDiffers: () =>
    failure('RETAINED_TRACE_DIFFERS', 'Retained trace differs from the pinned report selection.'),
  htmlNeedsCompleteExecution: () =>
    failure(
      'HTML_NEEDS_COMPLETE_EXECUTION',
      'HTML generation requires one complete saved execution. Select its execution ID without a scenario filter.',
    ),
  noSavedExecution: () =>
    failure('NO_SAVED_EXECUTION', 'No saved execution is available for this report.'),
  reportEvidenceDiffersFrozen: () =>
    failure('REPORT_EVIDENCE_DIFFERS_FROZEN', 'Report evidence differs from the frozen execution.'),
  reportEvidenceDiffersTrial: () =>
    failure('REPORT_EVIDENCE_DIFFERS_TRIAL', 'Report evidence differs from its selected trial.'),
  reportNeedsCompleteSelection: () =>
    failure(
      'REPORT_NEEDS_COMPLETE_SELECTION',
      'The interactive report needs the complete trial selection.',
    ),
  pdfPlatformUnsupported: () =>
    failure(
      'PDF_PLATFORM_UNSUPPORTED',
      'PDF export does not support this operating system or CPU architecture.',
      'Run the PDF export on a supported operating system and CPU architecture.',
    ),
  executionOtherEvaluation: () =>
    failure(
      'EXECUTION_OTHER_EVALUATION',
      'A saved execution belongs to another evaluation. Preserve the records and correct the storage association before reading results.',
    ),
  selectedTrialNotFound: () =>
    failure('SELECTED_TRIAL_NOT_FOUND', 'Selected trial was not found in the execution.'),
  trialDiffersFromConfiguration: () =>
    failure(
      'TRIAL_DIFFERS_FROM_CONFIGURATION',
      'A trial does not match its saved execution configuration. Restore the original records; do not omit the trial from scoring.',
    ),
  gradeOtherTrial: () =>
    failure(
      'GRADE_OTHER_TRIAL',
      'A saved grade belongs to another trial. Restore the correct grade association before reading scenario results.',
    ),
  gradeRequirementsDiffer: () =>
    failure(
      'GRADE_REQUIREMENTS_DIFFER',
      'Grade requirements differ from the saved scenario. Regrade using the original execution configuration before reading its result.',
    ),
  trialRecordsUnexpected: () =>
    failure(
      'TRIAL_RECORDS_UNEXPECTED',
      'The execution has duplicate or unexpected trial records. Restore the saved trial records before summarizing trials.',
    ),
  trialIdentityDiffersSchedule: () =>
    failure(
      'TRIAL_IDENTITY_DIFFERS_SCHEDULE',
      'A trial identity does not match the scheduled scenario, agent and repetition. Restore the original trial record before reading results.',
    ),
  pinnedResultsNeedDirectory: () =>
    failure(
      'PINNED_RESULTS_NEED_DIRECTORY',
      'Pinned results require one explicit execution directory and ID.',
    ),
  executionIdInvalid: () =>
    failure(
      'EXECUTION_ID_INVALID',
      'Invalid execution ID. Use the exact saved execution_id from malm eval execute; it cannot contain path separators.',
    ),
  executionsNotListable: () =>
    failure(
      'EXECUTIONS_NOT_LISTABLE',
      'Saved executions could not be listed. Check read permissions on the evaluation executions directory before retrying results.',
    ),
  revisionNeedsCompleteSelection: () =>
    failure(
      'REVISION_NEEDS_COMPLETE_SELECTION',
      'A result revision requires a complete selection from a finalized execution.',
    ),
  pinnedGradeUnavailable: () =>
    failure(
      'PINNED_GRADE_UNAVAILABLE',
      'The pinned grade is unavailable or belongs to another task attempt.',
    ),
  artifactsNeedCompleteExecution: () =>
    failure(
      'ARTIFACTS_NEED_COMPLETE_EXECUTION',
      'Result artifact generation requires one complete saved execution.',
    ),
  artifactsNeedExactExecutionId: () =>
    failure(
      'ARTIFACTS_NEED_EXACT_EXECUTION_ID',
      'Use the exact saved execution ID when generating result artifacts.',
    ),
  executionUnavailable: () => failure('EXECUTION_UNAVAILABLE', 'Execution is not available.'),
  redactionValuesUnavailable: () =>
    failure('REDACTION_VALUES_UNAVAILABLE', 'Original redaction values are unavailable.'),
  patternNotMatched: (patternId: string) =>
    failure('PATTERN_NOT_MATCHED', `Pattern ${patternId} does not match recorded interactions.`),
  duplicateLabel: (label: string) => failure('DUPLICATE_LABEL', `Duplicate ${label}.`),
  executionNotFound: (executionId: string, evaluationId: string) =>
    failure(
      'EXECUTION_NOT_FOUND_FOR_EVALUATION',
      `Execution ${executionId} was not found for ${evaluationId}. Remove --run to inspect the latest execution.`,
    ),
  noExecutionsSaved: (evaluationId: string) =>
    failure(
      'NO_EXECUTIONS_SAVED',
      `No executions are saved for ${evaluationId}. Run malm eval execute --evaluation ${evaluationId} after preparing and authorizing the evaluation.`,
    ),
  scenarioNotFound: (scenario: string) =>
    failure(
      'SCENARIO_NOT_FOUND',
      `Scenario ${scenario} was not found in the selected saved executions. Use a scenario ID from the execution's original configuration.`,
    ),
};
