import { isAbsolute } from 'node:path';
import { createEvalRun } from '../../storage/execution-storage.ts';
import { lockEvalRun } from '../../storage/execution-lock.ts';
import { executeEvaluation } from '../execute.ts';
import { assignedExecutionSchema, type AssignedExecution } from './assignment.schema.ts';
import { assignedAttempts, executionConcurrency } from './work.ts';
import { requireCliRecorderRuntime } from '../../preparation/runtime/cli-recorder.ts';
import type { ExecutionProgress } from '../execute.schema.ts';
import type { z } from 'zod';
import type { preallocatedDirectorySchema } from '../../storage/execution-storage.schema.ts';
import type { JsonValue } from '@malm/contracts';
import type { ControllerAgentActivity, TrialRecord } from '@malm/eval-contracts';

/** A controller assignment must not hand the runtime anything it cannot bound or own. */
const assertBoundWork = (input: AssignedExecution) => {
  if (input.model_credentials && !input.task_enforcement) {
    throw new Error('Hosted model forwarding requires a bounded task enforcement profile.');
  }
  if (!isAbsolute(input.directory) || !isAbsolute(input.input_directory)) {
    throw new Error('Assigned work requires absolute, supervisor-owned workspace paths.');
  }
  if (!/^sha256:[a-f0-9]{64}$/u.test(input.candidate.runtime.image_id)) {
    throw new Error('Assigned runtime requires a pinned image identity.');
  }
};

/** The assigned concurrency, refusing a profile the controller did not ask for. */
const assignedConcurrency = (
  input: AssignedExecution,
  effectiveConcurrency: number | undefined,
) => {
  const concurrency = executionConcurrency(
    input.config.settings.concurrency,
    input.task_enforcement?.effective_concurrency ?? effectiveConcurrency,
  );
  if (
    input.task_enforcement &&
    effectiveConcurrency !== undefined &&
    effectiveConcurrency !== concurrency
  ) {
    throw new Error('Assigned concurrency differs from its task enforcement profile.');
  }
  return concurrency;
};

/** The controller-supplied execution settings, forwarded only when present. */
const executionSettings = ({
  input,
  selected,
  concurrency,
  executionOptions,
}: {
  input: AssignedExecution;
  selected: ReturnType<typeof assignedAttempts>;
  concurrency: number;
  executionOptions: Omit<Parameters<typeof executeEvaluation>[0]['options'], 'environment'>;
}) => ({
  ...executionOptions,
  environment: input.environment,
  ...(input.mcp_forwarding_url ? { mcpForwardingUrl: input.mcp_forwarding_url } : {}),
  attempts: selected,
  effectiveConcurrency: concurrency,
  ...(input.model_credentials ? { modelCredentials: input.model_credentials } : {}),
  ...(input.task_enforcement ? { taskEnforcement: input.task_enforcement } : {}),
  ...(input.kubernetes ? { kubernetes: input.kubernetes } : {}),
  ...(input.provider ? { provider: input.provider } : {}),
  ...(input.plan_login ? { planLogin: input.plan_login } : {}),
});

export const executeAssignedEvaluation = async (
  work: AssignedExecution,
  options: {
    signal?: AbortSignal;
    onProgress?: ExecutionProgress;
    effectiveConcurrency?: number;
    preallocatedDirectory?: z.input<typeof preallocatedDirectorySchema>;
    onAgentActivity?: (event: ControllerAgentActivity) => void;
    onTrialStart?: (value: JsonValue) => Promise<JsonValue>;
    onTrialSandbox?: (value: JsonValue) => Promise<JsonValue>;
    onTrialCompleted?: (trial: TrialRecord) => Promise<void>;
  } = {},
) => {
  const input = assignedExecutionSchema.parse(work);
  const { preallocatedDirectory, ...executionOptions } = options;
  assertBoundWork(input);
  const concurrency = assignedConcurrency(input, options.effectiveConcurrency);
  const expected = { execution_id: input.execution_id, config: input.config };
  const selected = assignedAttempts(expected, input.attempts);
  await requireCliRecorderRuntime(input.config, input.candidate);
  const execution = await createEvalRun({
    config: input.config,
    candidate: input.candidate,
    ...(input.plan_login
      ? { authMethod: input.plan_login.plan }
      : input.kubernetes?.plan_auth
        ? { authMethod: 'claude-plan' as const }
        : {}),
    trials: selected.map(({ trial_id, scenario_id, coding_agent_index, repetition }) => ({
      trial_id,
      scenario_id,
      coding_agent_index,
      repetition,
    })),
    assignment: {
      execution_id: input.execution_id,
      directory: input.directory,
      attempts: selected,
      ...(preallocatedDirectory ? { preallocated_directory: preallocatedDirectory } : {}),
    },
  });
  const unlock = await lockEvalRun(execution.directory);
  try {
    return await executeEvaluation({
      evaluationDirectory: input.input_directory,
      config: input.config,
      execution,
      options: executionSettings({ input, selected, concurrency, executionOptions }),
    });
  } finally {
    await unlock();
  }
};
