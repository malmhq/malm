import type { FailureDetail } from '../errors.ts';

export const childFailures = {
  savedReviewMetadataInvalid: {
    code: 'EVAL_SAVED_REVIEW_METADATA_INVALID',
    stage: 'execution',
    message: 'Saved review metadata is missing or oversized.',
    hint: 'Restore the saved review metadata, then repeat grading.',
  } satisfies FailureDetail,
  savedReviewPathsDiffer: {
    code: 'EVAL_SAVED_REVIEW_PATHS_DIFFER',
    stage: 'execution',
    message: 'Saved review paths differ from the native reviewer contract.',
    hint: 'Restore the saved review paths, then repeat grading.',
  } satisfies FailureDetail,
  savedReviewStateInvalid: {
    code: 'EVAL_SAVED_REVIEW_STATE_INVALID',
    stage: 'execution',
    message: 'Saved independent review state is missing or oversized.',
    hint: 'Restore the saved independent review state, then repeat grading.',
  } satisfies FailureDetail,
  savedGradingRecordsInvalid: {
    code: 'EVAL_SAVED_GRADING_RECORDS_INVALID',
    stage: 'execution',
    message: 'Saved grading needs its frozen execution and trial records.',
    hint: 'Restore the frozen execution and trial records, then repeat grading.',
  } satisfies FailureDetail,
  savedReviewEvidenceInvalid: {
    code: 'EVAL_SAVED_REVIEW_EVIDENCE_INVALID',
    stage: 'execution',
    message: 'Saved review evidence is missing, oversized or contains its forwarding nonce.',
    hint: 'Restore the saved review evidence, then repeat grading.',
  } satisfies FailureDetail,
  savedGradingSourceChanged: {
    code: 'EVAL_SAVED_GRADING_SOURCE_CHANGED',
    stage: 'execution',
    message: 'Saved grading source bytes changed.',
    hint: 'Preserve the evidence and repeat grading from unmodified source bytes.',
  } satisfies FailureDetail,
  savedGradeAllocationDiffers: {
    code: 'EVAL_SAVED_GRADE_ALLOCATION_DIFFERS',
    stage: 'execution',
    message: 'Saved grading returned a different grade allocation.',
    hint: 'Preserve the evidence and repeat grading with the allocated grade.',
  } satisfies FailureDetail,
  savedGradeChanged: {
    code: 'EVAL_SAVED_GRADE_CHANGED',
    stage: 'execution',
    message: 'Saved grade changed after grading.',
    hint: 'Preserve the evidence and repeat grading from an unmodified saved grade.',
  } satisfies FailureDetail,
  parentSummaryOversized: {
    code: 'EVAL_PARENT_SUMMARY_OVERSIZED',
    stage: 'execution',
    message: 'Parent summary exceeds its metadata allowance.',
    hint: 'Preserve the summary and report this failure; it should stay within its metadata allowance.',
  } satisfies FailureDetail,
  savedSummaryChanged: {
    code: 'EVAL_SAVED_SUMMARY_CHANGED',
    stage: 'execution',
    message: 'Saved summary changed.',
    hint: 'Preserve the evidence and regenerate the report from an unmodified saved summary.',
  } satisfies FailureDetail,
  observationReceiptsMissing: {
    code: 'EVAL_OBSERVATION_RECEIPTS_MISSING',
    stage: 'execution',
    message: 'Saved grading requires both controller observation receipts.',
    hint: 'Restore both controller observation receipts, then repeat grading.',
  } satisfies FailureDetail,
  observationReceiptOversized: {
    code: 'EVAL_OBSERVATION_RECEIPT_OVERSIZED',
    stage: 'execution',
    message: 'Controller observation receipt is oversized.',
    hint: 'Preserve the receipt and report this failure; it should stay within its size allowance.',
  } satisfies FailureDetail,
  savedActionEntryMissing: {
    code: 'EVAL_SAVED_ACTION_ENTRY_MISSING',
    stage: 'execution',
    message: 'Saved action requires its matching sealed entry and isolation profile.',
    hint: 'Preserve the saved evidence and repeat grading from a complete saved execution.',
  } satisfies FailureDetail,
  reviewerCaptureUncertain: {
    code: 'EVAL_REVIEWER_CAPTURE_UNCERTAIN',
    stage: 'execution',
    message:
      'Reviewer transport/capture is uncertain; preserve the original workspace without publication or replay.',
    hint: 'Keep the original workspace for inspection; do not publish or replay this review.',
  } satisfies FailureDetail,
  reviewerStateDiffers: {
    code: 'EVAL_REVIEWER_STATE_DIFFERS',
    stage: 'execution',
    message: 'Reviewer state differs from its assigned trial.',
    hint: 'Repeat the review from the saved state of its assigned trial.',
  } satisfies FailureDetail,
  gradeRevisionUnavailable: {
    code: 'EVAL_GRADE_REVISION_UNAVAILABLE',
    stage: 'execution',
    message: 'Saved grading requires an unused allocated grade revision.',
    hint: 'Allocate a new grade revision, then repeat grading.',
  } satisfies FailureDetail,
  savedGradingRecordsMissing: {
    code: 'EVAL_SAVED_GRADING_RECORDS_MISSING',
    stage: 'execution',
    message: 'Saved grading needs the original execution and trial records.',
    hint: 'Restore the original execution and trial records, then repeat grading.',
  } satisfies FailureDetail,
  savedReviewStateMissing: {
    code: 'EVAL_SAVED_REVIEW_STATE_MISSING',
    stage: 'execution',
    message: 'Saved reviewing needs its frozen independent-review state.',
    hint: 'Restore the frozen independent-review state, then repeat grading.',
  } satisfies FailureDetail,
  gradingCheckpointOversized: {
    code: 'EVAL_GRADING_CHECKPOINT_OVERSIZED',
    stage: 'execution',
    message: 'Saved grading checkpoint exceeds its metadata allowance.',
    hint: 'Preserve the checkpoint and report this failure; it should stay within its metadata allowance.',
  } satisfies FailureDetail,
  analysisOutputHasNonce: {
    code: 'EVAL_ANALYSIS_OUTPUT_HAS_NONCE',
    stage: 'execution',
    message: 'Analysis output contains its forwarding nonce.',
    hint: 'Discard this analysis output and run the analysis again; the forwarding nonce must never reach evidence.',
  } satisfies FailureDetail,
  analysisRuntimeDiffers: {
    code: 'EVAL_ANALYSIS_RUNTIME_DIFFERS',
    stage: 'execution',
    message: 'Analysis source/settings differ from the pinned runtime.',
    hint: 'Run the analysis with the runtime and settings pinned at preparation.',
  } satisfies FailureDetail,
  analysisTrialMetadataDiffers: {
    code: 'EVAL_ANALYSIS_TRIAL_METADATA_DIFFERS',
    stage: 'execution',
    message: 'Analysis trial metadata differs from its frozen digest.',
    hint: 'Preserve the evidence and start the analysis again from the frozen trial records.',
  } satisfies FailureDetail,
  analysisEvidenceChanged: {
    code: 'EVAL_ANALYSIS_EVIDENCE_CHANGED',
    stage: 'execution',
    message: 'Frozen analysis evidence changed before launch.',
    hint: 'Preserve the evidence directory and restart the analysis from unmodified frozen evidence.',
  } satisfies FailureDetail,
  analysisCaptureUncertain: {
    code: 'EVAL_ANALYSIS_CAPTURE_UNCERTAIN',
    stage: 'execution',
    message: 'Analysis transport/capture is uncertain. Preserve its original workspace.',
    hint: 'Keep the original workspace for inspection; do not publish or replay this analysis.',
  } satisfies FailureDetail,
};
