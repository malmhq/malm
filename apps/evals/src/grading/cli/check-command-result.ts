import type { EvalRequirement } from '@malm/eval-contracts';
import type { GradingObservations } from '../../evidence/observations.schema.ts';
import { createCheckFinding, type Comparison } from '../shared/create-check-finding.ts';
import { attemptTrace } from '../shared/attempt-trace.ts';
import { compareCallJsonFields } from '../shared/compare-json-fields.ts';
import { compareCommandMatch } from './match-command.ts';

type CliRequirement = Extract<EvalRequirement, { kind: 'cli' }>;
type CliCall = GradingObservations['cli'][number];

/** One invocation must satisfy every expectation, without mixing attempts. */
export const commandAttempts = (
  requirement: CliRequirement,
  requirements: EvalRequirement[],
  observations: GradingObservations,
) => {
  const commandComparisons = observations.cli.map((call) => ({
    call,
    comparison: compareCommandMatch(call.command, requirement.match),
  }));
  const calls = commandComparisons
    .filter(({ comparison }) => comparison.matched)
    .map(({ call }) => call);
  const attempts = calls.map((call) =>
    gradeAttempt(call, requirement, { requirements, observations }),
  );
  return { commandComparisons, calls, attempts };
};

const exitCodeComparison = (requirement: CliRequirement, call: CliCall): Comparison => {
  const expected = requirement.expect.exit_code;
  const description = `exit code ${String(expected)}`;
  if (call.exit_code === null) {
    return {
      verdict: 'ungradable',
      explanation: 'The CLI exit code cannot be attributed to this invocation.',
      description,
      evidence: call.evidence,
    };
  }
  return {
    verdict: call.exit_code === expected ? 'pass' : 'fail',
    explanation: `Expected exit ${String(expected)}; recorded ${String(call.exit_code)}.`,
    description,
    evidence: call.evidence,
  };
};

const outputComparisons = (expectedOutput: string[], call: CliCall): Comparison[] => {
  const textOutput = call.text_output;
  if (!call.output_complete || textOutput === undefined || textOutput === null) {
    return [
      {
        verdict: 'ungradable',
        explanation: 'Complete CLI text output was not retained for this invocation.',
        description: `output contains ${expectedOutput.map((text) => JSON.stringify(text)).join(', ')}`,
        evidence: call.evidence,
      },
    ];
  }
  return expectedOutput.map((text) => ({
    verdict: textOutput.includes(text) ? 'pass' : 'fail',
    explanation: `Expected output to contain ${JSON.stringify(text)}.`,
    description: `output contains ${JSON.stringify(text)}`,
    evidence: call.evidence,
  }));
};

const gradeAttempt = (
  call: CliCall,
  requirement: CliRequirement,
  context: { requirements: EvalRequirement[]; observations: GradingObservations },
) => {
  const comparisons: Comparison[] = compareCallJsonFields(requirement, call, context);
  if (call.execution.status === 'unknown') {
    comparisons.push({
      verdict: 'ungradable',
      explanation: call.execution.reason,
      evidence: call.evidence,
    });
  }
  const exit =
    requirement.expect.exit_code === undefined ? [] : [exitCodeComparison(requirement, call)];
  const expectedOutput = requirement.expect.output_contains;
  const output = expectedOutput ? outputComparisons(expectedOutput, call) : [];
  // Readers see the output assertions first; the graded explanation keeps exit code first.
  const shown = [...comparisons, ...output, ...exit];
  comparisons.push(...exit, ...output);
  const finding = createCheckFinding(
    requirement.id,
    {
      command: call.command,
      shell_call_id: call.shell_call_id,
      execution: call.execution,
      exit_code: call.exit_code,
      exit_attribution: call.exit_attribution,
      output: call.output,
      output_attribution: call.output_attribution,
    },
    comparisons,
  );
  return { ...finding, ...attemptTrace(shown, call.shell_call_id) };
};

const isCallEvidenceComplete = (observations: GradingObservations) =>
  observations.call_coverage === 'complete' &&
  !observations.cli.some(
    (call) => call.execution.status === 'unknown' || call.command.includes(null),
  ) &&
  (observations.cli.every((call) => call.source === 'recorder') ||
    !observations.shell.some((shell) => ['unsupported', 'invalid'].includes(shell.interpretation)));

const verdictExplanation = (
  verdict: string,
  counts: { successfulAttempt: number; attemptCount: number },
  complete: boolean,
) => {
  const { successfulAttempt, attemptCount } = counts;
  if (successfulAttempt >= 0) {
    return `Matching attempt ${String(successfulAttempt + 1)} of ${String(attemptCount)} satisfies every expectation. Other attempts remain visible and count toward effort.`;
  }
  if (attemptCount === 0) {
    return complete
      ? 'No invocation in the complete retained call evidence matched the configured requirement. This grades the requirement, not the overall task outcome.'
      : 'No matching invocation was recorded, but call evidence is incomplete. Missing evidence could change this result.';
  }
  return verdict === 'fail'
    ? 'Every matching invocation in the complete retained call evidence failed at least one expectation.'
    : 'No confirmed successful invocation; incomplete or ambiguous evidence prevents a definitive failure.';
};

const overallVerdict = (passed: boolean, complete: boolean, attempts: { verdict: string }[]) => {
  if (passed) {
    return 'pass';
  }
  return complete && attempts.every((attempt) => attempt.verdict === 'fail')
    ? 'fail'
    : 'ungradable';
};

export const checkCommandResult = (
  requirement: CliRequirement,
  requirements: EvalRequirement[],
  observations: GradingObservations,
) => {
  const { commandComparisons, attempts } = commandAttempts(requirement, requirements, observations);
  const successfulAttempt = attempts.findIndex((attempt) => attempt.verdict === 'pass');
  const complete = isCallEvidenceComplete(observations);
  const verdict = overallVerdict(successfulAttempt >= 0, complete, attempts);
  return createCheckFinding(
    requirement.id,
    {
      attempts: attempts.map((attempt) => ({
        verdict: attempt.verdict,
        observation: attempt.observation,
        explanation: attempt.explanation,
        assertions: attempt.assertions,
        trace_call_id: attempt.trace_call_id,
      })),
      observed_commands:
        attempts.length === 0
          ? commandComparisons.map(({ call, comparison }) => ({
              command: call.command,
              closest_alternative: comparison.alternative + 1,
              differences: comparison.differences,
            }))
          : [],
    },
    [
      {
        verdict,
        explanation: verdictExplanation(
          verdict,
          { successfulAttempt, attemptCount: attempts.length },
          complete,
        ),
        evidence: [
          ...attempts.flatMap((attempt) => attempt.evidence),
          ...(attempts.length === 0 ? commandComparisons.flatMap(({ call }) => call.evidence) : []),
          ...(attempts.length === 0 ? observations.call_count_evidence : []),
          ...(verdict === 'ungradable' || attempts.length === 0
            ? observations.shell.flatMap((shell) => shell.evidence)
            : []),
        ],
      },
    ],
  );
};
