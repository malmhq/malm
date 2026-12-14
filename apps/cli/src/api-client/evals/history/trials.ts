import { executionTrialPageSchema } from '@malm/eval-contracts';
import type { z } from 'zod';
import type { accountOptionsSchema } from '../../account.schema.ts';
import { loadAccount } from '../../account.ts';
import { apiClientError, readApiJson } from '../../client.ts';

import { executionReadError } from '../execution/access.ts';
import { trialOptionsSchema } from './options.schema.ts';

type TrialPage = z.infer<typeof executionTrialPageSchema>;

const pageInvalid = (page: TrialPage, query: z.infer<typeof trialOptionsSchema>, org: string) => {
  let previous = query.cursor;
  return (
    page.org_id !== org ||
    page.execution_id !== query.execution ||
    page.items.length > query.limit ||
    page.items.some((item) => {
      const invalid = item.trial_id <= previous;
      previous = item.trial_id;
      return invalid;
    }) ||
    (page.next_cursor !== null &&
      (page.items.length !== query.limit || page.next_cursor !== page.items.at(-1)?.trial_id))
  );
};

/** Inspect one bounded trial page without launching or grading work. */
export const listTrials = async (
  options: z.infer<typeof accountOptionsSchema>,
  raw: z.input<typeof trialOptionsSchema>,
) => {
  const parsed = trialOptionsSchema.safeParse(raw);
  if (!parsed.success) {
    throw apiClientError(
      'TRIAL_OPTIONS_INVALID',
      'Select a valid execution ID, a limit from 1 to 100 and a trial ID cursor.',
    );
  }
  const query = parsed.data,
    account = await loadAccount(options),
    org = account.identity.organization.id;
  const parameters = new URLSearchParams({ limit: String(query.limit), cursor: query.cursor });
  try {
    const page = await readApiJson(
      account.origin,
      account.key,
      `/v1/orgs/${org}/executions/${query.execution}/trials?${parameters.toString()}`,
      executionTrialPageSchema,
    );
    if (pageInvalid(page, query, org)) {
      throw apiClientError(
        'TRIAL_PAGE_INVALID',
        'The trial page differs from the requested scope or order.',
      );
    }
    return page;
  } catch (error) {
    throw executionReadError(error instanceof Error ? error : new Error());
  }
};
