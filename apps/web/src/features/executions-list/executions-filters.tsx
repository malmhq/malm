import { Badge, CommandInput, OptionSelect } from '@malmhq/design-system';
import { getRouteApi } from '@tanstack/react-router';
import type { SubmitEvent } from 'react';
import { useCallback } from 'react';
import type { z } from 'zod';
import { formText } from '#/lib/format';
import { executionsSearchSchema } from '#/features/executions-list/executions-search';

type ExecutionsSearch = z.infer<typeof executionsSearchSchema>;

const route = getRouteApi('/_authenticated/executions/');
const dayMs = 86_400_000;
const ranges = [
  { value: 'all', label: 'All time', days: 0 },
  { value: '1', label: 'Past 24 hours', days: 1 },
  { value: '7', label: 'Past 7 days', days: 7 },
  { value: '30', label: 'Past 30 days', days: 30 },
] as const;
const rangeOptions = ranges.map(({ value, label }) => ({ value, label }));
const whitespace = /\s+/u;
const tokenPattern = /^(?<key>status|agent|scenario):(?<value>.{1,120})$/u;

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

const showQuery = ({ status, agent, scenario }: ExecutionsSearch) =>
  [
    status === undefined ? '' : `status:${status}`,
    agent === undefined ? '' : `agent:${agent}`,
    scenario === undefined ? '' : `scenario:${scenario}`,
  ]
    .filter((term) => term !== '')
    .join(' ');

/** shortcut: only the nearest preset is shown for a bookmarked `created_after`, add a range param to show it exactly.
 * The option whose window is closest to how far back `created_after` reaches. */
const rangeOf = (createdAfter: string | undefined) => {
  if (createdAfter === undefined || Number.isNaN(Date.parse(createdAfter))) {
    return 'all';
  }
  const days = (Date.now() - Date.parse(createdAfter)) / dayMs;
  let nearest: (typeof ranges)[number] = ranges[1];
  for (const range of ranges.slice(2)) {
    if (Math.abs(range.days - days) < Math.abs(nearest.days - days)) {
      nearest = range;
    }
  }
  return nearest.value;
};

const useFilterActions = () => {
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const submit = useCallback(
    (event: SubmitEvent<HTMLFormElement>) => {
      event.preventDefault();
      const text = formText(new FormData(event.currentTarget), 'query');
      const { created_after, created_before } = search;
      void navigate({
        search: executionsSearchSchema.parse({
          ...parseQuery(text),
          ...(created_after === undefined ? {} : { created_after }),
          ...(created_before === undefined ? {} : { created_before }),
        }),
        replace: true,
      });
    },
    [navigate, search],
  );
  const changeRange = useCallback(
    (value: string) => {
      const { created_after: _dropped, ...rest } = search;
      const days = ranges.find((range) => range.value === value)?.days ?? 0;
      void navigate({
        search: executionsSearchSchema.parse(
          days > 0
            ? {
                ...rest,
                created_after: new Date(Date.now() - days * dayMs).toISOString(),
              }
            : rest,
        ),
        replace: true,
      });
    },
    [navigate, search],
  );
  return { search, submit, changeRange };
};

const hints = ['agent:codex', 'scenario:login'];

/** Desktop hint after the empty field: ", e.g." and example filter tokens as badges. */
const Hints = () => (
  <span className="-ml-3 flex items-center gap-1 pr-3">
    <span className="text-muted-foreground pointer-events-none text-sm">, e.g.</span>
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

  return (
    <search className="items-center gap-2 max-md:flex md:contents">
      <form
        key={query}
        className="bg-muted-subtle flex flex-1 items-center rounded-md"
        onSubmit={submit}
      >
        <div className={empty ? 'max-md:flex-1 md:flex-none' : 'flex-1'}>
          <CommandInput
            aria-label="Search or filter"
            className={empty ? 'max-md:w-full md:w-24.5' : 'w-full'}
            defaultValue={query}
            name="query"
            placeholder="Search or filter"
            mode="search"
            variant="plain"
          />
        </div>
        {empty ? (
          <div className="max-md:hidden">
            <Hints />
          </div>
        ) : null}
      </form>
      <OptionSelect
        ariaLabel="Time range"
        value={rangeOf(search.created_after)}
        onValueChange={changeRange}
        options={rangeOptions}
        variant="subtle"
      />
    </search>
  );
};
