import { CliError } from '../../../errors.ts';
import { parseJson } from '@malm/contracts';

import {
  executionSchema,
  executionListSchema,
  executionListQuerySchema,
  executionCursorSchema,
} from '@malm/eval-contracts';
import type { z } from 'zod';
import { accountCommand, loadAccount } from '../../account.ts';
import type { accountOptionsSchema } from '../../account.schema.ts';
import {
  ApiHttpError,
  apiClientError,
  requestApiJson,
  unsupportedCliVersion,
} from '../../client.ts';

import { executionIdSchema } from './execution.schema.ts';

export const scopedExecution = (
  execution: z.infer<typeof executionSchema>,
  scope: { org: string; evaluation?: string | undefined; id?: string },
) => {
  if (
    execution.org_id !== scope.org ||
    (scope.evaluation && execution.evaluation_id !== scope.evaluation) ||
    (scope.id && execution.id !== scope.id)
  ) {
    throw apiClientError(
      'EXECUTION_SCOPE_INVALID',
      'The execution response differs from the selected organization or execution.',
    );
  }
  return execution;
};
export const readExecution = async (
  account: Awaited<ReturnType<typeof loadAccount>>,
  ids: z.infer<typeof executionIdSchema> & { evaluation?: string },
  signal?: AbortSignal,
) => {
  return scopedExecution(
    await requestApiJson(
      {
        origin: account.origin,
        key: account.key,
        path: `/v1/orgs/${account.identity.organization.id}/executions/${ids.execution}`,
      },
      executionSchema,
      {
        maxBytes: 2 * 1024 ** 2,
        timeoutMs: null,
        ...(signal ? { signal } : {}),
      },
    ),
    { org: account.identity.organization.id, evaluation: ids.evaluation, id: ids.execution },
  );
};

const isUncertainCancel = (status: number | undefined, action: 'read' | 'cancel') =>
  action === 'cancel' && (status === undefined || status < 400 || status >= 500 || status === 408);

const failureDetails = (error: Error, status: number | undefined) => {
  if (status === undefined) {
    return {};
  }
  const apiError =
    error instanceof ApiHttpError
      ? {
          api_error: {
            code: error.code,
            message: error.message,
            hint: error.hint,
            ...error.details,
          },
        }
      : {};
  return { details: { status, ...apiError } };
};

const failureFields = (uncertain: boolean, action: 'read' | 'cancel', malm = 'malm') =>
  uncertain
    ? {
        code: 'CANCELLATION_UNCERTAIN' as const,
        message: 'The API may have recorded cancellation.',
        hint: `Read status with ${malm} execution show <execution-id>. Repeat cancellation only explicitly; do not create a replacement execution.`,
      }
    : {
        code: 'EXECUTION_UNAVAILABLE' as const,
        message: `Could not ${action} the selected execution securely.`,
        hint: 'Check the selected account and execution IDs, then retry the read or explicit cancellation.',
      };

/** Only a cancellation names a command, so only it passes `malm` with its server flags. */
const normalize = (error: Error, action: 'read' | 'cancel', malm?: string): CliError => {
  if (unsupportedCliVersion(error) || (error instanceof CliError && action === 'read')) {
    return error;
  }
  const status = error instanceof ApiHttpError ? error.status : undefined;
  return new CliError({
    ...failureFields(isUncertainCancel(status, action), action, malm),
    retryable: action === 'read' && (status === undefined || status === 429 || status >= 500),
    ...failureDetails(error, status),
  });
};

const decodeCursor = (cursor: string) =>
  executionCursorSchema.parse(parseJson(Buffer.from(cursor, 'base64url').toString('utf8')));

type ExecutionPage = z.infer<typeof executionListSchema>;
type ExecutionCursor = z.infer<typeof executionCursorSchema>;

// A malformed page is read as an unavailable execution list, the same as a transport failure.
const invalidPage = (message: string) => executionReadError(new Error(message));

const advances = (execution: ExecutionPage['items'][number], previous: ExecutionCursor | null) =>
  !previous ||
  execution.created_at < previous.created_at ||
  (execution.created_at === previous.created_at && execution.id < previous.id);

const verifyItems = (
  page: ExecutionPage,
  evaluation: string | undefined,
  start: ExecutionCursor | null,
) => {
  let previous = start;
  const seen = new Set<string>();
  for (const execution of page.items) {
    if (evaluation && execution.evaluation_id !== evaluation) {
      throw apiClientError(
        'EXECUTION_SCOPE_INVALID',
        'The execution page differs from the selected evaluation.',
      );
    }
    if (seen.has(execution.id) || !advances(execution, previous)) {
      throw invalidPage('Execution page order does not advance.');
    }
    seen.add(execution.id);
    previous = { created_at: execution.created_at, id: execution.id };
  }
  return previous;
};

