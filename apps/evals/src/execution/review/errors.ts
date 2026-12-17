import type { FailureDetail } from '../errors.ts';

export const reviewFailures = {
  reviewSubmissionInvalidWatched: {
    code: 'EVAL_REVIEW_SUBMISSION_INVALID_WATCHED',
    stage: 'execution',
    message: 'Review submission must be a regular file no larger than 1 MiB.',
    hint: 'Submit the review as a regular file no larger than 1 MiB.',
  } satisfies FailureDetail,
  reviewSubmissionChanged: {
    code: 'EVAL_REVIEW_SUBMISSION_CHANGED',
    stage: 'execution',
    message: 'Review submission changed while being read. Publish it atomically.',
    hint: 'Publish the review submission atomically, then repeat the review.',
  } satisfies FailureDetail,
  reviewerRecipeMarkerMissing: {
    code: 'EVAL_REVIEWER_RECIPE_MARKER_MISSING',
    stage: 'execution',
    message: 'The reviewer recipe has no agent CLI layer marker.',
    hint: 'Rebuild the release so the reviewer recipe has its agent CLI layer marker.',
  } satisfies FailureDetail,
  reviewerCatalogDiffers: {
    code: 'EVAL_REVIEWER_CATALOG_DIFFERS',
    stage: 'execution',
    message: 'The reviewer runtime catalog differs from this release’s pinned recipe.',
    hint: 'Deploy the reviewer runtime catalog pinned for this release.',
  } satisfies FailureDetail,
  reviewImageBuildFailed: (reason: string): FailureDetail => ({
    code: 'EVAL_REVIEW_IMAGE_BUILD_FAILED',
    stage: 'execution',
    message: `The pinned review image could not be built: ${reason}`,
    hint: 'Check Docker and network access, then repeat the review.',
  }),
  reviewerClientVersionDiffers: {
    code: 'EVAL_REVIEWER_CLIENT_VERSION_DIFFERS',
    stage: 'execution',
    message: 'The reviewer image contains a different coding-client version.',
    hint: 'Restore the CI-built reviewer image for this release.',
  } satisfies FailureDetail,
  reviewerRuntimeUnavailable: {
    code: 'EVAL_REVIEWER_RUNTIME_UNAVAILABLE',
    stage: 'execution',
    message:
      'The pinned reviewer runtime is unavailable. Restore the CI-built image for this release before accepting evaluations.',
    hint: 'Restore the CI-built image for this release.',
  } satisfies FailureDetail,
  reviewNetworkUnavailable: {
    code: 'EVAL_REVIEW_NETWORK_UNAVAILABLE',
    stage: 'execution',
    message: 'The isolated review model network could not be prepared. Check Docker networking.',
    hint: 'Check Docker networking, then repeat the review.',
  } satisfies FailureDetail,
  reviewerLogsDirectoryInvalid: {
    code: 'EVAL_REVIEWER_LOGS_DIRECTORY_INVALID',
    stage: 'execution',
    message: 'Reviewer logs must be a regular directory inside reviewer scratch.',
    hint: 'Preserve the reviewer scratch and check it for unexpected entries.',
  } satisfies FailureDetail,
  reviewerLogUnsafe: {
    code: 'EVAL_REVIEWER_LOG_UNSAFE',
    stage: 'execution',
    message: 'Reviewer log is unsafe or exceeds the supported capture budget.',
    hint: 'Preserve the reviewer scratch and reduce the reviewer log output.',
  } satisfies FailureDetail,
  reviewerLogCountExceeded: {
    code: 'EVAL_REVIEWER_LOG_COUNT_EXCEEDED',
    stage: 'execution',
    message: 'Reviewer log count exceeds the supported capture budget.',
    hint: 'Preserve the reviewer scratch and reduce the number of reviewer logs.',
  } satisfies FailureDetail,
  reviewerLogsExceeded: {
    code: 'EVAL_REVIEWER_LOGS_EXCEEDED',
    stage: 'execution',
    message: 'Reviewer logs exceed the supported capture budget.',
    hint: 'Preserve the reviewer scratch and reduce the reviewer log output.',
  } satisfies FailureDetail,
  reviewSubmissionInvalid: {
    code: 'EVAL_REVIEW_SUBMISSION_INVALID',
    stage: 'execution',
    message: 'A review submission must be a regular file no larger than 1 MiB.',
    hint: 'Submit the review as a regular file no larger than 1 MiB.',
  } satisfies FailureDetail,
  reviewerAdapterFailed: (output: string): FailureDetail => ({
    code: 'EVAL_REVIEWER_ADAPTER_FAILED',
    stage: 'execution',
    message: `The reviewer adapter exited unsuccessfully (${output}).`,
    hint: 'Inspect the reviewer logs, then repeat the review.',
  }),
  reviewerPlanLoginUnsupported: {
    code: 'EVAL_REVIEWER_PLAN_LOGIN_UNSUPPORTED',
    stage: 'execution',
    message: 'Only a Claude Code or Codex reviewer runs on a plan login.',
    hint: 'Use a Claude Code or Codex reviewer for plan logins, or configure an API key.',
  } satisfies FailureDetail,
  reviewerApiKeyUnavailable: {
    code: 'EVAL_REVIEWER_API_KEY_UNAVAILABLE',
    stage: 'execution',
    message: 'The selected reviewer API key is unavailable.',
    hint: 'Provide the selected reviewer API key, then repeat the review.',
  } satisfies FailureDetail,
  opencodeCredentialsUnsupported: {
    code: 'EVAL_OPENCODE_CREDENTIALS_UNSUPPORTED',
    stage: 'execution',
    message:
      'The OpenCode reviewer supports configured DeepSeek, OpenAI, Anthropic or OpenCode Go API credentials.',
    hint: 'Configure DeepSeek, OpenAI, Anthropic or OpenCode Go API credentials for the OpenCode reviewer.',
  } satisfies FailureDetail,
};
