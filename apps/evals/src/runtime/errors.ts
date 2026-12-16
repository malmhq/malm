import { codedFailure } from '../coded-failure.ts';

const failure = (
  code: string,
  message: string,
  hint = 'Run the evaluation on a host that enforces the required container security profile, then retry.',
) => codedFailure('execution', { code: `EVAL_${code}`, message, hint });

export const runtimeErrors = {
  buildProfileRequired: () =>
    failure(
      'BUILD_PROFILE_REQUIRED',
      'Owned builds require the enforcing malm-build-v1 AppArmor profile.',
    ),
  trialProfileRequired: () =>
    failure(
      'TRIAL_PROFILE_REQUIRED',
      'Trial execution requires the enforcing malm-trial-v1 AppArmor profile.',
    ),
  stdinOversized: (message: string) =>
    failure(
      'CHILD_INPUT_OVERSIZED',
      message,
      'Reduce the invocation input below its allowance, then retry.',
    ),
};
