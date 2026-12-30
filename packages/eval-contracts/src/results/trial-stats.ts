// The one owner of medians, pass rate, passed-trial counts and durations; clients only format them.

/** Median of the known values; null when none is known. */
export const median = (values: readonly (number | null | undefined)[]): number | null => {
  const sorted = values.filter((value): value is number => value != null).sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle];
  if (upper === undefined) {
    return null;
  }
  return sorted.length % 2 ? upper : ((sorted[middle - 1] ?? upper) + upper) / 2;
};

/** Passed out of all trials, never only the graded ones; null when there are no trials. */
export const passRate = (passed: number, total: number): number | null =>
  total ? passed / total : null;

/** Milliseconds between two timestamps; null when either is missing or the span is negative. */
export const durationBetween = (from: string | undefined, to: string | undefined) => {
  const duration = from && to ? Date.parse(to) - Date.parse(from) : -1;
  return duration >= 0 ? duration : null;
};

type CellTrial = {
  scenario_id: string;
  coding_agent: string;
  model: string;
  host?: string | undefined;
  auth_method: string;
};
/** What makes trials repetitions of one another: one cell, one median group. */
export const cellKey = ({
  scenario_id,
  coding_agent,
  model,
  host,
  auth_method,
}: CellTrial): string => JSON.stringify([scenario_id, coding_agent, model, host, auth_method]);

const trialsStatus = (passed: number, total: number, pending: boolean) => {
  if (total > 0 && passed === total) {
    return 'passed';
  }
  if (pending) {
    return 'pending';
  }
  return passed === 0 ? 'failed' : 'partial';
};

/** The counts and status of one set of trials, such as one scenario and agent cell. */
export const trialCounts = (trials: readonly { result: string; grade_status: string }[]) => {
  const passed = trials.filter(({ result }) => result === 'passed').length;
  const pending = trials.some((trial) => trial.grade_status === 'pending');
  const status = trialsStatus(passed, trials.length, pending);
  return { trials_passed: passed, trials_total: trials.length, status };
};

/** Every tool call the agent made in a trajectory, the interface under test included. */
export const countToolCalls = (
  steps: readonly { source: string; tool_calls?: readonly unknown[] | null | undefined }[],
) =>
  steps.reduce(
    (sum, step) => sum + (step.source === 'agent' ? (step.tool_calls?.length ?? 0) : 0),
    0,
  );
