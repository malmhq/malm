import { Button, InputGroup, InputGroupAddon, InputGroupInput } from '@malmhq/design-system';
import { MagnifyingGlassIcon, XIcon } from '@phosphor-icons/react';
import { useNavigate } from '@tanstack/react-router';
import type { FormEvent } from 'react';
import { useCallback } from 'react';

import { PageContainer, PageLoading } from '#/components/page-container';
import { EvaluationsPageHeader } from '#/components/evaluations-page-header';
import { EmptyState } from '#/features/evaluations-list/empty-state';
import { EvaluationRow } from '#/features/evaluations-list/evaluation-row';
import { useEvaluations } from '#/features/evaluations-list/use-evaluations';
import { errorMessage } from '#/lib/error-message';

export const EvaluationsList = ({
  organizationId,
  query,
}: {
  organizationId: string;
  query: string;
}) => {
  const navigate = useNavigate({ from: '/evaluations/' });
  const evaluations = useEvaluations(organizationId, query);
  const submit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const value = new FormData(event.currentTarget).get('q');
      const text = typeof value === 'string' ? value.trim() : '';
      navigate({ search: text === '' ? {} : { q: text } });
    },
    [navigate],
  );
  const { fetchNextPage } = evaluations;
  const loadMore = useCallback(() => {
    fetchNextPage();
  }, [fetchNextPage]);

  const clearSearch = useCallback(() => {
    navigate({ search: {} });
  }, [navigate]);

  if (evaluations.data?.length === 0 && query === '') {
    return <EmptyState />;
  }

  return (
    <PageContainer>
      <EvaluationsPageHeader>
        <search className="flex-1">
          <form key={query} onSubmit={submit}>
            <InputGroup>
              <InputGroupAddon>
                <MagnifyingGlassIcon aria-hidden />
              </InputGroupAddon>
              <InputGroupInput
                aria-label="Search evaluations"
                defaultValue={query}
                name="q"
                placeholder="Search evaluations"
                type="search"
              />
            </InputGroup>
          </form>
        </search>
      </EvaluationsPageHeader>
      {evaluations.isError ? <p role="alert">{errorMessage(evaluations.error)}</p> : null}
      {evaluations.isPending ? <PageLoading /> : null}
      {evaluations.data?.length === 0 ? (
        <div className="flex flex-col items-center gap-3 py-6 text-sm">
          <p>No evaluations match “{query}”.</p>
          <Button onClick={clearSearch} variant="secondary">
            <XIcon aria-hidden /> Clear search
          </Button>
        </div>
      ) : (
        <ul className="flex flex-col gap-1">
          {evaluations.data?.map((evaluation) => (
            <EvaluationRow evaluation={evaluation} key={evaluation.id} />
          ))}
        </ul>
      )}
      {evaluations.hasNextPage ? (
        <Button disabled={evaluations.isFetchingNextPage} onClick={loadMore} variant="outline">
          Load more
        </Button>
      ) : null}
    </PageContainer>
  );
};
