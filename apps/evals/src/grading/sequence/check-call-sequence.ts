import { EvaluationError } from '../../execution/errors.ts';
import { gradingErrors } from '../errors.ts';
import type { EvalRequirement, CheckFinding } from '@malm/eval-contracts';
import type { CallOrdering, GradingObservations } from '../../evidence/observations.schema.ts';
import { commandAttempts } from '../cli/check-command-result.ts';
import { toolAttempts } from '../mcp/check-tool-result.ts';

const startsAfterCompleted = (a: CallOrdering, b: CallOrdering) =>
  a.completed !== null && a.completed < b.started;

const cannotPrecede = (a: CallOrdering, b: CallOrdering) =>
  (b.completed !== null && b.completed < a.started) ||
  (a.basis === 'clock' && a.completed !== null && a.completed > b.started);

const pairRelation = (a: CallOrdering, b: CallOrdering) => {
  if (startsAfterCompleted(a, b)) {
    return 'before';
  }
  return cannotPrecede(a, b) ? 'not-before' : 'unknown';
};

const relation = (before: CallOrdering[] = [], after: CallOrdering[] = []) => {
  const facts = new Set(
    before.flatMap((a) =>
      after
        .filter((b) => a.scope === b.scope && a.basis === b.basis)
        .map((b) => pairRelation(a, b)),
    ),
  );
  if (facts.has('before') && facts.has('not-before')) {
    return 'unknown';
  }
  return facts.has('before') ? 'before' : facts.has('not-before') ? 'not-before' : 'unknown';
};

type Candidate = {
  reference: { requirement_id: string; kind: 'cli' | 'mcp' | 'tool'; call_id: string };
  ordering: CallOrdering[] | undefined;
  passed: boolean;
};
type Evaluated = ReturnType<typeof commandAttempts> | ReturnType<typeof toolAttempts>;
type SequenceState = {
  uncertain: boolean;
  nativeToolsMissing: boolean;
  evidence: CheckFinding['evidence'];
};
type Step = { id: string; target: Extract<EvalRequirement, { kind: 'cli' | 'mcp' | 'tool' }> };

const resolveStep = (id: string, requirements: EvalRequirement[]): Step => {
  const target = requirements.find((entry) => entry.id === id);
  if (!target || (target.kind !== 'cli' && target.kind !== 'mcp' && target.kind !== 'tool')) {
    throw new EvaluationError(gradingErrors.callSequenceReferenceInvalid());
  }
  return { id, target };
};

const evaluateStep = (
  { target }: Step,
  requirements: EvalRequirement[],
  observations: GradingObservations,
): Evaluated =>
  target.kind === 'cli'
    ? commandAttempts(target, requirements, observations)
    : toolAttempts(target, requirements, observations);

const noteUncertainty = ({ target }: Step, evaluated: Evaluated, state: SequenceState) => {
  if ('selected' in evaluated && evaluated.selected.limitation) {
    state.uncertain = true;
    state.evidence.push(...evaluated.selected.evidence);
  }
  if (target.kind === 'tool' && state.nativeToolsMissing) {
    state.uncertain = true;
  }
};

const callSuccess = (call: Evaluated['calls'][number]) => {
  if ('success' in call) {
    return call.success;
  }
  return call.exit_code === null ? null : call.exit_code === 0;
};

const stepCandidates = (step: Step, evaluated: Evaluated, state: SequenceState): Candidate[] =>
  evaluated.calls.flatMap((call, index) => {
    const attempt = evaluated.attempts[index];
    state.evidence.push(
      ...call.evidence,
      ...(call.ordering ?? []).flatMap((position) => position.evidence),
      ...(attempt?.evidence ?? []),
    );
    const success = callSuccess(call);
    if (!attempt || attempt.verdict === 'fail' || success === false) {
      return [];
    }
    return [
      {
        reference: { requirement_id: step.id, kind: step.target.kind, call_id: call.id },
        ordering: call.ordering,
        passed: attempt.verdict === 'pass' && success === true,
      },
    ];
  });

const repeatsCall = (previous: Candidate[], call: Candidate) =>
  previous.some(
    (entry) =>
      entry.reference.kind === call.reference.kind &&
      entry.reference.call_id === call.reference.call_id,
  );

const canExtend = (previous: Candidate[], call: Candidate, allowUnknown: boolean) => {
  const last = previous.at(-1);
  if (!last || (!allowUnknown && repeatsCall(previous, call))) {
    return false;
  }
  const order = relation(last.ordering, call.ordering);
  return order === 'before' || (allowUnknown && order === 'unknown');
};

// Keep one reachable prefix per attempt. No retry-combination enumeration.
const chain = (steps: Candidate[][], allowUnknown: boolean) => {
  let reachable = (steps[0] ?? [])
    .filter((call) => allowUnknown || call.passed)
    .map((call) => [call]);
  let longest = reachable[0] ?? [];
  for (const step of steps.slice(1)) {
    reachable = step
      .filter((call) => allowUnknown || call.passed)
      .flatMap((call) => {
        const prefix = reachable.find((previous) => canExtend(previous, call, allowUnknown));
        return prefix ? [[...prefix, call]] : [];
      });
    longest = reachable[0] ?? longest;
  }
  return { complete: reachable.length > 0, calls: longest };
};

const explain = (
  steps: string[],
  proven: ReturnType<typeof chain>,
  verdict: CheckFinding['verdict'],
) => {
  if (proven.complete) {
    return `Successful calls satisfy ${steps.join(' → ')}; each finishes before the next starts. Intervening calls and retries are allowed.`;
  }
  if (verdict === 'fail') {
    return `No successful chain satisfies ${steps.join(' → ')} in the complete retained evidence. Step ${steps[proven.calls.length] ?? 'unknown'} could not follow the proven prefix; it is missing, failed, or ran out of order.`;
  }
  return `Cannot establish ${steps.join(' → ')}. Call results or ordering evidence are missing, ambiguous, overlapping in a trace batch, or belong to different sources.`;
};

const uniqueEvidence = (evidence: CheckFinding['evidence']) =>
  evidence.filter(
    (reference, index) =>
      evidence.findIndex(
        (entry) =>
          entry.path === reference.path &&
          entry.pointer === reference.pointer &&
          entry.line === reference.line,
      ) === index,
  );

export const checkCallSequence = (
  requirement: Extract<EvalRequirement, { kind: 'sequence' }>,
  requirements: EvalRequirement[],
  observations: GradingObservations,
): CheckFinding => {
  const state: SequenceState = {
    evidence: [...observations.call_count_evidence],
    nativeToolsMissing: observations.native_tools === undefined,
    uncertain:
      observations.call_coverage !== 'complete' ||
      observations.cli.some(
        (call) => call.execution.status === 'unknown' || call.command.includes(null),
      ),
  };
  const steps = requirement.steps.map((id) => {
    const step = resolveStep(id, requirements);
    const evaluated = evaluateStep(step, requirements, observations);
    noteUncertainty(step, evaluated, state);
    return stepCandidates(step, evaluated, state);
  });
  const proven = chain(steps, false);
  const possible = proven.complete ? proven : chain(steps, true);
  const verdict = proven.complete
    ? 'pass'
    : state.uncertain || possible.complete
      ? 'ungradable'
      : 'fail';
  return {
    requirement_id: requirement.id,
    verdict,
    observation: {
      steps: requirement.steps,
      matched_calls: proven.calls.map((call) => call.reference),
      blocked_step: proven.complete ? null : (requirement.steps[proven.calls.length] ?? null),
    },
    explanation: explain(requirement.steps, proven, verdict),
    evidence: uniqueEvidence(state.evidence),
  };
};
