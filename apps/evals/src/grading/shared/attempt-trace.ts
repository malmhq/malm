import type { Comparison } from './types/grading-types.schema.ts';

/** Each comparison keeps its own verdict next to the merged one. */
export const assertionsOf = (comparisons: Comparison[]) =>
  comparisons.map(({ verdict, explanation, description }) => ({
    verdict,
    explanation,
    ...(description === undefined ? {} : { description }),
  }));

export const attemptTrace = (comparisons: Comparison[], callId: string | null) => ({
  assertions: assertionsOf(comparisons),
  trace_call_id: callId,
});

// Codex prefixes a call ID with its session (`session:call`); the trace records the bare ID.
const bareId = (id: string) => id.slice(id.lastIndexOf(':') + 1);

/** The ID the trace knows this call by, or null when two recorded calls share it. */
export const traceCallId = (id: string, calls: { id: string }[]) =>
  calls.filter((call) => bareId(call.id) === bareId(id)).length === 1 ? bareId(id) : null;

/** The one attempt a reader is shown: the first that passed, otherwise the agent's last try. */
export const shownAttempt = (attempts: { verdict: string }[]) => {
  const passing = attempts.findIndex((attempt) => attempt.verdict === 'pass');
  return passing === -1 ? attempts.length - 1 : passing;
};
