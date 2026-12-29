import { expect, test } from 'vitest';
import { evalErrors } from '../../execution/errors.ts';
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

const failure = (exceptionMessage: string, authKind: 'chatgpt-plan' | 'api-key') => {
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
        exception_message: exceptionMessage,
        exception_traceback: '',
        occurred_at: '2026-12-01T10:04:00.000Z',
      },
      agent_execution: null,
      verifier: null,
    },
  };
  return readTrialExecutionFailure({
    read: () => Promise.resolve(Buffer.from(JSON.stringify(outcome))),
    trial: trialRecord(),
    harbor: 'harbor',
    authKind,
  });
};

test('a Codex model the ChatGPT plan cannot use ends the trial with the plan error', async () => {
  const expected = evalErrors.planModelUnavailable(executionId);
  expect(
    await failure(
      `Command failed (exit 1): codex exec\n${JSON.stringify(turnFailed)}`,
      'chatgpt-plan',
    ),
  ).toStrictEqual({ code: expected.code, message: expected.message, next: expected.hint });
});

test.each([
  [
    'a plain failure on a ChatGPT plan',
    'Command failed (exit 1): codex exec\nboom',
    'chatgpt-plan',
  ],
  [
    'the same text on an API-key agent',
    `Command failed (exit 1): codex exec\n${JSON.stringify(turnFailed)}`,
    'api-key',
  ],
] as const)('%s keeps the generic cause', async (_name, message, authKind) => {
  expect((await failure(message, authKind))?.code).toBe('TRIAL_TASK_EXECUTION_FAILED');
});

test.each([
  ['143', 'The agent was stopped by a signal before it finished (exit code 143).'],
  ['-1', 'The agent was stopped by a signal before it finished (exit code -1).'],
  ['137', 'The agent was killed, likely out of memory (exit code 137).'],
])('an agent a signal ended with exit %s says so, not its last output', async (exit, message) => {
  const output = '{"type":"tool_progress","heartbeat":true}';
  expect(
    (await failure(`Command failed (exit ${exit}): claude\nstdout: ${output}`, 'api-key'))?.message,
  ).toBe(message);
});
