import type { z } from 'zod';
import {
  TRIAL_CHECK_TEXT_MAX_CHARS,
  type EvaluationTraceArtifact,
  type TrialCheckDetails,
} from '@malm/eval-contracts';
import type { createTraceValueRedactor } from '../../../trace/redact-trace-value.ts';
import {
  type assertionSchema,
  type attemptSchema,
  observedSchema,
} from './check-details.schema.ts';

type Attempt = z.infer<typeof attemptSchema>;
type Redact = ReturnType<typeof createTraceValueRedactor>;

const verdicts = { pass: 'passed', fail: 'failed', ungradable: 'ungradable' } as const;
const cut = (safe: string) => safe.slice(0, TRIAL_CHECK_TEXT_MAX_CHARS);

const toAssertions = (assertions: z.infer<typeof assertionSchema>[], redact: Redact) =>
  assertions.map(({ verdict, explanation, description }) => ({
    description: cut(redact(description ?? explanation)),
    verdict: verdicts[verdict],
  }));

const commandOf = ({ observation }: Attempt, redact: Redact) => {
  const { command, tool, arguments: input } = observation;
  if (command) {
    return cut(redact(command.map((word) => word ?? '\u2026').join(' ')));
  }
  return tool ? cut(`${redact(tool)} ${redact(input ?? null)}`) : undefined;
};

const evidenceOf = ({ observation: { output } }: Attempt, redact: Redact) => {
  if (output === undefined || output === null || output === '') {
    return undefined;
  }
  const safe = redact(output);
  return { text: cut(safe), truncated: safe.length > TRIAL_CHECK_TEXT_MAX_CHARS };
};

/** A step is linked only when exactly one rendered trace call carries the ID. */
const stepOf = (callId: string | null, trace: EvaluationTraceArtifact | undefined) => {
  const steps = (trace?.steps ?? []).flatMap((step) =>
    step.tool_calls.filter((call) => call.id === callId).map(() => step.step_id),
  );
  return callId && steps.length === 1 ? steps[0] : undefined;
};

type DetailContext = { redact: Redact; trace: EvaluationTraceArtifact | undefined };

const attemptDetails = (attempts: Attempt[], { redact, trace }: DetailContext) => {
  // A check passes if any attempt passes; otherwise show the agent's last try.
  const passing = attempts.findIndex((attempt) => attempt.verdict === 'pass');
  const index = passing === -1 ? attempts.length - 1 : passing;
  const attempt = attempts[index];
  if (!attempt) {
    return undefined;
  }
  const command = commandOf(attempt, redact);
  const evidence = evidenceOf(attempt, redact);
  const step = stepOf(attempt.trace_call_id, trace);
  return {
    ...(command ? { command } : {}),
    ...(evidence ? { evidence } : {}),
    attempt: { number: index + 1, total: attempts.length },
    assertions: toAssertions(attempt.assertions, redact),
    ...(step === undefined ? {} : { trace_step_id: step }),
  };
};

export const toCheckDetails = (
  observation: z.core.util.JSONType,
  context: DetailContext,
): TrialCheckDetails | undefined => {
  const observed = observedSchema.safeParse(observation).data;
  return observed?.assertions
    ? { assertions: toAssertions(observed.assertions, context.redact) }
    : attemptDetails(observed?.attempts ?? [], context);
};
