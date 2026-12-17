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
  TRIAL_PLAN_SECRET_MISSING: {
    status: 409,
    meaning: 'A plan the evaluation names has no active plan login saved in the organization.',
  },
  TRIAL_PLAN_SECRET_STALE: {
    status: 409,
    meaning: 'The saved ChatGPT or OpenCode Go plan login expires within 12 hours.',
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
