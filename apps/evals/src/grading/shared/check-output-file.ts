import type { EvalRequirement } from '@malm/eval-contracts';
import type { GradingObservations } from '../../evidence/observations.schema.ts';
import { createCheckFinding, type Comparison } from './create-check-finding.ts';
import { assertionsOf } from './attempt-trace.ts';

/** An absent file has no content, so it fails nonempty and sha256 too; uncollected stays unknown. */
const unknownValue = (
  name: string,
  expected: boolean | string,
  absent: boolean,
): Omit<Comparison, 'evidence'> =>
  absent
    ? {
        verdict: 'fail',
        explanation: `File ${name}: expected ${String(expected)}, but the file is absent.`,
      }
    : {
        verdict: 'ungradable',
        explanation: `File ${name} is unknown; missing collection does not prove absence.`,
      };

export const checkOutputFile = (
  requirement: Extract<EvalRequirement, { kind: 'file' }>,
  observations: GradingObservations,
) => {
  const file = observations.files.find((entry) => entry.path === requirement.path);
  const comparisons: Comparison[] = [];
  const describe = (name: string, expected: boolean | string) => {
    if (name === 'sha256') {
      return `${requirement.path} sha256 is ${String(expected)}`;
    }
    if (name === 'exists') {
      return `${requirement.path} ${expected === true ? 'exists' : 'is absent'}`;
    }
    return `${requirement.path} is ${expected === true ? 'nonempty' : 'empty'}`;
  };
  const compare = (
    name: string,
    expected: boolean | string | undefined,
    actual: boolean | string | null,
  ) => {
    if (expected === undefined) {
      return;
    }
    comparisons.push({
      ...(actual === null
        ? unknownValue(name, expected, file?.exists === false)
        : {
            verdict: actual === expected ? 'pass' : 'fail',
            explanation: `File ${name}: expected ${String(expected)}, recorded ${String(actual)}.`,
          }),
      description: describe(name, expected),
      evidence: file?.evidence ?? [],
    });
  };
  compare('exists', requirement.expect.exists, file?.exists ?? null);
  compare('nonempty', requirement.expect.nonempty, file?.bytes == null ? null : file.bytes > 0);
  compare('sha256', requirement.expect.sha256, file?.sha256 ?? null);
  return createCheckFinding(
    requirement.id,
    file
      ? {
          path: file.path,
          exists: file.exists,
          bytes: file.bytes,
          sha256: file.sha256,
          assertions: assertionsOf(comparisons),
        }
      : null,
    comparisons,
  );
};
