import { CommandInput, OptionSelect } from '@malmhq/design-system';
import { getRouteApi } from '@tanstack/react-router';
import type { FormEvent } from 'react';
import { useCallback } from 'react';
import type { z } from 'zod';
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
    if (key && value && executionsSearchSchema.safeParse({ [key]: value }).success) {
      found[key] = value;
    }
  }
  return executionsSearchSchema.parse(found);
};

const showQuery = ({ status, agent, scenario }: ExecutionsSearch) =>
  [status && `status:${status}`, agent && `agent:${agent}`, scenario && `scenario:${scenario}`]
    .filter(Boolean)
    .join(' ');

/** shortcut: only the nearest preset is shown for a bookmarked `created_after`, add a range param to show it exactly.
 * The option whose window is closest to how far back `created_after` reaches. */
const rangeOf = (createdAfter: string | undefined) => {
  if (!createdAfter || Number.isNaN(Date.parse(createdAfter))) {
    return 'all';
  }
  const days = (Date.now() - Date.parse(createdAfter)) / dayMs;
  return ranges
    .slice(1)
    .reduce((a, b) => (Math.abs(b.days - days) < Math.abs(a.days - days) ? b : a)).value;
};

export const ExecutionsFilters = () => {
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const submit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const text = new FormData(event.currentTarget).get('query');
      const { created_after, created_before } = search;
      navigate({
        search: executionsSearchSchema.parse({
          ...parseQuery(typeof text === 'string' ? text : ''),
          ...(created_after && { created_after }),
          ...(created_before && { created_before }),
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
      navigate({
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
  const query = showQuery(search);

  return (
    <search className="flex items-center gap-2 md:gap-3">
      <form key={query} className="bg-muted flex-1 rounded-md" onSubmit={submit}>
        <CommandInput
          aria-label="Search or filter"
          defaultValue={query}
          name="query"
          placeholder="Search or filter"
          mode="search"
          variant="plain"
        />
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
