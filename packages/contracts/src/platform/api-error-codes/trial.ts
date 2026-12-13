export const trialErrorCodes = {
  TRIAL_CHECKPOINT_CONFLICT: {
    status: 409,
    meaning: 'The trial capture identity or transfer changed.',
  },
  TRIAL_CHECKPOINT_GRADE_INVALID: {
    status: 409,
    meaning: 'The retained grade does not match its frozen trial evidence.',
  },
  TRIAL_CHECKPOINT_INCOMPLETE: {
    status: 409,
    meaning: 'Required checkpoint metadata is missing or exceeds its bound.',
  },
  TRIAL_CHECKPOINT_SCOPE_INVALID: {
    status: 409,
    meaning: 'The checkpoint file is outside the selected work.',
  },
  TRIAL_CHECKPOINT_UNAVAILABLE: {
    status: 409,
    meaning: 'Parent results are not fully acknowledged yet.',
  },
  TRIAL_OUTPUT_RELEASE_UNSAFE: {
    status: 409,
    meaning: 'Output allowance stays held until the work is confirmed stopped and captured.',
  },
  TRIAL_PLAN_REVIEW_UNSUPPORTED: {
    status: 400,
    meaning:
      'Plan authentication cannot run AI analysis of an agent the plan does not run when the server serves no review model. Add an Anthropic, OpenAI or DeepSeek provider key.',
  },
  TRIAL_PLAN_SECRET_INVALID: {
    status: 409,
    meaning: 'The plan login is empty, too large, or not a private regular file.',
  },
  TRIAL_PLAN_SECRET_MISSING: {
    status: 409,
    meaning: "The CLI did not write this execution's plan login before the trial started.",
  },
  TRIAL_PLAN_SECRET_READ_FAILED: {
    status: 409,
    meaning: 'The controller could not read the Claude plan Secret.',
  },
  TRIAL_PLAN_UNSUPPORTED: {
    status: 400,
    meaning:
      "Plan authentication needs a local Malm server started by malm server up and an agent of that plan's kind.",
  },
  TRIAL_RELEASE_CONFLICT: {
    status: 409,
    meaning: 'The released capture differs from its original evidence authority.',
  },
  TRIAL_SCOPE_STALE: { status: 409, meaning: 'This controller no longer owns the attempt scope.' },
  UNSUPPORTED_MEDIA_TYPE: {
    status: 415,
    meaning: 'The request body must use the supported media type.',
  },
} as const satisfies Record<string, { status: number | readonly number[]; meaning: string }>;
