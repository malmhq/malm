import { StatusMark } from '@malmhq/design-system';
import { GavelIcon, SparkleIcon } from '@phosphor-icons/react';

import { gradeMarks } from '#/components/executions/execution-status';
import type { components } from '#/lib/api-schema.gen';

type Review =
  components['schemas']['executionResultsResponse']['execution']['trials'][number]['reviews'][number];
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
        <span className="flex w-55 shrink-0 items-center gap-1">
          <SparkleIcon />
          Expectation
        </span>
        <span className="flex items-center gap-1">
          <GavelIcon />
          Independent reviewer
        </span>
      </li>
      {reviews.map((review) => (
        <li
          className="flex flex-col gap-2 rounded-md px-3 py-2 md:flex-row md:gap-4"
          key={review.expectation_id}
        >
          <span className="w-55 shrink-0 text-sm font-medium">{review.expectation_id}</span>
          <StatusMark label={review.grade} size={16} status={gradeMarks[review.grade]}>
            <span className="text-foreground text-sm">{text(review)}</span>
          </StatusMark>
        </li>
      ))}
    </ul>
  );
};
