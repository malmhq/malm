import type { CheckFinding } from '@malm/eval-contracts';
import type { GradingObservations } from '../../evidence/observations.schema.ts';

import type { CallCountRequirement } from './types/grading-types.schema.ts';

const uniqueEvidence = (observations: GradingObservations): CheckFinding['evidence'] =>
  [
    ...observations.call_count_evidence,
    ...[
      ...observations.cli,
      ...observations.mcp,
      ...(observations.native_tools ?? []),
      ...observations.shell,
      ...(observations.skills ?? []),
    ].flatMap((observation) => observation.evidence),
  ].filter(
    (reference, index, references) =>
      references.findIndex(
        (candidate) =>
          candidate.path === reference.path &&
          candidate.pointer === reference.pointer &&
          candidate.line === reference.line,
      ) === index,
  );

export const countInterfaceCalls = (observations: GradingObservations) => ({
  confirmed_calls:
    observations.cli.filter(
      (call) => call.source === 'recorder' || call.execution.status === 'known',
    ).length +
    observations.mcp.length +
    (observations.native_tools?.length ?? 0) +
    (observations.skills?.length ?? 0),
  coverage: observations.call_coverage,
});

/** Grade the upper bound from confirmed task-phase interface calls; no call at all is a fail. */
export const checkInterfaceCallCount = (
  requirement: CallCountRequirement,
  observations: GradingObservations,
): CheckFinding => {
  const { confirmed_calls: confirmedCalls, coverage } = countInterfaceCalls(observations);
  const maxCalls = requirement.max_calls;
  const exceedsBudget = confirmedCalls > maxCalls;
  const complete = observations.call_coverage === 'complete';
  const unused = complete && confirmedCalls === 0;
  const withinBudget = complete ? 'pass' : 'ungradable';
  const verdict = exceedsBudget || unused ? 'fail' : withinBudget;
  const evidence = uniqueEvidence(observations);
  const explain = () => {
    if (unused) {
      return 'Product not used: the agent made no interface calls.';
    }
    if (exceedsBudget) {
      return `${String(confirmedCalls)} confirmed interface calls exceed the configured maximum of ${String(maxCalls)}.`;
    }
    return complete
      ? `${String(confirmedCalls)} confirmed interface calls are within the configured maximum of ${String(maxCalls)}.`
      : `${String(confirmedCalls)} interface calls are confirmed, but ${coverage} call coverage cannot establish that the maximum of ${String(maxCalls)} was respected.`;
  };
  const explanation = explain();
  return {
    requirement_id: requirement.id,
    verdict,
    observation: {
      confirmed_calls: confirmedCalls,
      max_calls: maxCalls,
      coverage,
    },
    explanation,
    evidence,
  };
};
