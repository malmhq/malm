import { expect, test } from 'vitest';
import { readTrialExecutionFailure } from './trial-failure.ts';
import { executionId, harborTrialId, trialId, trialRecord } from './collect.fixture.ts';

const rejection = {
  error: {
    message: "The 'gpt-5.5' model is not supported when using Codex with a ChatGPT account.",
    code: 'model_not_found',
    subreason: 'model_not_in_accessible_catalog',
  },
};
const turnFailed = { type: 'turn.failed', error: { message: JSON.stringify(rejection) } };

test('a Codex model the login cannot use ends the trial with a model-unavailable cause', async () => {
  const outcome = {
    version: 1,
    execution_id: executionId,
    trial_id: trialId,
    task_execution_id: harborTrialId,
    task_finished_at: '2026-12-01T10:04:00.000Z',
    outcome: 'failed',
    capture_gaps: [],
    step_result: {
      step_name: 'task',
      agent_result: null,
      verifier_result: null,
      exception_info: {
        exception_type: 'NonZeroAgentExitCodeError',
        exception_message: `Command failed (exit 1): codex exec\n${JSON.stringify(turnFailed)}`,
        exception_traceback: '',
        occurred_at: '2026-12-01T10:04:00.000Z',
      },
      agent_execution: null,
      verifier: null,
    },
  };
  const cause = await readTrialExecutionFailure({
    read: () => Promise.resolve(Buffer.from(JSON.stringify(outcome))),
    trial: trialRecord(),
    harbor: 'harbor',
  });
  expect(cause).toStrictEqual({
    code: 'MODEL_UNAVAILABLE_FOR_AUTH',
    message:
      'The model provider does not offer the requested model to the trial’s login, for example a model the ChatGPT plan does not include.',
    next: 'Choose a model the agent’s login can use in eval.json, or give the agent an API key with malm secrets add <provider> --use model, then start a new execution. Retrying will not help.',
  });
});