const verifyPage = (
  page: ExecutionPage,
  query: z.infer<typeof executionListQuerySchema>,
  evaluation: string | undefined,
) => {
  if (page.items.length > query.limit) {
    throw invalidPage('Execution page exceeds its requested limit.');
  }
  const previous = verifyItems(page, evaluation, query.cursor ? decodeCursor(query.cursor) : null);
  if (page.next_cursor) {
    const next = decodeCursor(page.next_cursor);
    if (
      page.items.length !== query.limit ||
      !previous ||
      next.created_at !== previous.created_at ||
      next.id !== previous.id
    ) {
      throw invalidPage('Execution page cursor differs from its final item.');
    }
  }
};

export const executionHistory = async (
  options: z.infer<typeof accountOptionsSchema>,
  rawQuery: z.input<typeof executionListQuerySchema> = {},
) => {
  const query = executionListQuerySchema.safeParse(rawQuery);
  if (!query.success) {
    throw apiClientError(
      'EXECUTION_OPTIONS_INVALID',
      'Select a valid evaluation ID, status, agent, scenario, ISO 8601 times, limit from 1 to 100 and execution cursor.',
    );
  }
  const evaluation = query.data.evaluation_id;
  const account = await loadAccount(options);
  try {
    const parameters = new URLSearchParams();
    for (const [name, value] of Object.entries(query.data)) {
      if (value !== undefined) {
        parameters.set(name, String(value));
      }
    }
    const page = await requestApiJson(
      {
        origin: account.origin,
        key: account.key,
        path: `/v1/orgs/${account.identity.organization.id}/executions?${parameters.toString()}`,
      },
      executionListSchema,
      { maxBytes: 1024 ** 2 },
    );
    verifyPage(page, query.data, evaluation);
    return { ...page, limit: query.data.limit };
  } catch (error) {
    throw normalize(error instanceof Error ? error : new Error(), 'read');
  }
};

export const cancelExecution = async (
  options: z.infer<typeof accountOptionsSchema>,
  raw: z.input<typeof executionIdSchema>,
) => {
  const parsed = executionIdSchema.safeParse(raw);
  if (!parsed.success) {
    throw apiClientError('EXECUTION_OPTIONS_INVALID', 'Select a valid execution ID.');
  }
  const account = await loadAccount(options),
    ids = parsed.data;
  try {
    const execution = scopedExecution(
      await requestApiJson(
        {
          origin: account.origin,
          key: account.key,
          path: `/v1/orgs/${account.identity.organization.id}/executions/${ids.execution}/cancel`,
        },
        executionSchema,
        { method: 'POST', maxBytes: 2 * 1024 ** 2 },
      ),
      { org: account.identity.organization.id, id: ids.execution },
    );
    return {
      execution,
      cancellation_recorded: execution.cancel_requested_at !== null,
      analysis_cancel_requested: execution.analysis_cancel_requested ?? false,
    };
  } catch (error) {
    throw normalize(
      error instanceof Error ? error : new Error(),
      'cancel',
      accountCommand(account),
    );
  }
};

export const executionReadError = (error: Error) => normalize(error, 'read');

/** The one status object every execution read returns: where the run is, not how it was configured. */
export const executionStatus = (execution: z.infer<typeof executionSchema>) => ({
  id: execution.id,
  evaluation_id: execution.evaluation_id,
  status: execution.status,
  stage: execution.stage ?? null,
  stages: execution.stages ?? null,
  verdict: execution.verdict ?? null,
  visibility: execution.visibility,
  failure: execution.failure ?? null,
  analysis: execution.analysis ?? null,
  cancel_requested_at: execution.cancel_requested_at,
  created_at: execution.created_at,
  updated_at: execution.updated_at,
});

export const executionSummary = (execution: z.infer<typeof executionSchema>) => ({
  evaluation_id: execution.evaluation_id,
  execution_id: execution.id,
  request_id: execution.work_request.request_id,
  action: execution.work_request.action,
  status: execution.status,
  selected_trials: execution.selection_manifest?.count ?? execution.selected_trials.length,
  cancel_requested_at: execution.cancel_requested_at,
  observation: execution.observation ?? null,
  ...(execution.status_detail ? { status_detail: execution.status_detail } : {}),
});
