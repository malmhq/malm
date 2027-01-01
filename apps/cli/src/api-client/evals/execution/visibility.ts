import { confirm } from '@clack/prompts';
import {
  executionResultsResponseSchema,
  executionVisibilityResponseSchema,
  type executionVisibilitySchema,
} from '@malm/eval-contracts';
import type { z } from 'zod';
import { CliError } from '../../../errors.ts';
import { accountOptionCommand, loadAccount } from '../../account.ts';
import type { accountOptionsSchema } from '../../account.schema.ts';
import { apiClientError, requestApiJson } from '../../client.ts';
import { executionIdSchema } from './execution.schema.ts';

const executionPath = async (options: z.infer<typeof accountOptionsSchema>, execution: string) => {
  const parsed = executionIdSchema.safeParse({ execution });
  if (!parsed.success) {
    throw apiClientError('EXECUTION_OPTIONS_INVALID', 'Select a valid execution ID.');
  }
  const account = await loadAccount(options);
  return {
    account,
    path: `/v1/orgs/${account.identity.organization.id}/executions/${parsed.data.execution}`,
  };
};

/** The stored whole-run results document; the API answers 404 when the run has none. */
export const readResultsDocument = async (
  options: z.infer<typeof accountOptionsSchema>,
  execution: string,
  signal?: AbortSignal,
) => {
  const { account, path } = await executionPath(options, execution);
  return await requestApiJson(
    { origin: account.origin, key: account.key, path: `${path}/results` },
    executionResultsResponseSchema,
    { maxBytes: 32 * 1024 ** 2, timeoutMs: null, ...(signal ? { signal } : {}) },
  );
};

export const setVisibility = async (
  options: z.infer<typeof accountOptionsSchema>,
  execution: string,
  visibility: z.infer<typeof executionVisibilitySchema>,
) => {
  const { account, path } = await executionPath(options, execution);
  return await requestApiJson(
    { origin: account.origin, key: account.key, path: `${path}/visibility` },
    executionVisibilityResponseSchema,
    { method: 'PUT', json: { visibility }, maxBytes: 4096 },
  );
};

/** Where anyone can read a published run's results. */
export const publicAddress = async (
  options: z.infer<typeof accountOptionsSchema>,
  execution: string,
) => {
  const { account, path } = await executionPath(options, execution);
  return `${account.origin}${path}/results`;
};

/** Ask once, unless `--yes`; a caller that cannot answer a prompt must pass `--yes`. */
export const confirmPublish = async (
  options: z.infer<typeof accountOptionsSchema>,
  execution: string,
  { yes, interactive }: { yes: boolean | undefined; interactive: boolean },
): Promise<void> => {
  if (yes) {
    return;
  }
  const malm = await accountOptionCommand(options);
  if (!interactive) {
    throw new CliError({
      code: 'PUBLISH_CONFIRMATION_REQUIRED',
      message: 'Publishing makes this run’s results and traces readable by anyone.',
      hint: `Read it with ${malm} execution results ${execution}, then run ${malm} execution publish ${execution} --yes.`,
    });
  }
  const approved =
    (await confirm({
      message: `Anyone will be able to read this run’s results and traces. You can check them with ${malm} execution results ${execution}. Publish?`,
    })) === true;
  if (!approved) {
    throw new CliError({
      code: 'PUBLISH_CANCELLED',
      message: 'Publishing was cancelled; the run stays private.',
      hint: `Run ${malm} execution publish ${execution} again and confirm, or pass --yes.`,
    });
  }
};
