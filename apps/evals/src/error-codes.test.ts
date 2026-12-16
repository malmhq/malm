import { expect, it } from 'vitest';
import { runErrorSchema } from '@malm/eval-contracts';
import type { FailureDetail } from './execution/errors.ts';
import { agentsErrors } from './agents/errors.ts';
import { evidenceErrors } from './evidence/errors.ts';
import { childFailures } from './execution/children/errors.ts';
import { executionFailures } from './execution/errors.catalogue.ts';
import { harborFailures } from './execution/harbor/errors.ts';
import { reviewFailures } from './execution/review/errors.ts';
import { gradingErrors } from './grading/errors.ts';
import { preparationErrors } from './preparation/errors.ts';
import { sourceErrors } from './preparation/source-errors.ts';
import { resultsErrors } from './results/errors.ts';
import { reviewErrors } from './review/errors.ts';
import { runtimeErrors } from './runtime/errors.ts';
import { storageErrors } from './storage/errors.ts';
import { supervisionErrors } from './supervision/errors.ts';
import { workflowErrors } from './workflow-errors.ts';

type Entry = FailureDetail | ((...args: string[]) => FailureDetail);

it('gives every catalogue entry its own valid wire code', () => {
  // The two entries that take a list or a number are passed in by hand.
  const { runtimeMissing, ...preparation } = preparationErrors;
  const { downloadHttpStatus, ...source } = sourceErrors;
  const catalogues: Record<string, Entry>[] = [
    agentsErrors,
    evidenceErrors,
    childFailures,
    executionFailures,
    harborFailures,
    reviewFailures,
    gradingErrors,
    preparation,
    source,
    resultsErrors,
    reviewErrors,
    runtimeErrors,
    storageErrors,
    supervisionErrors,
    workflowErrors,
  ];
  const entries = [
    ...catalogues.flatMap((catalogue) =>
      Object.values(catalogue).map((entry) =>
        typeof entry === 'function' ? entry('a', 'b', 'c') : entry,
      ),
    ),
    runtimeMissing('a', ['b']),
    downloadHttpStatus(500),
  ];
  const codes = entries.map((entry) => runErrorSchema.parse(entry).code);
  expect(codes.filter((code, i) => codes.indexOf(code) !== i)).toStrictEqual([]);
});
