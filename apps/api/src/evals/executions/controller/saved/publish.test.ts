import { expect, test } from 'vitest';
import { hasErroredReview } from './publish.ts';

test('only a review that ended in an error marks the saved head, not an ungradable one', () => {
  expect({
    errored: hasErroredReview({ reviews: [{ grade: 'passed' }, { grade: 'error' }] }),
    ungradable: hasErroredReview({ reviews: [{ grade: 'passed' }, { grade: 'ungradable' }] }),
  }).toStrictEqual({ errored: true, ungradable: false });
});
