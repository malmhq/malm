import { Button } from '@malmhq/design-system';
import { XIcon } from '@phosphor-icons/react';
import { useNavigate } from '@tanstack/react-router';
import type { SubmitEvent } from 'react';
import { useCallback } from 'react';

import { EvaluationsPageHeader } from '#/components/evaluations-page-header';
import { PageContainer, PageLoading } from '#/components/page-container';
import { LoadOnScroll } from '#/components/ui/load-on-scroll';
import { SearchInput } from '#/components/ui/search-input';
import { EmptyState } from '#/features/evaluations-list/empty-state';
import { EvaluationRow } from '#/features/evaluations-list/evaluation-row';
import { useEvaluations } from '#/features/evaluations-list/use-evaluations';
import { errorMessage } from '#/lib/error-message';
import { formText } from '#/lib/format';

const SearchForm = ({ query }: { query: string }) => {
  const navigate = useNavigate({ from: '/evaluations/' });
  const submit = useCallback(
    (event: SubmitEvent<HTMLFormElement>) => {
      event.preventDefault();
      const text = formText(new FormData(event.currentTarget), 'q').trim();
      void navigate({ search: text === '' ? {} : { q: text } });
    },
    [navigate],
  );
  return (
    <search className="flex-1">
      <form key={query} onSubmit={submit}>
        <SearchInput defaultValue={query} label="Search evaluations" name="q" />
      </form>
    </search>
  );
};

const NoMatches = ({ query }: { query: string }) => {
  const navigate = useNavigate({ from: '/evaluations/' });
  const clearSearch = useCallback(() => {
    void navigate({ search: {} });
  }, [navigate]);
  return (
    <div className="flex flex-col items-center gap-1 text-sm">
      <p className="flex h-14 items-center">No evaluations match “{query}”.</p>
      <Button onClick={clearSearch} size="sm" variant="secondary">
        <XIcon aria-hidden /> Clear search
      </Button>
    </div>
  );
};

export const EvaluationsList = ({
  organizationId,
  query,
}: {
  organizationId: string;
  query: string;
}) => {
  const evaluations = useEvaluations(organizationId, query);
  const { fetchNextPage } = evaluations;
  const loadMore = useCallback(() => {
    void fetchNextPage();
  }, [fetchNextPage]);

  if (evaluations.data?.length === 0 && query === '') {
    return <EmptyState />;
  }

  return (
    <PageContainer>
      <EvaluationsPageHeader sticky>
        <SearchForm query={query} />
      </EvaluationsPageHeader>
      {evaluations.isError ? <p role="alert">{errorMessage(evaluations.error)}</p> : null}
      {evaluations.isPending ? <PageLoading /> : null}
      {evaluations.data?.length === 0 ? (
        <NoMatches query={query} />
      ) : (
        <ul className="flex flex-col gap-1">
          {evaluations.data?.map((evaluation) => (
            <EvaluationRow evaluation={evaluation} key={evaluation.id} />
          ))}
        </ul>
      )}
      {evaluations.hasNextPage && !evaluations.isFetchingNextPage ? (
        <LoadOnScroll onReach={loadMore} retry={evaluations.isFetchNextPageError} />
      ) : null}
    </PageContainer>
  );
};
