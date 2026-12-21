import { Button, DataTable, InputGroup, InputGroupInput } from '@malmhq/design-system';
import { useNavigate } from '@tanstack/react-router';
import { useCallback } from 'react';
import type { FormEvent } from 'react';

import { columns } from '#/features/evaluations-list/columns';
import type { Evaluation } from '#/features/evaluations-list/columns';
import { useEvaluations } from '#/features/evaluations-list/use-evaluations';

const getRowId = (row: Evaluation) => row.id;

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

  return (
    <div className="text-foreground flex flex-col gap-6 p-6">
      <h1 className="text-2xl font-medium">Evaluations</h1>
      <p className="text-muted-foreground">
        Executions record each time an evaluation was started. Evaluations define what to test.
      </p>
      <search>
        <form key={query} onSubmit={submit}>
          <InputGroup>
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
      {evaluations.isError ? <p role="alert">Could not load evaluations.</p> : null}
      {evaluations.isPending ? <p>Loading evaluations…</p> : null}
      {evaluations.data === undefined ? null : (
        <DataTable
          columns={columns}
          data={evaluations.data}
          empty={<Empty clearSearch={clearSearch} query={query} />}
          getRowId={getRowId}
          layout="responsive"
        />
      )}
      {evaluations.hasNextPage ? (
        <Button disabled={evaluations.isFetchingNextPage} onClick={loadMore} variant="outline">
          Load more
        </Button>
      ) : null}
    </div>
  );
};

const Empty = ({ clearSearch, query }: { clearSearch: () => void; query: string }) =>
  query === '' ? (
    <p>No evaluations yet.</p>
  ) : (
    <div className="flex flex-col items-center gap-3 py-6">
      <p>No evaluations match “{query}”.</p>
      <Button onClick={clearSearch} size="sm" variant="secondary">
        Clear search
      </Button>
    </div>
  );
