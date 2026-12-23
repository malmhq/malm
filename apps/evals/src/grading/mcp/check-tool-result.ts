import type { EvalRequirement } from '@malm/eval-contracts';
import type { GradingObservations } from '../../evidence/observations.schema.ts';
import { selectCallObservation } from '../shared/select-call-observation.ts';
import { createCheckFinding, type Comparison } from '../shared/create-check-finding.ts';
import { attemptTrace, traceCallId } from '../shared/attempt-trace.ts';
import { compareCallJsonFields } from '../shared/compare-json-fields.ts';

type ToolRequirement = Extract<EvalRequirement, { kind: 'mcp' | 'tool' }>;

const toolExplanation = (passed: boolean, verdict: string, attemptCount: number) => {
  if (passed) {
    return `At least one of ${String(attemptCount)} matching calls satisfies every expectation. All attempts still count toward the call budget.`;
  }
  if (verdict === 'ungradable') {
    return 'No confirmed passing call; missing or ambiguous evidence could change this result.';
  }
  return attemptCount
    ? 'Every matching call failed at least one expectation.'
    : 'No call in the complete retained evidence matched the required tool and arguments.';
};

const ungradableFinding = (
  requirement: ToolRequirement,
  explanation: string,
  evidence: Comparison['evidence'],
) => createCheckFinding(requirement.id, null, [{ verdict: 'ungradable', explanation, evidence }]);

const observedCalls = (requirement: ToolRequirement, observations: GradingObservations) =>
  (requirement.kind === 'tool' ? (observations.native_tools ?? []) : observations.mcp).map(
    (call) => ({
      call_id: call.id,
      tool: call.tool,
      arguments: call.arguments,
    }),
  );

const toolVerdict = (passed: boolean, complete: boolean, attempts: { verdict: string }[]) => {
  if (passed) {
    return 'pass';
  }
  return complete && attempts.every((attempt) => attempt.verdict === 'fail')
    ? 'fail'
    : 'ungradable';
};

export const checkToolResult = (
  requirement: ToolRequirement,
  requirements: EvalRequirement[],
  observations: GradingObservations,
) => {
  if (requirement.kind === 'tool' && observations.native_tools === undefined) {
    return ungradableFinding(
      requirement,
      'Native custom-tool evidence is not available for this agent.',
      [],
    );
  }
  const { selected, attempts } = toolAttempts(requirement, requirements, observations);
  if (selected.limitation) {
    return ungradableFinding(requirement, selected.limitation, selected.evidence);
  }
  const passed = attempts.some((attempt) => attempt.verdict === 'pass');
  const verdict = toolVerdict(passed, observations.call_coverage === 'complete', attempts);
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
      observed_calls: attempts.length ? [] : observedCalls(requirement, observations),
    },
    [
      {
        verdict,
        explanation: toolExplanation(passed, verdict, attempts.length),
        evidence: [
          ...selected.evidence,
          ...attempts.flatMap((attempt) => attempt.evidence),
          ...(!attempts.length ? observations.call_count_evidence : []),
        ],
      },
    ],
  );
};

export const toolAttempts = (
  requirement: ToolRequirement,
  requirements: EvalRequirement[],
  observations: GradingObservations,
) => {
  const selected = selectCallObservation(requirement, observations, requirements);
  const attempts = selected.calls
    .filter((call) => 'success' in call)
    .map((call) => gradeToolCall(call, requirement, { requirements, observations }));
  return { selected, calls: selected.calls.filter((call) => 'success' in call), attempts };
};

type SelectedCall = ReturnType<typeof selectCallObservation>['calls'][number];
type ToolCall = Extract<SelectedCall, { success: boolean | null }>;

const successComparison = (expected: boolean, call: ToolCall): Comparison => {
  const description = `tool call ${expected ? 'succeeds' : 'fails'}`;
  if (call.success === null) {
    return {
      verdict: 'ungradable',
      explanation: 'Tool success/error status was not captured.',
      description,
      evidence: call.evidence,
    };
  }
  return {
    verdict: call.success === expected ? 'pass' : 'fail',
    explanation: `Expected tool success ${String(expected)}; recorded ${String(call.success)}.`,
    description,
    evidence: call.evidence,
  };
};

const outputComparisons = (expectedOutput: string[], call: ToolCall): Comparison[] => {
  const textOutput = call.text_output;
  if (!call.output_complete || textOutput === undefined || textOutput === null) {
    return [
      {
        verdict: 'ungradable',
        explanation: 'Complete tool text output was not retained.',
        description: `output contains ${expectedOutput.map((text) => JSON.stringify(text)).join(', ')}`,
        evidence: call.evidence,
      },
    ];
  }
  return expectedOutput.map((text) => ({
    verdict: textOutput.includes(text) ? 'pass' : 'fail',
    explanation: `Expected text output to contain ${JSON.stringify(text)}.`,
    description: `output contains ${JSON.stringify(text)}`,
    evidence: call.evidence,
  }));
};

const gradeToolCall = (
  call: ToolCall,
  requirement: ToolRequirement,
  context: { requirements: EvalRequirement[]; observations: GradingObservations },
) => {
  const comparisons: Comparison[] = compareCallJsonFields(requirement, call, context);
  const success =
    requirement.expect.success === undefined
      ? []
      : [successComparison(requirement.expect.success, call)];
  const expectedOutput = requirement.expect.output_contains;
  const output = expectedOutput ? outputComparisons(expectedOutput, call) : [];
  // Readers see the output assertions first; the graded explanation keeps success first.
  const shown = [...comparisons, ...output, ...success];
  comparisons.push(...success, ...output);
  const finding = createCheckFinding(
    requirement.id,
    {
      call_id: call.id,
      ...('server' in call ? { server: call.server } : {}),
      tool: call.tool,
      arguments: call.arguments,
      success: call.success,
      output: call.output,
    },
    comparisons,
  );
  const peers =
    requirement.kind === 'tool'
      ? (context.observations.native_tools ?? [])
      : context.observations.mcp;
  return { ...finding, ...attemptTrace(shown, traceCallId(call.id, peers)) };
};
