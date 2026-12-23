import { Badge, CommandInput, OptionSelect } from '@malmhq/design-system';
import { getRouteApi } from '@tanstack/react-router';
import type { SubmitEvent } from 'react';
import { useCallback, useId } from 'react';
import type { z } from 'zod';
import { formText } from '#/lib/format';
import { executionsSearchSchema } from '#/features/executions-list/executions-search';

type ExecutionsSearch = z.infer<typeof executionsSearchSchema>;

const route = getRouteApi('/_authenticated/executions/');
const rangeOptions = [
  { value: 'all', label: 'All time' },
  { value: '24h', label: 'Past 24 hours' },
  { value: '7d', label: 'Past 7 days' },
  { value: '30d', label: 'Past 30 days' },
];
const whitespace = /\s+/u;
const tokenPattern = /^(?<key>status|agent|scenario|passRate):(?<value>.{1,120})$/u;

/** `status:failed agent:codex` becomes those params. The API has no free-text filter, so other words are ignored. */
const parseQuery = (text: string): ExecutionsSearch => {
  const found: Record<string, string> = {};
  for (const word of text.split(whitespace)) {
    const { key, value } = tokenPattern.exec(word)?.groups ?? {};
    if (
      key !== undefined &&
      value !== undefined &&
      executionsSearchSchema.safeParse({ [key]: value }).success
    ) {
      found[key] = value;
    }
  }
  return executionsSearchSchema.parse(found);
};

const showQuery = ({ status, agent, scenario, passRate }: ExecutionsSearch) =>
  [
    status === undefined ? '' : `status:${status}`,
    agent === undefined ? '' : `agent:${agent}`,
    scenario === undefined ? '' : `scenario:${scenario}`,
    passRate === undefined ? '' : `passRate:${passRate}`,
  ]
    .filter((term) => term !== '')
    .join(' ');

const useFilterActions = () => {
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const submit = useCallback(
    (event: SubmitEvent<HTMLFormElement>) => {
      event.preventDefault();
      const text = formText(new FormData(event.currentTarget), 'query');
      const { range } = search;
      void navigate({
        search: executionsSearchSchema.parse({
          ...parseQuery(text),
          ...(range === undefined ? {} : { range }),
        }),
        replace: true,
      });
    },
    [navigate, search],
  );
  const changeRange = useCallback(
    (value: string) => {
      void navigate({
        search: executionsSearchSchema.parse({ ...search, range: value }),
        replace: true,
      });
    },
    [navigate, search],
  );
  return { search, submit, changeRange };
};

const hints = ['agent:codex', 'scenario:login', 'passRate:<0.8'];

/** Desktop hint after the empty field: ", e.g." and example filter tokens as badges. */
const Hints = () => (
  <span className="-ml-3 hidden items-center gap-1 pr-3 select-none @lg:flex">
    <span className="pointer-events-none mr-2 text-sm text-muted-foreground">, e.g.</span>
    {hints.map((hint) => (
      <Badge key={hint} variant="secondary">
        {hint}
      </Badge>
    ))}
  </span>
);

export const ExecutionsFilters = () => {
  const { search, submit, changeRange } = useFilterActions();
  const query = showQuery(search);
  const empty = query === '';
  const inputId = useId();

  return (
    <search className="flex items-center gap-2 md:contents">
      <form
        key={query}
        className="@container min-w-0 flex-1 overflow-hidden rounded-md bg-muted-subtle"
        onSubmit={submit}
      >
        {/* A label, so a click on the hints or beside them focuses the input. */}
        <label className="flex cursor-text items-center" htmlFor={inputId}>
          <div className={empty ? 'flex-1 md:flex-none' : 'flex-1'}>
            <CommandInput
              aria-label="Search or filter"
              id={inputId}
              className={empty ? 'w-full md:field-sizing-content md:w-auto' : 'w-full'}
              defaultValue={query}
              name="query"
              placeholder="Search or filter"
              mode="search"
              variant="plain"
            />
          </div>
          {empty ? <Hints /> : null}
        </label>
      </form>
      <OptionSelect
        variant="filled"
        ariaLabel="Time range"
        value={search.range ?? '7d'}
        onValueChange={changeRange}
        options={rangeOptions}
      />
    </search>
  );
};
