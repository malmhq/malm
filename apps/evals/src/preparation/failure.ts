import type { FailureDetail } from '../execution/errors.ts';

export const failure = (code: string, message: string, hint: string) =>
  ({ code: `EVAL_${code}`, stage: 'readiness', message, hint }) satisfies FailureDetail;

export const retrySetup = 'Correct the reported input, then run malm eval setup again.';
export const publicRelease = 'Use a public HTTPS release-asset URL, then retry setup.';
