import type { FailureDetail } from '../errors.ts';

export const harborFailures = {
  scenarioIdInvalid: {
    code: 'EVAL_SCENARIO_ID_INVALID',
    stage: 'execution',
    message:
      'Scenario IDs must be single folder names without path separators. Correct the scenario ID in eval.json before execution.',
    hint: 'Correct the scenario ID in eval.json, then start a new execution.',
  } satisfies FailureDetail,
  trialStartedUnqueued: {
    code: 'EVAL_TRIAL_STARTED_UNQUEUED',
    stage: 'execution',
    message:
      'The runtime started a trial that has no matching queued scenario/agent. Check the saved run configuration and launcher; do not interpret this run as complete.',
    hint: 'Check the saved run configuration and launcher before starting a new execution.',
  } satisfies FailureDetail,
  trialOutcomeBeforeStart: {
    code: 'EVAL_TRIAL_OUTCOME_BEFORE_START',
    stage: 'execution',
    message:
      'The runtime reported a trial outcome before its start event. Preserve the evidence; this trial cannot be associated with a scheduled trial reliably.',
    hint: 'Preserve the evidence and check the launcher before starting a new execution.',
  } satisfies FailureDetail,
  trialOutcomeRepeated: {
    code: 'EVAL_TRIAL_OUTCOME_REPEATED',
    stage: 'execution',
    message:
      'The runtime reported another outcome for a finished trial. Preserve the evidence; the lifecycle stream is inconsistent.',
    hint: 'Preserve the evidence and check the launcher before starting a new execution.',
  } satisfies FailureDetail,
  lifecycleEventInvalid: {
    code: 'EVAL_LIFECYCLE_EVENT_INVALID',
    stage: 'execution',
    message:
      'The runtime sent an invalid lifecycle event. Trial status could not be recorded reliably. Preserve the run evidence and check the launcher/event schema versions before retrying.',
    hint: 'Check the launcher and event schema versions, then start a new execution.',
  } satisfies FailureDetail,
  eventAfterTrialFinished: {
    code: 'EVAL_EVENT_AFTER_TRIAL_FINISHED',
    stage: 'execution',
    message:
      'The runtime sent another event after a trial finished. Preserve the run evidence; the lifecycle stream is inconsistent.',
    hint: 'Preserve the evidence and check the launcher before starting a new execution.',
  } satisfies FailureDetail,
  trialStartRepeated: {
    code: 'EVAL_TRIAL_START_REPEATED',
    stage: 'execution',
    message:
      'The runtime reported an already started trial. Preserve this run for diagnosis; trial assignments are inconsistent.',
    hint: 'Preserve the evidence and check the trial assignments before starting a new execution.',
  } satisfies FailureDetail,
  lifecyclePipeUnavailable: {
    code: 'EVAL_LIFECYCLE_PIPE_UNAVAILABLE',
    stage: 'execution',
    message:
      'The runtime lifecycle pipe could not be opened. No reliable trial status can be recorded.',
    hint: 'Check the local runtime installation and file descriptor limits, then start a new execution.',
  } satisfies FailureDetail,
  planLoginNotDelivered: (agent: string, plan: string): FailureDetail => ({
    code: 'EVAL_PLAN_LOGIN_NOT_DELIVERED',
    stage: 'execution',
    message: `A ${agent} agent on the ${plan} plan needs its plan login delivered to the sandbox.`,
    hint: 'Deliver the plan login to the sandbox, then start a new execution.',
  }),
  sandboxOutsideProviderExecution: {
    code: 'EVAL_SANDBOX_OUTSIDE_PROVIDER_RUN',
    stage: 'execution',
    message: 'The runtime reported a provider sandbox outside a provider run.',
    hint: 'Preserve the runtime evidence and check the provider launcher before retrying.',
  } satisfies FailureDetail,
  duplicateRuntimeRequest: {
    code: 'EVAL_DUPLICATE_RUNTIME_REQUEST',
    stage: 'execution',
    message: 'Duplicate runtime request identity.',
    hint: 'Preserve the runtime evidence; the request stream is inconsistent.',
  } satisfies FailureDetail,
};
