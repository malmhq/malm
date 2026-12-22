import { StatusMark } from '@malmhq/design-system';
import { GavelIcon, SparkleIcon } from '@phosphor-icons/react';

import { gradeMarks, pendingKind, StatusChip } from '#/components/executions/execution-status';
import type { components } from '#/lib/api-schema.gen';

type Review =
  components['schemas']['executionResultsResponse']['execution']['trials'][number]['reviews'][number];
type ReviewStatus = NonNullable<
  components['schemas']['executionResultsResponse']['execution']['trials'][number]['judging']
>['status'];
const text = (review: Review, status: ReviewStatus | undefined) => {
  if (review.grade !== 'pending' || review.explanation !== '') {
    return review.explanation;
  }
  return pendingKind(status) === 'running' ? 'Independent review running' : 'Review queued';
};

const ReviewMark = ({
  grade,
  status,
}: {
  grade: Review['grade'];
  status: ReviewStatus | undefined;
}) => {
  if (grade === 'pending' || grade === 'ungradable') {
    return <StatusChip kind={grade === 'pending' ? pendingKind(status) : grade} size={16} />;
  }
  return <StatusMark label={grade} size={16} status={gradeMarks[grade]} />;
};

export const TrialReviews = ({
  reviews,
  status,
}: {
  reviews: Review[];
  status: ReviewStatus | undefined;
}) => {
  if (reviews.length === 0) {
    return <p className="p-2 text-sm text-muted-foreground">This trial has no reviews.</p>;
  }
  return (
    <ul aria-label="Reviews" className="flex flex-col gap-1 pl-2">
      <li
        aria-hidden="true"
        className="hidden items-center gap-4 rounded-md px-3 py-2 text-xs font-medium text-muted-foreground md:flex"
      >
        <span className="flex w-55 shrink-0 items-center gap-2">
          <SparkleIcon className="size-3.5" />
          Expectation
        </span>
        <span className="flex items-center gap-2">
          <GavelIcon className="size-3.5" />
          Independent reviewer
        </span>
      </li>
      {reviews.map((review) => (
        <li
          className="flex flex-col gap-y-2 rounded-md px-3 py-2 md:flex-row md:gap-x-4"
          key={review.expectation_id}
        >
          <span className="w-55 shrink-0 text-sm font-medium">{review.expectation_id}</span>
          <span className="flex min-w-0 flex-1 items-start gap-2">
            <span className="flex h-5 shrink-0 items-center">
              <ReviewMark grade={review.grade} status={status} />
            </span>
            <span
              className={`${review.grade === 'pending' ? 'text-muted-foreground' : 'text-foreground'} min-w-0 flex-1 text-sm`}
            >
              {text(review, status)}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
};
