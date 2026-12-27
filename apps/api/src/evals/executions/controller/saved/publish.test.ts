import { expect, test } from 'vitest';
import { erroredReviews } from './publish.ts';

test('only a review that ended in an error marks the saved head, not an ungradable one', () => {
  expect({
    errored: erroredReviews({ reviews: [{ grade: 'passed' }, { grade: 'error' }] }),
    ungradable: erroredReviews({ reviews: [{ grade: 'passed' }, { grade: 'ungradable' }] }),
  }).toStrictEqual({ errored: [{ grade: 'error' }], ungradable: [] });
});
