import { killedAgentMessage } from '../evidence/harbor/killed-agent.ts';
import type { HarborResult } from '../evidence/harbor/schemas/result.schema.ts';
import type { TrialEvidence } from './summarize-evidence.schema.ts';

// Harbor's process exception embeds the command and captured stdout/stderr.
// Keep that raw diagnostic in result.json rather than repeating it in results.
const failureMessage = (failure: NonNullable<HarborResult['exception_info']>) => {
  if (/credit balance is too low|insufficient balance/iu.test(failure.exception_message ?? '')) {
    return 'The model provider rejected this trial because the available credit balance was too low.';
  }
  const killed = killedAgentMessage(failure);
  if (killed) {
    return killed;
  }
  return failure.exception_type === 'NonZeroAgentExitCodeError'
    ? 'The agent exited with an error. Inspect the linked runtime result and agent logs for the provider, model or runtime error before retrying.'
    : failure.exception_message?.split('\n')[0]?.slice(0, 300);
};

const summarizeFailure = (failure: HarborResult['exception_info']) => {
  if (!failure) {
    return null;
  }
  const message = failureMessage(failure);
  return {
    exception_type: failure.exception_type,
    exception_message:
      message ?? 'No explanation was recorded. Inspect the linked runtime result for details.',
  };
};

type StepResult = NonNullable<HarborResult['step_results']>[number];

/** Missing, unfinished or invalid timestamps cannot establish a duration. */
const stepDuration = (timing: StepResult['agent_execution']) => {
  const elapsed = timing?.finished_at
    ? (Date.parse(timing.finished_at) - Date.parse(timing.started_at)) / 1000
    : NaN;
  return Number.isFinite(elapsed) && elapsed >= 0 ? elapsed : null;
};

const stepTimes = (timing: StepResult['agent_execution']) => ({
  started_at: timing?.started_at ?? null,
  finished_at: timing?.finished_at ?? null,
});

const stepTokens = (agentResult: StepResult['agent_result']) => ({
  input_tokens: agentResult?.n_input_tokens ?? null,
  cache_tokens: agentResult?.n_cache_tokens ?? null,
  output_tokens: agentResult?.n_output_tokens ?? null,
});

const stepUsage = (agentResult: StepResult['agent_result']) => ({
  ...stepTokens(agentResult),
  cost_usd: agentResult?.cost_usd ?? null,
});

const summarizeStep = (result: HarborResult | undefined, name: string) => {
  const step = result?.step_results?.find((entry) => entry.step_name === name);
  if (!step) {
    return null;
  }
  return {
    ...stepTimes(step.agent_execution),
    duration_seconds: stepDuration(step.agent_execution),
    usage: stepUsage(step.agent_result),
    failure: summarizeFailure(step.exception_info),
  };
};

type AvailableHarbor = Exclude<TrialEvidence['harbor'], { reason: unknown }>;
type Artifacts = AvailableHarbor['taskArtifacts'];

const summarizeArtifacts = (source: Artifacts) =>
  source.status === 'available'
    ? {
        status: source.status,
        path: source.path,
        collected: source.data.filter((item) => item.status === 'ok').length,
        empty: source.data.filter((item) => item.status === 'empty').length,
        failed: source.data.filter((item) => item.status === 'failed').length,
        skipped: source.data.filter((item) => item.status === 'skipped').length,
      }
    : source;

const taskHistoryWarnings = (trajectory: AvailableHarbor['taskTrajectory']) =>
  trajectory.status === 'available' || trajectory.status === 'pending'
    ? []
    : [
        `Supporting task history is ${trajectory.reason}. Any saved grade has not been recalculated. Restore the linked evidence or explicitly regrade to reassess the available evidence.`,
      ];

const harborFailure = (result: HarborResult | undefined) => {
  const stepFailure = result?.step_results?.find((step) => step.exception_info)?.exception_info;
  return summarizeFailure(result?.exception_info ?? stepFailure ?? null);
};

const summarizeTaskHistory = (trajectory: AvailableHarbor['taskTrajectory']) => ({
  status: trajectory.status,
  path: trajectory.path,
  reason: trajectory.status === 'available' ? null : trajectory.reason,
});

const summarizeHarbor = (harbor: AvailableHarbor) => {
  const result = harbor.result.status === 'available' ? harbor.result.data : undefined;
  return {
    status: harbor.result.status,
    result: harbor.result.path,
    reason: harbor.result.status === 'available' ? null : harbor.result.reason,
    failure: harborFailure(result),
    task_history: summarizeTaskHistory(harbor.taskTrajectory),
    warnings: taskHistoryWarnings(harbor.taskTrajectory),
    steps: {
      task: summarizeStep(result, 'task'),
      debrief: summarizeStep(result, 'debrief'),
    },
    references: harbor.references,
    coverage: harbor.coverage,
    artifacts: [harbor.taskArtifacts, harbor.debriefArtifacts].map(summarizeArtifacts),
  };
};

export const summarizeEvidence = (evidence: TrialEvidence) => {
  const harbor = evidence.harbor;
  return {
    preparation: evidence.preparation,
    harbor: 'reason' in harbor ? harbor : summarizeHarbor(harbor),
    ...('debrief' in evidence ? { debrief: evidence.debrief } : {}),
  };
};
