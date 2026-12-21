import { StatusMark } from '@malmhq/design-system';

import type { components } from '#/lib/api-schema.gen';

type Review =
  components['schemas']['executionResultsResponse']['execution']['trials'][number]['reviews'][number];
type Mark = 'passed' | 'failed' | 'unassessable' | 'unavailable';

const marks: Record<Review['grade'], Mark> = {
  passed: 'passed',
  failed: 'failed',
  ungradable: 'unassessable',
  pending: 'unassessable',
  error: 'unavailable',
};

const text = (review: Review) =>
  review.grade === 'pending' && review.explanation === '' ? 'Review pending' : review.explanation;

export const TrialReviews = ({ reviews }: { reviews: Review[] }) => {
  if (reviews.length === 0) {
    return <p className="text-muted-foreground p-2 text-sm">This trial has no reviews.</p>;
  }
  return (
    <ul aria-label="Reviews" className="flex flex-col gap-1">
      <li
        aria-hidden="true"
        className="text-muted-foreground hidden h-8 items-center gap-4 rounded-md px-3 text-xs font-medium md:flex"
      >
        <span className="w-55 shrink-0">Expectation</span>
        <span>Independent reviewer</span>
      </li>
      {reviews.map((review) => (
        <li
          className="flex flex-col gap-2 rounded-md px-3 py-2 md:flex-row md:gap-4"
          key={review.expectation_id}
        >
          <span className="w-55 shrink-0 text-sm font-medium">{review.expectation_id}</span>
          <StatusMark label={review.grade} size={16} status={marks[review.grade]}>
            <span className="text-foreground text-sm">{text(review)}</span>
          </StatusMark>
        </li>
      ))}
    </ul>
  );
};
