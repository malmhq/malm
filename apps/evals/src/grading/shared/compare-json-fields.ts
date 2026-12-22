import { isDeepStrictEqual } from 'node:util';
import type { EvalRequirement } from '@malm/eval-contracts';
import type { GradingObservations } from '../../evidence/observations.schema.ts';
import { selectCallObservation, resolveExpectedField } from './select-call-observation.ts';
import { readJsonField } from './read-json-field.ts';
import type { Comparison, ResponseRequirement } from './types/grading-types.schema.ts';

type CallObservation = ReturnType<typeof selectCallObservation>['call'];
type Expectation = NonNullable<ResponseRequirement['expect']['output']>[number];

type Context = { requirements: EvalRequirement[]; observations: GradingObservations };

const describeField = (expectation: Expectation) => {
  const field = expectation.path.join('.') || 'output';
  return expectation.kind === 'equals'
    ? `${field} equals ${JSON.stringify(expectation.value)}`
    : `${field} matches ${expectation.requirement_id} ${[expectation.from, ...expectation.from_path].join('.')}`;
};

const compareResolvedField = (
  expectation: Expectation,
  call: NonNullable<CallObservation>,
  resolved: ReturnType<typeof resolveExpectedField>,
): Comparison => {
  const evidence = [...call.evidence, ...resolved.evidence];
  if (resolved.status === 'unknown') {
    return { verdict: 'ungradable', explanation: resolved.reason, evidence };
  }
  const actual = readJsonField(call.output, expectation.path);
  const passed = actual !== undefined && isDeepStrictEqual(actual, resolved.value);
  return {
    verdict: passed ? 'pass' : 'fail',
    explanation: `JSON field ${JSON.stringify(expectation.path)} ${passed ? 'matches' : 'does not match'} the configured expectation.`,
    evidence,
  };
};

const compareField = (
  expectation: Expectation,
  call: CallObservation,
  { requirements, observations }: Context,
): Comparison => {
  const fieldName = JSON.stringify(expectation.path);
  const evidence = [...(call?.evidence ?? [])];
  if (!call?.output_complete) {
    return {
      verdict: 'ungradable',
      explanation: `JSON field ${fieldName} cannot be checked because the response is incomplete.`,
      evidence,
    };
  }
  if (call.json_valid === false) {
    return {
      verdict: 'fail',
      explanation: `Expected JSON field ${fieldName}, but the complete output is not valid JSON.`,
      evidence,
    };
  }
  const resolved = resolveExpectedField(expectation, requirements, observations);
  return compareResolvedField(expectation, call, resolved);
};

/** Compare the expected JSON output fields against one specific call. */
export const compareCallJsonFields = (
  requirement: ResponseRequirement,
  call: CallObservation,
  context: Context,
): Comparison[] =>
  (requirement.expect.output ?? []).map((expectation) => ({
    ...compareField(expectation, call, context),
    description: describeField(expectation),
  }));

export const compareJsonFields = (
  requirement: ResponseRequirement,
  requirements: EvalRequirement[],
  observations: GradingObservations,
): Comparison[] =>
  compareCallJsonFields(
    requirement,
    selectCallObservation(requirement, observations, requirements).call,
    { requirements, observations },
  );
